import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch } from "@nestjs/common";
import {
  type MemberIdParams,
  type MemberListResponse,
  type MemberSummary,
  type UpdateMemberRoleRequest,
  memberIdParamsSchema,
  updateMemberRoleRequestSchema,
} from "@hrlodex/contracts";
import { CurrentAuth, RequirePermission, requireOrganization } from "../auth/decorators.js";
import type { AuthContext } from "../common/http.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";
import { MembersService } from "./members.service.js";

/** Organization member management scoped strictly to the authenticated session's active organization. */
@Controller("members")
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @RequirePermission("members.read")
  @Get()
  list(@CurrentAuth() auth: AuthContext): Promise<MemberListResponse> {
    return this.members.list(requireOrganization(auth));
  }

  @RequirePermission("members.manage")
  @Patch(":id")
  updateRole(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(memberIdParamsSchema)) params: MemberIdParams,
    @Body(new ZodValidationPipe(updateMemberRoleRequestSchema)) body: UpdateMemberRoleRequest,
  ): Promise<MemberSummary> {
    return this.members.updateRole(requireOrganization(auth), params.id, body);
  }

  @RequirePermission("members.manage")
  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(memberIdParamsSchema)) params: MemberIdParams,
  ): Promise<void> {
    return this.members.remove(requireOrganization(auth), params.id);
  }
}
