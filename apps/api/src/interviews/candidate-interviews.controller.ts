import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from "@nestjs/common";
import {
  type CandidateInterviewView,
  type ClaimCandidateInterviewRequest,
  type SubmitCandidateConsentsRequest,
  claimCandidateInterviewRequestSchema,
  submitCandidateConsentsRequestSchema,
} from "@hrlodex/contracts";
import { AuthService } from "../auth/auth.service.js";
import { CandidateInterview, CurrentCandidateAuth, Public } from "../auth/decorators.js";
import { candidateSessionCookie, clearCandidateSessionCookie } from "../auth/session-token.js";
import type { CandidateAuthContext, HttpRequest, HttpResponse } from "../common/http.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";
import { CandidateInterviewsService } from "./candidate-interviews.service.js";

/**
 * Candidate Portal endpoints scoped strictly to the single interview bound to the candidate's
 * session cookie (`hrlodex_candidate_session`).
 */
@Controller("candidate/interviews")
export class CandidateInterviewsController {
  constructor(
    private readonly candidateInterviews: CandidateInterviewsService,
    private readonly auth: AuthService,
  ) {}

  @Public()
  @Post("claim")
  @HttpCode(HttpStatus.OK)
  async claim(
    @Body(new ZodValidationPipe(claimCandidateInterviewRequestSchema)) body: ClaimCandidateInterviewRequest,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<CandidateInterviewView> {
    const claimed = await this.candidateInterviews.claim(body.token, request.ip ?? "unknown");
    response.setHeader(
      "set-cookie",
      candidateSessionCookie(claimed.sessionToken, claimed.maxAgeSeconds, this.auth.secureCookies),
    );
    return claimed.view;
  }

  @CandidateInterview()
  @Get("current")
  getCurrent(@CurrentCandidateAuth() candidateAuth: CandidateAuthContext): Promise<CandidateInterviewView> {
    return this.candidateInterviews.getCurrent(candidateAuth);
  }

  @CandidateInterview()
  @Post("current/consents")
  @HttpCode(HttpStatus.OK)
  submitConsents(
    @CurrentCandidateAuth() candidateAuth: CandidateAuthContext,
    @Body(new ZodValidationPipe(submitCandidateConsentsRequestSchema)) body: SubmitCandidateConsentsRequest,
  ): Promise<CandidateInterviewView> {
    return this.candidateInterviews.submitConsents(candidateAuth, body);
  }

  @CandidateInterview()
  @Post("current/consents/withdraw")
  @HttpCode(HttpStatus.NO_CONTENT)
  async withdrawConsents(
    @CurrentCandidateAuth() candidateAuth: CandidateAuthContext,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<void> {
    await this.candidateInterviews.withdrawConsents(candidateAuth);
    response.setHeader("set-cookie", clearCandidateSessionCookie(this.auth.secureCookies));
  }

  @CandidateInterview()
  @Post("current/start")
  @HttpCode(HttpStatus.OK)
  startInterview(@CurrentCandidateAuth() candidateAuth: CandidateAuthContext): Promise<CandidateInterviewView> {
    return this.candidateInterviews.startInterview(candidateAuth);
  }
}
