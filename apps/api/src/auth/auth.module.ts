import { Global, Module } from "@nestjs/common";
import { AuthRateLimitService } from "./auth-rate-limit.service";
import { AuthController } from "./auth.controller";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";

@Global()
@Module({
  controllers: [AuthController],
  providers: [AuthService, AuthGuard, AuthRateLimitService],
  exports: [AuthService, AuthGuard],
})
export class AuthModule {}
