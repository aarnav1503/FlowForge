import { createHash, randomBytes, randomUUID } from "node:crypto";
import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import * as argon2 from "argon2";
import * as jwt from "jsonwebtoken";
import { AppHttpException } from "../common/app-error";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { PrismaService } from "../prisma/prisma.service";
import { LoginDto, RegisterDto } from "./auth.dto";
import {
  AccessTokenPayload,
  AuthenticatedUser,
  AuthenticatedWorkspace,
} from "./auth.types";

export interface AuthSessionResult {
  user: AuthenticatedUser & { createdAt: Date; lastLoginAt: Date | null };
  workspaces: AuthenticatedWorkspace[];
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
}

function hashOpaqueToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function generateOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

function slugifyWorkspace(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  const suffix = randomBytes(4).toString("hex");
  return `${base || "workspace"}-${suffix}`;
}

const JWT_ISSUER = "flowforge-api";
const JWT_AUDIENCE = "flowforge-client";

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(API_ENV_TOKEN) private readonly env: ApiEnv,
  ) {
    if (this.env.JWT_SECRET_IS_EPHEMERAL) {
      this.logger.warn(
        "JWT_ACCESS_SECRET is not set in environment. Using an ephemeral CSPRNG secret for this process only (dev/test). Set JWT_ACCESS_SECRET in .env for persistent sessions across restarts.",
      );
    }
  }

  private signAccessToken(user: AuthenticatedUser): string {
    const payload: AccessTokenPayload = {
      sub: user.id,
      email: user.email,
      type: "access",
    };
    return jwt.sign(payload, this.env.JWT_ACCESS_SECRET, {
      expiresIn: this.env.JWT_ACCESS_TTL_SECONDS,
      algorithm: "HS256",
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
  }

  verifyAccessToken(token: string): AccessTokenPayload {
    try {
      const decoded = jwt.verify(token, this.env.JWT_ACCESS_SECRET, {
        algorithms: ["HS256"],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      });
      if (
        !decoded ||
        typeof decoded !== "object" ||
        decoded.type !== "access" ||
        typeof decoded.sub !== "string" ||
        typeof decoded.email !== "string"
      ) {
        throw new Error("Invalid token payload");
      }
      return { sub: decoded.sub, email: decoded.email, type: "access" };
    } catch (err) {
      const isExpired = err instanceof jwt.TokenExpiredError;
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        isExpired ? "TOKEN_EXPIRED" : "UNAUTHENTICATED",
        isExpired ? "Access token has expired." : "Invalid access token.",
      );
    }
  }

  async register(
    dto: RegisterDto,
    meta: { userAgent?: string; ipAddress?: string },
  ): Promise<AuthSessionResult> {
    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });

    const refreshToken = generateOpaqueToken();
    const tokenHash = hashOpaqueToken(refreshToken);
    const familyId = randomUUID();
    const refreshExpiresAt = new Date(
      Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    try {
      const { user, workspace } = await this.prisma.$transaction(async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            email: dto.email,
            passwordHash,
            displayName: dto.displayName,
            lastLoginAt: new Date(),
          },
          select: {
            id: true,
            email: true,
            displayName: true,
            createdAt: true,
            lastLoginAt: true,
          },
        });

        const createdWorkspace = await tx.workspace.create({
          data: {
            name: `${dto.displayName}'s Workspace`,
            slug: slugifyWorkspace(dto.displayName),
            isPersonal: true,
          },
          select: {
            id: true,
            name: true,
            slug: true,
            isPersonal: true,
          },
        });

        await tx.workspaceMember.create({
          data: {
            workspaceId: createdWorkspace.id,
            userId: createdUser.id,
            role: "OWNER",
          },
        });

        await tx.refreshSession.create({
          data: {
            userId: createdUser.id,
            tokenHash,
            familyId,
            expiresAt: refreshExpiresAt,
            userAgent: meta.userAgent?.slice(0, 255),
            ipAddress: meta.ipAddress?.slice(0, 64),
          },
        });

        return { user: createdUser, workspace: createdWorkspace };
      });

      return {
        user,
        workspaces: [{ ...workspace, role: "OWNER" }],
        accessToken: this.signAccessToken(user),
        expiresIn: this.env.JWT_ACCESS_TTL_SECONDS,
        refreshToken,
        refreshExpiresAt,
      };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new AppHttpException(
          HttpStatus.CONFLICT,
          "DUPLICATE_EMAIL",
          "An account with this email already exists.",
        );
      }
      throw err;
    }
  }

  async login(
    dto: LoginDto,
    meta: { userAgent?: string; ipAddress?: string },
  ): Promise<AuthSessionResult> {
    const userRecord = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: {
        id: true,
        email: true,
        displayName: true,
        passwordHash: true,
        isActive: true,
        createdAt: true,
      },
    });

    if (!userRecord || !userRecord.isActive) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        "INVALID_CREDENTIALS",
        "Invalid email or password.",
      );
    }

    const valid = await argon2.verify(userRecord.passwordHash, dto.password);
    if (!valid) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        "INVALID_CREDENTIALS",
        "Invalid email or password.",
      );
    }

    const refreshToken = generateOpaqueToken();
    const tokenHash = hashOpaqueToken(refreshToken);
    const familyId = randomUUID();
    const refreshExpiresAt = new Date(
      Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    const lastLoginAt = new Date();
    const workspaces = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userRecord.id },
        data: { lastLoginAt },
      });

      await tx.refreshSession.create({
        data: {
          userId: userRecord.id,
          tokenHash,
          familyId,
          expiresAt: refreshExpiresAt,
          userAgent: meta.userAgent?.slice(0, 255),
          ipAddress: meta.ipAddress?.slice(0, 64),
        },
      });

      const memberships = await tx.workspaceMember.findMany({
        where: { userId: userRecord.id },
        select: {
          role: true,
          workspace: {
            select: { id: true, name: true, slug: true, isPersonal: true },
          },
        },
        orderBy: { createdAt: "asc" },
      });

      return memberships.map((m) => ({ ...m.workspace, role: m.role }));
    });

    const safeUser = {
      id: userRecord.id,
      email: userRecord.email,
      displayName: userRecord.displayName,
      createdAt: userRecord.createdAt,
      lastLoginAt,
    };

    return {
      user: safeUser,
      workspaces,
      accessToken: this.signAccessToken(safeUser),
      expiresIn: this.env.JWT_ACCESS_TTL_SECONDS,
      refreshToken,
      refreshExpiresAt,
    };
  }

  async refresh(
    rawRefreshToken: string | undefined,
    meta: { userAgent?: string; ipAddress?: string },
  ): Promise<AuthSessionResult> {
    if (!rawRefreshToken) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        "UNAUTHENTICATED",
        "Refresh token is required.",
      );
    }

    const tokenHash = hashOpaqueToken(rawRefreshToken);
    const existing = await this.prisma.refreshSession.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            displayName: true,
            isActive: true,
            createdAt: true,
            lastLoginAt: true,
          },
        },
      },
    });

    if (!existing) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        "UNAUTHENTICATED",
        "Invalid refresh token.",
      );
    }

    // Reuse detection: if a revoked token is presented, revoke the entire token family.
    if (existing.revokedAt !== null) {
      await this.prisma.refreshSession.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        "TOKEN_REUSED",
        "Refresh token has already been used. Please sign in again.",
      );
    }

    if (existing.expiresAt.getTime() <= Date.now() || !existing.user.isActive) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        "TOKEN_EXPIRED",
        "Refresh session has expired.",
      );
    }

    const nextRefreshToken = generateOpaqueToken();
    const nextTokenHash = hashOpaqueToken(nextRefreshToken);
    const nextExpiresAt = new Date(
      Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    const workspaces = await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshSession.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (revoked.count !== 1) {
        throw new AppHttpException(
          HttpStatus.UNAUTHORIZED,
          "TOKEN_REUSED",
          "Refresh token has already been rotated.",
        );
      }

      await tx.refreshSession.create({
        data: {
          userId: existing.userId,
          tokenHash: nextTokenHash,
          familyId: existing.familyId,
          expiresAt: nextExpiresAt,
          userAgent: meta.userAgent?.slice(0, 255),
          ipAddress: meta.ipAddress?.slice(0, 64),
        },
      });

      const memberships = await tx.workspaceMember.findMany({
        where: { userId: existing.userId },
        select: {
          role: true,
          workspace: {
            select: { id: true, name: true, slug: true, isPersonal: true },
          },
        },
        orderBy: { createdAt: "asc" },
      });
      return memberships.map((m) => ({ ...m.workspace, role: m.role }));
    });

    const safeUser = {
      id: existing.user.id,
      email: existing.user.email,
      displayName: existing.user.displayName,
      createdAt: existing.user.createdAt,
      lastLoginAt: existing.user.lastLoginAt,
    };

    return {
      user: safeUser,
      workspaces,
      accessToken: this.signAccessToken(safeUser),
      expiresIn: this.env.JWT_ACCESS_TTL_SECONDS,
      refreshToken: nextRefreshToken,
      refreshExpiresAt: nextExpiresAt,
    };
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) return;
    const tokenHash = hashOpaqueToken(rawRefreshToken);
    const existing = await this.prisma.refreshSession.findUnique({
      where: { tokenHash },
      select: { familyId: true },
    });
    if (!existing) return;

    await this.prisma.refreshSession.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async getProfile(userId: string): Promise<{
    user: AuthenticatedUser & { createdAt: Date; lastLoginAt: Date | null };
    workspaces: AuthenticatedWorkspace[];
  }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        displayName: true,
        isActive: true,
        createdAt: true,
        lastLoginAt: true,
      },
    });
    if (!user || !user.isActive) {
      throw new AppHttpException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "User not found.");
    }

    const memberships = await this.prisma.workspaceMember.findMany({
      where: { userId },
      select: {
        role: true,
        workspace: {
          select: { id: true, name: true, slug: true, isPersonal: true },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    return {
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        createdAt: user.createdAt,
        lastLoginAt: user.lastLoginAt,
      },
      workspaces: memberships.map((m) => ({ ...m.workspace, role: m.role })),
    };
  }
}
