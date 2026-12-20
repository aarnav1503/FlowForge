import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { Request, Response } from "express";
import { CORRELATION_ID_HEADER } from "@flowforge/shared";

const STATUS_CODE_MAP: Partial<Record<number, string>> = {
  [HttpStatus.BAD_REQUEST]: "BAD_REQUEST",
  [HttpStatus.UNAUTHORIZED]: "UNAUTHENTICATED",
  [HttpStatus.FORBIDDEN]: "FORBIDDEN",
  [HttpStatus.NOT_FOUND]: "NOT_FOUND",
  [HttpStatus.CONFLICT]: "CONFLICT",
  [HttpStatus.PAYLOAD_TOO_LARGE]: "PAYLOAD_TOO_LARGE",
  [HttpStatus.UNPROCESSABLE_ENTITY]: "UNPROCESSABLE_ENTITY",
  [HttpStatus.TOO_MANY_REQUESTS]: "RATE_LIMITED",
  [HttpStatus.SERVICE_UNAVAILABLE]: "SERVICE_UNAVAILABLE",
};

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request & { correlationId?: string }>();
    const res = ctx.getResponse<Response>();

    const correlationId =
      req.correlationId ?? (res.getHeader(CORRELATION_ID_HEADER) as string | undefined) ?? "unknown";

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = "INTERNAL_SERVER_ERROR";
    let message = "An unexpected error occurred.";
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const response = exception.getResponse();
      if (typeof response === "string") {
        code = STATUS_CODE_MAP[status] ?? "HTTP_ERROR";
        message = response;
      } else if (response && typeof response === "object") {
        const body = response as Record<string, unknown>;
        code =
          typeof body.code === "string"
            ? body.code
            : (STATUS_CODE_MAP[status] ?? "HTTP_ERROR");
        if (typeof body.message === "string") {
          message = body.message;
        } else if (Array.isArray(body.message)) {
          message = body.message.join("; ");
        } else {
          message = exception.message;
        }
        details = body.details;
      }
    } else if (exception instanceof Error) {
      // Never leak raw stack traces or internal errors to clients.
      this.logger.error(`[${correlationId}] Unhandled error: ${exception.message}`, exception.stack);
      if ((exception as { type?: string }).type === "entity.too.large") {
        status = HttpStatus.PAYLOAD_TOO_LARGE;
        code = "PAYLOAD_TOO_LARGE";
        message = "Request payload exceeds allowed size limit.";
      }
    } else {
      this.logger.error(`[${correlationId}] Non-Error exception thrown`);
    }

    res.status(status).json({
      error: {
        code,
        message,
        correlationId,
        ...(details !== undefined ? { details } : {}),
      },
    });
  }
}
