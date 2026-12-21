import { Inject, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import Redis from "ioredis";
import { Server, Socket } from "socket.io";
import {
  EXECUTION_EVENTS_CHANNEL,
  executionEventEnvelopeSchema,
  executionReplaySchema,
  executionSubscribeSchema,
  executionUnsubscribeSchema,
  REALTIME_EVENTS,
  REALTIME_NAMESPACE,
  workspaceSubscribeSchema,
  type ExecutionEventEnvelope,
} from "@flowforge/shared";
import { AuthService } from "../auth/auth.service";
import { ACCESS_TOKEN_COOKIE, AuthenticatedUser } from "../auth/auth.types";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { PrismaService } from "../prisma/prisma.service";
import { ExecutionEventsService } from "./execution-events.service";

const MAX_REPLAY_BUFFER_PER_SUB = 500;

interface AuthenticatedSocket extends Socket {
  data: {
    user?: AuthenticatedUser;
    replayBuffers?: Map<string, ExecutionEventEnvelope[]>;
    lastEmittedSeq?: Map<string, number>;
  };
}

function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const rawValue = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawValue);
    } catch {
      // Ignore malformed percent-encoded cookie values safely.
    }
  }
  return cookies;
}

@WebSocketGateway({
  namespace: REALTIME_NAMESPACE,
  cors: {
    origin: true,
    credentials: true,
  },
})
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private subscriber?: Redis;
  /**
   * Sockets currently executing an `afterSeq` replay for an executionId.
   * Live Redis Pub/Sub messages arriving during the DB replay window are buffered
   * per socket here so they never overtake replayed rows or get emitted out of order.
   */
  private readonly replayingExecutions = new Map<string, Set<AuthenticatedSocket>>();
  private readonly allowedOrigins: Set<string>;

  @WebSocketServer()
  server!: Server;

  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ExecutionEventsService) private readonly eventsService: ExecutionEventsService,
    @Inject(API_ENV_TOKEN) private readonly env: ApiEnv,
  ) {
    this.allowedOrigins = new Set(
      env.API_CORS_ORIGINS.split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    );
  }

  async onModuleInit(): Promise<void> {
    const opts = {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      connectTimeout: 3000,
    };
    this.subscriber = this.env.REDIS_URL
      ? new Redis(this.env.REDIS_URL, opts)
      : new Redis({
          ...opts,
          host: this.env.REDIS_HOST,
          port: this.env.REDIS_PORT,
          password: this.env.REDIS_PASSWORD || undefined,
        });
    this.subscriber.on("error", (err) => {
      this.logger.warn(`Realtime Redis subscriber error: ${err.message}`);
    });
    this.subscriber.on("message", (_channel, message) => {
      this.handleRedisMessage(message);
    });

    try {
      await this.subscriber.connect();
      await this.subscriber.subscribe(EXECUTION_EVENTS_CHANNEL);
    } catch (err) {
      this.logger.warn(
        `Realtime Redis subscription unavailable at startup: ${
          err instanceof Error ? err.message : "unknown"
        }`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.subscriber && this.subscriber.status !== "end") {
      try {
        await this.subscriber.unsubscribe(EXECUTION_EVENTS_CHANNEL);
        await this.subscriber.quit();
      } catch {
        this.subscriber.disconnect();
      }
    }
  }

  private handleRedisMessage(raw: string): void {
    try {
      const parsed = executionEventEnvelopeSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return;
      this.broadcastEvent(parsed.data as ExecutionEventEnvelope);
    } catch {
      // Ignore malformed bus messages safely.
    }
  }

  broadcastEvent(event: ExecutionEventEnvelope): void {
    if (!this.server) return;
    const replayingSockets = this.replayingExecutions.get(event.executionId);
    if (!replayingSockets || replayingSockets.size === 0) {
      this.server
        .to(`execution:${event.executionId}`)
        .to(`workspace:${event.workspaceId}`)
        .emit(REALTIME_EVENTS.executionEvent, event);
      return;
    }

    const excludedIds: string[] = [];
    for (const sock of replayingSockets) {
      excludedIds.push(sock.id);
      const buf = sock.data.replayBuffers?.get(event.executionId);
      if (buf && buf.length < MAX_REPLAY_BUFFER_PER_SUB) {
        if (!buf.some((e) => e.sequence === event.sequence)) {
          buf.push(event);
        }
      }
    }

    this.server
      .to(`execution:${event.executionId}`)
      .to(`workspace:${event.workspaceId}`)
      .except(excludedIds)
      .emit(REALTIME_EVENTS.executionEvent, event);
  }

  private clearReplayState(client: AuthenticatedSocket, executionId?: string): void {
    if (executionId) {
      const set = this.replayingExecutions.get(executionId);
      if (set) {
        set.delete(client);
        if (set.size === 0) this.replayingExecutions.delete(executionId);
      }
      client.data.replayBuffers?.delete(executionId);
      return;
    }
    if (!client.data.replayBuffers) return;
    for (const execId of client.data.replayBuffers.keys()) {
      const set = this.replayingExecutions.get(execId);
      if (set) {
        set.delete(client);
        if (set.size === 0) this.replayingExecutions.delete(execId);
      }
    }
    client.data.replayBuffers.clear();
  }

  /**
   * Run origin validation, JWT verification, and active-user lookup as Socket.IO
   * handshake middleware BEFORE the client receives `connect`. This eliminates the
   * async `handleConnection` race where an immediate `execution:subscribe` could
   * observe `client.data.user === undefined` and reject with UNAUTHENTICATED.
   */
  afterInit(server: Server): void {
    server.use(async (rawSocket, next) => {
      const client = rawSocket as AuthenticatedSocket;
      try {
        const origin = client.handshake.headers.origin;
        if (
          typeof origin === "string" &&
          origin.length > 0 &&
          this.allowedOrigins.size > 0 &&
          !this.allowedOrigins.has(origin)
        ) {
          return next(new Error("ORIGIN_FORBIDDEN"));
        }

        const token = this.extractSocketToken(client);
        if (!token) {
          return next(new Error("UNAUTHORIZED"));
        }

        const payload = this.authService.verifyAccessToken(token);
        const user = await this.prisma.user.findUnique({
          where: { id: payload.sub },
          select: { id: true, email: true, displayName: true, isActive: true },
        });

        if (!user || !user.isActive) {
          return next(new Error("UNAUTHORIZED"));
        }

        client.data.user = {
          id: user.id,
          email: user.email,
          displayName: user.displayName,
        };
        return next();
      } catch {
        // Reject unauthenticated/invalid tokens without exposing internal error details.
        return next(new Error("UNAUTHORIZED"));
      }
    });
  }

  handleConnection(client: AuthenticatedSocket): void {
    // Defense-in-depth if any connection bypassed middleware.
    if (!client.data.user) {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: AuthenticatedSocket): void {
    this.clearReplayState(client);
    client.data.lastEmittedSeq?.clear();
  }

  private extractSocketToken(client: AuthenticatedSocket): string | undefined {
    const authToken = client.handshake.auth?.token;
    if (typeof authToken === "string" && authToken.trim().length > 0) {
      return authToken.trim();
    }

    const authHeader = client.handshake.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      const bearer = authHeader.slice(7).trim();
      if (bearer.length > 0) return bearer;
    }

    const cookies = parseCookieHeader(client.handshake.headers.cookie);
    const cookieToken = cookies[ACCESS_TOKEN_COOKIE];
    return cookieToken && cookieToken.length > 0 ? cookieToken : undefined;
  }

  @SubscribeMessage(REALTIME_EVENTS.executionSubscribe)
  async handleExecutionSubscribe(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() body: unknown,
  ) {
    const user = client.data.user;
    if (!user) return { ok: false, error: "UNAUTHENTICATED" };

    const parsed = executionSubscribeSchema.safeParse(body);
    if (!parsed.success) {
      return { ok: false, error: "VALIDATION_ERROR" };
    }

    const execution = await this.prisma.workflowExecution.findFirst({
      where: {
        id: parsed.data.executionId,
        workspace: {
          members: { some: { userId: user.id, user: { isActive: true } } },
        },
      },
      select: { id: true, workspaceId: true, lastEventSequence: true },
    });

    if (!execution) {
      return { ok: false, error: "NOT_FOUND" };
    }

    if (parsed.data.afterSeq === undefined) {
      await client.join(`execution:${execution.id}`);
      return {
        ok: true,
        executionId: execution.id,
        lastSequence: execution.lastEventSequence,
        replayedCount: 0,
        flushedLiveCount: 0,
        hasMore: false,
      };
    }

    // Race-safe subscribe + replay:
    // 1. Register this socket in `replayingExecutions` BEFORE joining the room and querying PG.
    // 2. Any live Redis Pub/Sub events for this execution arriving mid-query are buffered on
    //    `client.data.replayBuffers` instead of racing ahead of historical replay rows.
    // 3. Emit replayed rows in ascending order, then (when !hasMore) drain buffered live events
    //    strictly greater than the last replayed sequence, sorted ascending and deduplicated.
    client.data.replayBuffers ??= new Map();
    client.data.lastEmittedSeq ??= new Map();
    const buffer: ExecutionEventEnvelope[] = [];
    client.data.replayBuffers.set(execution.id, buffer);
    let set = this.replayingExecutions.get(execution.id);
    if (!set) {
      set = new Set();
      this.replayingExecutions.set(execution.id, set);
    }
    set.add(client);

    let replayedCount = 0;
    let flushedLiveCount = 0;
    let hasMore = false;
    let lastSeq = parsed.data.afterSeq;

    try {
      await client.join(`execution:${execution.id}`);
      const result = await this.eventsService.listEvents(execution.workspaceId, execution.id, {
        afterSeq: parsed.data.afterSeq,
        limit: 200,
      });
      hasMore = result.pageInfo.hasMore;

      if (!client.connected) {
        return {
          ok: true,
          executionId: execution.id,
          lastSequence: execution.lastEventSequence,
          replayedCount: 0,
          flushedLiveCount: 0,
          hasMore,
        };
      }

      for (const evt of result.items) {
        const prev = client.data.lastEmittedSeq.get(execution.id) ?? 0;
        if (evt.sequence <= prev) continue;
        client.emit(REALTIME_EVENTS.executionEvent, evt);
        client.data.lastEmittedSeq.set(execution.id, evt.sequence);
        replayedCount += 1;
        lastSeq = evt.sequence;
      }

      if (!hasMore && buffer.length > 0) {
        const pendingLive = buffer
          .filter((evt) => evt.sequence > lastSeq)
          .sort((a, b) => a.sequence - b.sequence);
        for (const evt of pendingLive) {
          const prev = client.data.lastEmittedSeq.get(execution.id) ?? 0;
          if (evt.sequence <= prev) continue;
          client.emit(REALTIME_EVENTS.executionEvent, evt);
          client.data.lastEmittedSeq.set(execution.id, evt.sequence);
          flushedLiveCount += 1;
          lastSeq = evt.sequence;
        }
      }
    } finally {
      this.clearReplayState(client, execution.id);
    }

    return {
      ok: true,
      executionId: execution.id,
      lastSequence: Math.max(execution.lastEventSequence, lastSeq),
      replayedCount,
      flushedLiveCount,
      hasMore,
    };
  }

  @SubscribeMessage(REALTIME_EVENTS.executionUnsubscribe)
  async handleExecutionUnsubscribe(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() body: unknown,
  ) {
    if (!client.data.user) return { ok: false, error: "UNAUTHENTICATED" };
    const parsed = executionUnsubscribeSchema.safeParse(body);
    if (!parsed.success) return { ok: false, error: "VALIDATION_ERROR" };
    this.clearReplayState(client, parsed.data.executionId);
    await client.leave(`execution:${parsed.data.executionId}`);
    return { ok: true };
  }

  @SubscribeMessage(REALTIME_EVENTS.executionReplay)
  async handleExecutionReplay(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() body: unknown,
  ) {
    const user = client.data.user;
    if (!user) return { ok: false, error: "UNAUTHENTICATED" };

    const parsed = executionReplaySchema.safeParse(body);
    if (!parsed.success) return { ok: false, error: "VALIDATION_ERROR" };

    const execution = await this.prisma.workflowExecution.findFirst({
      where: {
        id: parsed.data.executionId,
        workspace: {
          members: { some: { userId: user.id, user: { isActive: true } } },
        },
      },
      select: { id: true, workspaceId: true },
    });

    if (!execution) return { ok: false, error: "NOT_FOUND" };

    const result = await this.eventsService.listEvents(execution.workspaceId, execution.id, {
      afterSeq: parsed.data.afterSeq,
      limit: parsed.data.limit,
    });
    return { ok: true, ...result };
  }

  @SubscribeMessage(REALTIME_EVENTS.workspaceSubscribe)
  async handleWorkspaceSubscribe(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() body: unknown,
  ) {
    const user = client.data.user;
    if (!user) return { ok: false, error: "UNAUTHENTICATED" };

    const parsed = workspaceSubscribeSchema.safeParse(body);
    if (!parsed.success) return { ok: false, error: "VALIDATION_ERROR" };

    const membership = await this.prisma.workspaceMember.findFirst({
      where: {
        workspaceId: parsed.data.workspaceId,
        userId: user.id,
        user: { isActive: true },
      },
      select: { workspaceId: true },
    });
    if (!membership) return { ok: false, error: "FORBIDDEN" };

    await client.join(`workspace:${membership.workspaceId}`);
    return { ok: true, workspaceId: membership.workspaceId };
  }

  @SubscribeMessage(REALTIME_EVENTS.workspaceUnsubscribe)
  async handleWorkspaceUnsubscribe(
    @ConnectedSocket() client: AuthenticatedSocket,
    @MessageBody() body: unknown,
  ) {
    if (!client.data.user) return { ok: false, error: "UNAUTHENTICATED" };
    const parsed = workspaceSubscribeSchema.safeParse(body);
    if (!parsed.success) return { ok: false, error: "VALIDATION_ERROR" };
    await client.leave(`workspace:${parsed.data.workspaceId}`);
    return { ok: true };
  }
}
