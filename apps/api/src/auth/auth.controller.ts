import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from "@nestjs/common";
import {
  type LoginRequest,
  type MeResponse,
  type RegisterRequest,
  type SwitchOrganizationRequest,
  loginRequestSchema,
  registerRequestSchema,
  switchOrganizationRequestSchema,
} from "@hrlodex/contracts";
import type { AuthContext, HttpRequest, HttpResponse } from "../common/http.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";
import { AuthService } from "./auth.service.js";
import { CurrentAuth, Public, UserScoped } from "./decorators.js";
import { HR_SESSION_COOKIE, clearSessionCookie, readCookie, sessionCookie } from "./session-token.js";

function clientIp(request: HttpRequest): string {
  return request.ip ?? "unknown";
}

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post("register")
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body(new ZodValidationPipe(registerRequestSchema)) body: RegisterRequest,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<MeResponse> {
    const { token, me } = await this.auth.register(body, clientIp(request));
    response.setHeader("Set-Cookie", sessionCookie(token, this.auth.secureCookies));
    return me;
  }

  @Public()
  @Post("login")
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<MeResponse> {
    const { token, me } = await this.auth.login(body, clientIp(request));
    response.setHeader("Set-Cookie", sessionCookie(token, this.auth.secureCookies));
    return me;
  }

  /** Public so that a stale or already-revoked cookie can always be cleared. */
  @Public()
  @Post("logout")
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse): Promise<void> {
    await this.auth.logout(readCookie(request, HR_SESSION_COOKIE));
    response.setHeader("Set-Cookie", clearSessionCookie(this.auth.secureCookies));
  }

  @UserScoped()
  @Get("me")
  me(@CurrentAuth() auth: AuthContext): Promise<MeResponse> {
    return this.auth.me(auth);
  }

  @UserScoped()
  @Post("switch-organization")
  @HttpCode(HttpStatus.OK)
  switchOrganization(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(switchOrganizationRequestSchema)) body: SwitchOrganizationRequest,
  ): Promise<MeResponse> {
    return this.auth.switchOrganization(auth, body.organizationId);
  }
}
