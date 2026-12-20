import { randomUUID } from "node:crypto";
import { Injectable, NestMiddleware } from "@nestjs/common";
import { NextFunction, Request, Response } from "express";
import { CORRELATION_ID_HEADER } from "@flowforge/shared";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const incoming = req.header(CORRELATION_ID_HEADER);
    const correlationId = incoming && UUID_REGEX.test(incoming) ? incoming : randomUUID();
    res.setHeader(CORRELATION_ID_HEADER, correlationId);
    (req as Request & { correlationId?: string }).correlationId = correlationId;
    next();
  }
}
