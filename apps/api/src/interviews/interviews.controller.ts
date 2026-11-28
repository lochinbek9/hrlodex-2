import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from "@nestjs/common";
import {
  type ApplicationIdParams,
  type ApplicationItem,
  type ApplicationListResponse,
  type CreateCandidateApplicationRequest,
  type CreateInterviewSessionRequest,
  type CreateInterviewSessionResponse,
  type InterviewDetail,
  type InterviewIdParams,
  type InterviewSummary,
  type JobIdParams,
  type ReissueInterviewInvitationRequest,
  applicationIdParamsSchema,
  createCandidateApplicationRequestSchema,
  createInterviewSessionRequestSchema,
  interviewIdParamsSchema,
  jobIdParamsSchema,
  reissueInterviewInvitationRequestSchema,
} from "@hrlodex/contracts";
import { CurrentAuth, RequirePermission, requireOrganization } from "../auth/decorators.js";
import type { AuthContext } from "../common/http.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";
import { InterviewsService } from "./interviews.service.js";

/**
 * HR endpoints for candidate applications, online interview session creation, copyable `#token`
 * candidate invitation issuance/re-issuance, and interview cancellation.
 */
@Controller()
export class InterviewsController {
  constructor(private readonly interviews: InterviewsService) {}

  @RequirePermission("candidates.write")
  @Post("jobs/:id/candidates")
  createCandidateApplication(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(jobIdParamsSchema)) params: JobIdParams,
    @Body(new ZodValidationPipe(createCandidateApplicationRequestSchema)) body: CreateCandidateApplicationRequest,
  ): Promise<ApplicationItem> {
    return this.interviews.createCandidateApplication(requireOrganization(auth), params.id, body);
  }

  @RequirePermission("applications.read")
  @Get("jobs/:id/applications")
  listJobApplications(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(jobIdParamsSchema)) params: JobIdParams,
  ): Promise<ApplicationListResponse> {
    return this.interviews.listJobApplications(requireOrganization(auth), params.id);
  }

  @RequirePermission("interviews.schedule")
  @Post("applications/:applicationId/interviews")
  createInterviewSession(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(applicationIdParamsSchema)) params: ApplicationIdParams,
    @Body(new ZodValidationPipe(createInterviewSessionRequestSchema)) body: CreateInterviewSessionRequest,
  ): Promise<CreateInterviewSessionResponse> {
    return this.interviews.createInterviewSession(requireOrganization(auth), params.applicationId, body);
  }

  @RequirePermission("interviews.read")
  @Get("interviews/:id")
  getInterviewById(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(interviewIdParamsSchema)) params: InterviewIdParams,
  ): Promise<InterviewDetail> {
    return this.interviews.getInterviewById(requireOrganization(auth), params.id);
  }

  @RequirePermission("interviews.schedule")
  @Post("interviews/:id/invitations")
  reissueInvitation(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(interviewIdParamsSchema)) params: InterviewIdParams,
    @Body(new ZodValidationPipe(reissueInterviewInvitationRequestSchema)) body: ReissueInterviewInvitationRequest,
  ): Promise<CreateInterviewSessionResponse> {
    return this.interviews.reissueInvitation(requireOrganization(auth), params.id, body);
  }

  @RequirePermission("interviews.schedule")
  @Post("interviews/:id/cancel")
  @HttpCode(HttpStatus.OK)
  cancelInterview(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(interviewIdParamsSchema)) params: InterviewIdParams,
  ): Promise<InterviewSummary> {
    return this.interviews.cancelInterview(requireOrganization(auth), params.id);
  }
}
