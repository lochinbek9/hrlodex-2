import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Req, Res } from "@nestjs/common";
import {
  type AcceptInvitationRequest,
  type CreateInvitationRequest,
  type InvitationIdParams,
  type InvitationPreview,
  type MeResponse,
  type PreviewInvitationRequest,
  acceptInvitationRequestSchema,
  invitationIdParamsSchema,
  previewInvitationRequestSchema,
  type CreateInvitationResponse,
  type InvitationSummary,
  createInvitationRequestSchema,
} from "@hrlodex/contracts";
import { AuthService } from "../auth/auth.service.js";
import { CurrentAuth, Public, RequirePermission, requireOrganization } from "../auth/decorators.js";
import { HR_SESSION_COOKIE, readCookie, sessionCookie } from "../auth/session-token.js";
import type { AuthContext, HttpRequest, HttpResponse } from "../common/http.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";
import { InvitationsService } from "./invitations.service.js";

/** Invitations of the session's active organization. The organization never comes from the request. */
@Controller("invitations")
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    private readonly auth: AuthService,
  ) {}

  /** The session is optional on the public accept flow, so it is resolved here instead of by AuthGuard. */
  private async optionalSession(request: HttpRequest): Promise<AuthContext | null> {
    const token = readCookie(request, HR_SESSION_COOKIE);
    return token ? this.auth.resolve(token) : null;
  }

  /** Public: the token in the body is the credential. Same 400 for every unusable token. */
  @Public()
  @Post("preview")
  @HttpCode(HttpStatus.OK)
  async preview(
    @Body(new ZodValidationPipe(previewInvitationRequestSchema)) body: PreviewInvitationRequest,
    @Req() request: HttpRequest,
  ): Promise<InvitationPreview> {
    return this.invitations.preview(body.token, await this.optionalSession(request), request.ip ?? "unknown");
  }

  @Public()
  @Post("accept")
  @HttpCode(HttpStatus.OK)
  async accept(
    @Body(new ZodValidationPipe(acceptInvitationRequestSchema)) body: AcceptInvitationRequest,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<MeResponse> {
    const result = await this.invitations.accept(body, await this.optionalSession(request), request.ip ?? "unknown");
    if (result.newSessionToken) {
      response.setHeader("Set-Cookie", sessionCookie(result.newSessionToken, this.auth.secureCookies));
    }
    return result.me;
  }

  @RequirePermission("members.invite")
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(createInvitationRequestSchema)) body: CreateInvitationRequest,
  ): Promise<CreateInvitationResponse> {
    return this.invitations.create(requireOrganization(auth), body);
  }

  @RequirePermission("members.invite")
  @Get()
  list(@CurrentAuth() auth: AuthContext): Promise<InvitationSummary[]> {
    return this.invitations.listPending(requireOrganization(auth));
  }

  @RequirePermission("members.invite")
  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(invitationIdParamsSchema)) params: InvitationIdParams,
  ): Promise<void> {
    return this.invitations.revoke(requireOrganization(auth), params.id);
  }
}
