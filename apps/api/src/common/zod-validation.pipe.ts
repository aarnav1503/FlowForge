import { HttpStatus } from "@nestjs/common";
import { z } from "zod";
import { AppHttpException } from "./app-error";

export function parseWithZod<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown,
  code = "VALIDATION_ERROR",
  message = "Request validation failed.",
): z.infer<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppHttpException(
      HttpStatus.BAD_REQUEST,
      code,
      message,
      result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
  }
  return result.data;
}

export const uuidParamSchema = z.string().uuid("Identifier must be a valid UUID.");
