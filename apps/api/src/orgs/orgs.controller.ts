import { Body, Controller, Get, HttpCode, HttpStatus, Post } from "@nestjs/common";
import {
  type CreateOrganizationRequest,
  type MeResponse,
  type MembershipSummary,
  createOrganizationRequestSchema,
} from "@hrlodex/contracts";
import { AuthService } from "../auth/auth.service.js";
import { CurrentAuth, UserScoped } from "../auth/decorators.js";
import type { AuthContext } from "../common/http.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";

@Controller("orgs")
export class OrgsController {
  constructor(private readonly auth: AuthService) {}

  /** Organizations the current user is a member of (only their own memberships, RLS membership_self_read). */
  @UserScoped()
  @Get()
  async list(@CurrentAuth() auth: AuthContext): Promise<MembershipSummary[]> {
    return (await this.auth.me(auth)).memberships;
  }

  @UserScoped()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(createOrganizationRequestSchema)) body: CreateOrganizationRequest,
  ): Promise<MeResponse> {
    return this.auth.createOrganization(auth, body.name);
  }
}
