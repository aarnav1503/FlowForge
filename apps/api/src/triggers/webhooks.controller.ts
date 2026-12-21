import { All, Body, Controller, Inject, Param, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request, Response } from "express";
import { TriggersService } from "./triggers.service";

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
  correlationId?: string;
}

@ApiTags("webhooks")
@Controller("webhooks")
export class WebhooksController {
  constructor(@Inject(TriggersService) private readonly triggersService: TriggersService) {}

  @All(":pathToken")
  @ApiOperation({ summary: "Public authenticated webhook ingestion endpoint" })
  async ingest(
    @Param("pathToken") pathToken: string,
    @Req() req: RawBodyRequest,
    @Body() parsedBody: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === "string") {
        headers[key.toLowerCase()] = value;
      } else if (Array.isArray(value)) {
        headers[key.toLowerCase()] = value.join(", ");
      }
    }

    const rawBody =
      req.rawBody && Buffer.isBuffer(req.rawBody)
        ? req.rawBody
        : Buffer.from(
            typeof parsedBody === "string" ? parsedBody : JSON.stringify(parsedBody ?? {}),
            "utf8",
          );

    const result = await this.triggersService.ingestWebhook({
      pathToken,
      method: req.method,
      headers,
      query: (req.query ?? {}) as Record<string, unknown>,
      rawBody,
      parsedBody,
      correlationId: req.correlationId ?? "unknown",
    });

    if (result.retryAfterSeconds !== undefined) {
      res.setHeader("Retry-After", String(result.retryAfterSeconds));
    }
    res.status(result.httpStatus);
    return result.body;
  }
}
