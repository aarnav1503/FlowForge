import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Response } from "express";
import { parseWithZod } from "../common/zod-validation.pipe";
import { API_ENV_TOKEN, ApiEnv } from "../env";
import { AuthRateLimitService } from "./auth-rate-limit.service";
import { loginSchema, refreshSchema, registerSchema } from "./auth.dto";
import { AuthGuard } from "./auth.guard";
import { AuthService, AuthSessionResult } from "./auth.service";
import {
  ACCESS_TOKEN_COOKIE,
  AuthRequest,
  AuthenticatedUser,
  REFRESH_TOKEN_COOKIE,
} from "./auth.types";
import { CurrentUser } from "./current-user.decorator";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(API_ENV_TOKEN) private readonly env: ApiEnv,
    @Inject(AuthRateLimitService) private readonly rateLimit: AuthRateLimitService,
  ) {}

  @Post("register")
  @ApiOperation({ summary: "Register a user and create their personal workspace" })
  async register(
    @Body() body: unknown,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const dto = parseWithZod(registerSchema, body);
    await this.rateLimit.checkRegister(req, res, dto.email);
    const session = await this.authService.register(dto, this.extractMeta(req));
    this.setAuthCookies(res, session);
    return this.toPublicSessionResponse(session);
  }

  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Sign in with email and password" })
  async login(
    @Body() body: unknown,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const dto = parseWithZod(loginSchema, body);
    await this.rateLimit.checkLogin(req, res, dto.email);
    const session = await this.authService.login(dto, this.extractMeta(req));
    this.setAuthCookies(res, session);
    return this.toPublicSessionResponse(session);
  }

  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Rotate refresh token and issue a new access token" })
  async refresh(
    @Body() body: unknown,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const parsedBody = parseWithZod(refreshSchema, body);
    const rawRefresh =
      parsedBody?.refreshToken ??
      (typeof req.cookies?.[REFRESH_TOKEN_COOKIE] === "string"
        ? (req.cookies[REFRESH_TOKEN_COOKIE] as string)
        : undefined);
    // Requests without a token cannot guess anything; counting them would only let
    // signed-out visitors use up the allowance of others behind the same address.
    if (rawRefresh) await this.rateLimit.checkRefresh(req, res);
    const session = await this.authService.refresh(rawRefresh, this.extractMeta(req));
    this.setAuthCookies(res, session);
    return this.toPublicSessionResponse(session);
  }

  @Post("logout")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Revoke the active refresh session and clear auth cookies" })
  async logout(@Req() req: AuthRequest, @Res({ passthrough: true }) res: Response): Promise<void> {
    const rawRefresh =
      typeof req.cookies?.[REFRESH_TOKEN_COOKIE] === "string"
        ? (req.cookies[REFRESH_TOKEN_COOKIE] as string)
        : undefined;
    await this.authService.logout(rawRefresh);
    this.clearAuthCookies(res);
  }

  @Get("me")
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Return the authenticated user and accessible workspaces" })
  async me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getProfile(user.id);
  }

  private extractMeta(req: AuthRequest) {
    return {
      userAgent: req.header("user-agent"),
      ipAddress: req.ip,
    };
  }

  private setAuthCookies(res: Response, session: AuthSessionResult): void {
    const base = {
      httpOnly: true,
      sameSite: "lax" as const,
      secure: this.env.AUTH_COOKIE_SECURE,
      path: "/",
    };
    res.cookie(ACCESS_TOKEN_COOKIE, session.accessToken, {
      ...base,
      maxAge: session.expiresIn * 1000,
    });
    res.cookie(REFRESH_TOKEN_COOKIE, session.refreshToken, {
      ...base,
      expires: session.refreshExpiresAt,
      path: "/api/v1/auth",
    });
  }

  private clearAuthCookies(res: Response): void {
    const base = {
      httpOnly: true,
      sameSite: "lax" as const,
      secure: this.env.AUTH_COOKIE_SECURE,
    };
    res.clearCookie(ACCESS_TOKEN_COOKIE, { ...base, path: "/" });
    res.clearCookie(REFRESH_TOKEN_COOKIE, { ...base, path: "/api/v1/auth" });
  }

  private toPublicSessionResponse(session: AuthSessionResult) {
    return {
      user: session.user,
      workspaces: session.workspaces,
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
    };
  }
}
