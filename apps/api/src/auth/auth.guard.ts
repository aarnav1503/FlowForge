import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable } from "@nestjs/common";
import { AppHttpException } from "../common/app-error";
import { PrismaService } from "../prisma/prisma.service";
import { AuthService } from "./auth.service";
import { ACCESS_TOKEN_COOKIE, AuthRequest } from "./auth.types";

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const token = this.extractToken(req);

    if (!token) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        "UNAUTHENTICATED",
        "Authentication is required.",
      );
    }

    const payload = this.authService.verifyAccessToken(token);
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, displayName: true, isActive: true },
    });

    if (!user || !user.isActive) {
      throw new AppHttpException(
        HttpStatus.UNAUTHORIZED,
        "UNAUTHENTICATED",
        "Account is inactive or no longer exists.",
      );
    }

    req.user = {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
    };
    return true;
  }

  private extractToken(req: AuthRequest): string | undefined {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const bearer = authHeader.slice(7).trim();
      if (bearer.length > 0) return bearer;
    }
    const cookieToken = req.cookies?.[ACCESS_TOKEN_COOKIE] as unknown;
    return typeof cookieToken === "string" && cookieToken.length > 0 ? cookieToken : undefined;
  }
}
