import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { InvitationsController } from "../invitations/invitations.controller.js";
import { InvitationsService } from "../invitations/invitations.service.js";
import { OrgsController } from "../orgs/orgs.controller.js";
import { AuthController } from "./auth.controller.js";
import { AuthService } from "./auth.service.js";
import { AuthGuard, OriginGuard, PermissionGuard } from "./guards.js";
import { RateLimiter } from "./rate-limiter.js";

@Module({
  controllers: [AuthController, OrgsController, InvitationsController],
  providers: [
    AuthService,
    InvitationsService,
    RateLimiter,
    // Global guards run in this order: origin check, session check, access policy (deny by default).
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
  exports: [AuthService, RateLimiter],
})
export class AuthModule {}
