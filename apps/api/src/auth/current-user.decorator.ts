import { createParamDecorator, ExecutionContext, HttpStatus } from "@nestjs/common";
import { AppHttpException } from "../common/app-error";
import { AuthRequest, AuthenticatedUser } from "./auth.types";

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const req = ctx.switchToHttp().getRequest<AuthRequest>();
    if (!req.user) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        "UNAUTHENTICATED",
        "Authentication is required.",
      );
    }
    return req.user;
  },
);
