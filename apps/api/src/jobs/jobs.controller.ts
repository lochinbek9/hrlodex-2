import { Body, Controller, Get, Param, Patch, Post, Put, Query } from "@nestjs/common";
import {
  type CreateJobRequest,
  type InterviewQuestionsResponse,
  type JobDetail,
  type JobIdParams,
  type JobListResponse,
  type ListJobsQuery,
  type ScorecardResponse,
  type UpdateJobRequest,
  type UpsertInterviewQuestionsRequest,
  type UpsertScorecardRequest,
  createJobRequestSchema,
  jobIdParamsSchema,
  listJobsQuerySchema,
  updateJobRequestSchema,
  upsertInterviewQuestionsRequestSchema,
  upsertScorecardRequestSchema,
} from "@hrlodex/contracts";
import { CurrentAuth, RequirePermission, requireOrganization } from "../auth/decorators.js";
import type { AuthContext } from "../common/http.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";
import { JobsService } from "./jobs.service.js";

/**
 * Vacancy (`Job`), Job Requirements (`JobRequirement`), and Evaluation Criteria (`Scorecard` +
 * `ScorecardCriterion`) endpoints scoped strictly to the session's active organization.
 *
 * Per B2.0 Approved Decision #4, `HIRING_MANAGER` assigned-scope access is deferred until B2.9
 * (`job_assignments`), so endpoints enforce organization-wide `jobs.read` / `jobs.write`.
 */
@Controller("jobs")
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @RequirePermission("jobs.write")
  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(createJobRequestSchema)) body: CreateJobRequest,
  ): Promise<JobDetail> {
    return this.jobs.create(requireOrganization(auth), body);
  }

  @RequirePermission("jobs.read")
  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(listJobsQuerySchema)) query: ListJobsQuery,
  ): Promise<JobListResponse> {
    return this.jobs.list(requireOrganization(auth), query);
  }

  @RequirePermission("jobs.read")
  @Get(":id")
  getById(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(jobIdParamsSchema)) params: JobIdParams,
  ): Promise<JobDetail> {
    return this.jobs.getById(requireOrganization(auth), params.id);
  }

  @RequirePermission("jobs.write")
  @Patch(":id")
  update(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(jobIdParamsSchema)) params: JobIdParams,
    @Body(new ZodValidationPipe(updateJobRequestSchema)) body: UpdateJobRequest,
  ): Promise<JobDetail> {
    return this.jobs.update(requireOrganization(auth), params.id, body);
  }

  @RequirePermission("jobs.read")
  @Get(":id/scorecard")
  getScorecard(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(jobIdParamsSchema)) params: JobIdParams,
  ): Promise<ScorecardResponse> {
    return this.jobs.getScorecard(requireOrganization(auth), params.id);
  }

  @RequirePermission("jobs.write")
  @Put(":id/scorecard")
  upsertScorecard(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(jobIdParamsSchema)) params: JobIdParams,
    @Body(new ZodValidationPipe(upsertScorecardRequestSchema)) body: UpsertScorecardRequest,
  ): Promise<ScorecardResponse> {
    return this.jobs.upsertScorecard(requireOrganization(auth), params.id, body);
  }

  @RequirePermission("jobs.read")
  @Get(":id/questions")
  getQuestions(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(jobIdParamsSchema)) params: JobIdParams,
  ): Promise<InterviewQuestionsResponse> {
    return this.jobs.getQuestions(requireOrganization(auth), params.id);
  }

  @RequirePermission("jobs.write")
  @Put(":id/questions")
  upsertQuestions(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(jobIdParamsSchema)) params: JobIdParams,
    @Body(new ZodValidationPipe(upsertInterviewQuestionsRequestSchema)) body: UpsertInterviewQuestionsRequest,
  ): Promise<InterviewQuestionsResponse> {
    return this.jobs.upsertQuestions(requireOrganization(auth), params.id, body);
  }
}
