# B2.0 — Core Online Interview & Vacancy Fit MVP: Architecture & Implementation Plan

- **Repository**: `hrlodex-2`
- **Baseline Commit (`HEAD`)**: `7c8e7d06ad99acd35482121caa813fe2c897826b` (`main`)
- **Status**: Approved (Product Owner decisions locked on 2026-11-28; `B2.1` implemented at `22b06ef`; `B2.2` active)
- **Document Location Note**: The repository previously contained only `README.md` at the root (referencing an external bootstrap document `HRLODEX_2_IMPLEMENTATION_PLAN.md`). `docs/product/CORE_INTERVIEW_MVP_PLAN.md` establishes the in-repository product/architecture documentation hierarchy recommended by the B2.0 specification.

---

## 1. Current Implementation Audit

Every package, migration, API module, worker processor, frontend route, and CI check in the repository was inspected directly against source code at commit `7c8e7d0`.

### 1.1 Summary Matrix

| Area | Implemented (Production-Ready) | Partially Implemented (Schema / Infra / Guards Only) | Documentation-Only | Missing |
|---|---|---|---|---|
| **Vacancies / Jobs** | Synthetic seed inserts `Job`, `JobRequirement`, `PipelineStage` (`packages/db/prisma/seed.ts`); RBAC grants `jobs.read`, `jobs.write`, `jobs.assign` (`packages/contracts/src/rbac.ts`). | PostgreSQL tables `jobs`, `job_requirements`, `pipeline_stages` with `ENABLE + FORCE ROW LEVEL SECURITY` and composite `(id, organization_id)` FKs (`packages/db/prisma/schema.prisma`). | `HIRING_MANAGER` `"assigned"` scope documented in `README.md` and `rbac.ts`. | Job CRUD API, Zod contracts (note: `packages/contracts/src/jobs.ts` is the BullMQ payload contract, **not** vacancy schemas), HR UI routes, and `job_assignments` table. |
| **Candidates & Applications** | None at API/UI layer. | Tables `candidate_accounts` (global), `candidates`, `applications`, `stage_changes`, `notes` (tenant RLS); `sessions` table supports `audience = 'CANDIDATE'` with DB `CHECK` constraint `sessions_owner_check`; RBAC grants `candidates.*`, `applications.*`, `notes.write`. | `apps/candidate-web/app/page.tsx` notes candidate application & consent pages are planned for later stages. | Candidate/application CRUD APIs, candidate session token issuance/resolution, HR candidate/application views. |
| **Candidate Portal (`apps/candidate-web`)** | Next.js `16.4.6` app on `:3002`, Uzbek `<html lang="uz">`, `@hrlodex/ui` integration, `/api/v1/health` status card, CORS + `OriginGuard` allowlist (`CANDIDATE_WEB_ORIGIN`), ESLint boundary blocking `@hrlodex/hr-web` imports (`apps/candidate-web/eslint.config.js`). | None. | Placeholder copy on `/`. | API client, token-fragment extraction, candidate auth/session handling, consent screens, microphone check + practice recorder, interview flow, unit tests, and Playwright E2E suite. |
| **Authentication & Invitations** | HR register/login/logout/me, org creation & switching (`apps/api/src/auth/*`); Argon2id password hashing; `HttpOnly` `SameSite=Lax` cookie (`hrlodex_hr_session`, SHA-256 stored); HR team invitations (`POST/GET/DELETE /invitations`, `preview`, `accept`, `/invite#token=...` fragment stripping, RLS `invitation_by_token`, atomic conditional claim). | `Session` schema already supports `SessionAudience.CANDIDATE` (`candidate_account_id` non-null, `user_id` null, `active_organization_id` null). | Failed-login organization-independent security event log noted in `README.md`. | Candidate interview invitation links/tokens, candidate session cookie & resolver, candidate route access decorator/guard. |
| **API Modules (`apps/api`)** | `DatabaseModule`, `RedisModule`, `HealthModule`, `AuditModule` (`GET /api/v1/audit-logs`), `AuthModule` (auth + orgs + invitations), `MembersModule` (`GET/PATCH/DELETE /api/v1/members`), `ZodValidationPipe`, Redis fail-closed `RateLimiter`. | Global `OriginGuard`, `AuthGuard`, and `PermissionGuard` enforce default-deny access policies across all controllers. | None. | Vacancies/Jobs, Scorecards/Evaluation Criteria, Interviews, Candidate Portal interview endpoints, Media/Files, Reports/Reviews, BullMQ queue producers. |
| **Database & Migrations (`packages/db`)** | Prisma `7.10.1` (`@prisma/adapter-pg`), 4 global tables + 25 tenant tables, `01-roles.sql` (`hrlodex_migrator` owner vs `hrlodex_app` `NOBYPASSRLS`), 3 SQL migrations, `withTenantContext` & `withInvitationTokenContext`, 20+ RLS & composite-FK integration assertions (`packages/db/test/rls.int.test.ts`). | Pre-provisioned B0 tables for `scorecards`, `scorecard_criteria`, `interviews`, `interview_participants`, `consents`, `files`, `recordings`, `transcripts`, `transcript_segments`, `interview_reports`, `report_scores`, `ai_jobs`. | Manual migration note in `README.md` (`prisma migrate dev` fails shadow DB with `P3006` because `b1_auth_rls` revokes `_prisma_migrations` from `hrlodex_app`). | Requirement linkage on `scorecard_criteria`, structured `interview_questions`, per-question `candidate_responses`, candidate `interview_invitations`, and online interview lifecycle columns. |
| **Worker & Queues (`apps/worker`)** | NestJS + BullMQ `6.7.8` worker, `SYSTEM_QUEUE` (`ping` processor), `createOnceReporter`, strict `tenantJobPayloadSchema` (`{ organizationId, resourceId }`), static build-time guard `apps/worker/src/payload-guard.test.ts`. | `workerEnvSchema` validates `DATABASE_URL` and `@hrlodex/db` is a dependency of `@hrlodex/worker`, plus `ai_jobs` table exists in DB. | Comment in `apps/worker/src/queues.ts` mentioning future `cv`, `matching`, `transcription`, `report` queues. | Prisma wiring inside `WorkerModule`, `@nestjs/bullmq` producer setup in `apps/api`, `transcription` and `interview-report` queues/processors, retry/idempotency orchestration. |
| **File / Media Storage** | Local SeaweedFS `4.54` S3 server on `127.0.0.1:8333` in `infra/docker/docker-compose.yml` (`infra/docker/storage/s3.json`). | `.env.example` defines `S3_*` variables; `files` (`FileObject`) and `recordings` (`Recording`) tables exist in PostgreSQL. | Comment on `FileObject`: `storageKey always starts with "org/{organizationId}/"`. | S3 SDK dependency, `S3_*` validation in `apiEnvSchema`/`workerEnvSchema`, bucket bootstrap, validated audio upload & playback service, MIME/magic-byte/SHA-256 verification, 30-day retention purge worker, SeaweedFS startup in `.github/workflows/ci.yml`. |
| **AI Provider Abstractions** | None. | Tracking columns (`model`, `promptVersion`, `costMicros`, `lastErrorCode`) exist on `ai_jobs`, `interview_reports`, and `match_results`. | Comments in `schema.prisma` stating weights and overall scores are computed server-side, never by AI. | Provider-agnostic STT & structured assessment interfaces, deterministic offline stubs for dev/test/E2E, prompt version registry, quote-verification logic. |
| **Authorization, RLS & Audit** | Full RBAC v2 (`OWNER`, `HR_MANAGER`, `RECRUITER`, `HIRING_MANAGER`), route-policy reflection test (`apps/api/test/rbac-invitations.int.test.ts`), append-only `audit_logs`, `sanitizeAuditMetadata` PII/secret filter, `/team` and `/audit-logs` UI in `apps/hr-web`. | `audit_logs.actor_candidate_account_id` column exists in DB; `HIRING_MANAGER` `"assigned"` scope is modeled in `decideAccess()` (`apps/api/src/auth/access-policy.ts`) but blocked until `job_assignments` exists. | Security event log for unauthenticated/org-less failures in `README.md`. | Audit action/resource enums for vacancies, scorecards, consents, interviews, recordings, transcripts, and assessments; candidate audit actor support in `AuditService.record()`. |

### 1.2 Key Mismatch Found in B0 Pre-Provisioned Schema

The B0 `schema.prisma` models (`Interview`, `Recording`, `Transcript`, `InterviewReport`) were drafted around a **scheduled calendar interview with a single uploaded recording** (`scheduledStartAt`, `InterviewParticipant`, `InterviewStatus = SCHEDULED | COMPLETED | CANCELLED`, `Transcript.recordingId` non-null, and no question or per-turn response tables).

To support HRlodex 2.0's actual core product—**an asynchronous, AI-conducted online voice interview evaluated against vacancy requirements**—we **extend** the existing B0 tables rather than duplicating them, linking `ScorecardCriterion` to `JobRequirement` in `B2.1` and adding `interview_questions`, `interview_invitations`, `candidate_responses`, and interview-level `Transcript` lineage in `B2.2`.

---

## 2. MVP Scope, Approved Product Decisions & Explicit Exclusions

### 2.1 Core Value Proposition

> **HR defines a vacancy with weighted requirements and structured evaluation criteria/questions, invites a candidate via a secure expiring link, the candidate completes a consented voice-recorded AI interview in the Candidate Portal, and HR reviews a timestamped, quote-verified vacancy-fit report to make a human hiring decision.**

### 2.2 Approved Product Owner Decisions (Locked 2026-11-28)

1. **Provider-Agnostic AI & STT Integrations (Offline Stubs Only in `B2.1–B2.8`)**:
   - Keep `SpeechToTextProvider` and `InterviewAssessmentProvider` strictly provider-agnostic.
   - Use deterministic offline stubs (`StubSpeechToTextProvider`, `StubInterviewAssessmentProvider`) across local development, unit tests, integration tests, and Playwright E2E tests.
   - Do **not** select, install, or enable any production cloud AI/STT vendor in `B2.1–B2.8`; production provider selection will follow dedicated Uzbek-language accuracy, privacy, data-residency, and cost benchmarking.
2. **Deterministic Interview Question Delivery**:
   - MVP uses HR-configured, deterministic interview questions delivered in fixed configured order to preserve compliance and cross-candidate assessment comparability.
   - AI may deliver the configured questions and process candidate responses, but **unscripted live LLM follow-up questions are excluded** across `B2.1–B2.8`.
3. **Single Final Response per Question + Separate Practice Step**:
   - Each question allows **one final submitted response**; once a candidate response is submitted (`UPLOADED`), it is **immutable** in the normal candidate workflow (cannot be edited, re-recorded, or replaced).
   - Provide a separate microphone check and ungraded practice recording before Question 1 begins.
   - Handle technical interruptions and upload recovery (e.g., network drop while transmitting an un-persisted recording blob or page reload mid-interview) idempotently without silently creating extra recording or assessment attempts.
4. **`HIRING_MANAGER` Assigned Scope Deferred to `B2.9`**:
   - Defer `job_assignments` and `"assigned"`-scope authorization to `B2.9`.
   - Phases `B2.1–B2.8` operate with `OWNER`, `HR_MANAGER`, and `RECRUITER` under existing RBAC rules (`packages/contracts/src/rbac.ts`), while `HIRING_MANAGER` remains denied (`403`) on organization-wide endpoints.
5. **30-Day Centralized Audio Retention, Prompt Consent-Withdrawal Purge & Copyable Fragment Links**:
   - Default audio retention period is **30 days** (`DEFAULT_AUDIO_RETENTION_DAYS = 30`), centralized in a single retention policy module designed for future organization-level configuration.
   - Consent withdrawal triggers **prompt deletion** of associated audio objects in private storage and applicable derived data (recordings, transcripts, and AI assessment reports/scores), subject to documented legal and operational requirements (preserving append-only PII-free `audit_logs` and the `Consent` withdrawal timestamp).
   - MVP uses **copyable candidate invitation links** (`{CANDIDATE_WEB_ORIGIN}/interview#token=...` URL fragment delivery, immediate `history.replaceState` removal, SHA-256 hash stored in DB, strict expiration, and zero token exposure in server or audit logs) prior to transactional email integration.
6. **Human Control Over Hiring Decisions**:
   - AI never autonomously rejects, advances, or hires candidates. Final hiring decisions (`Application.status`) remain exclusively human-controlled.

### 2.3 MVP Functional Scope

1. **Vacancy, Requirements & Evaluation Criteria (`HR Workspace` — `B2.1`)**:
   - Create, list, filter, edit, publish, and close Vacancies (`Job`) with ordered `MANDATORY` and `OPTIONAL` requirements (`JobRequirement`) and HR-defined weights (`1..10`).
   - Automatically increment `Job.version` whenever requirements or their weights change.
   - Configure a versioned Evaluation Scorecard (`Scorecard` + `ScorecardCriterion`) per vacancy, optionally linking criteria to specific `JobRequirement` rows and supporting one-click seeding of criteria from vacancy requirements. Once a `Scorecard` version is referenced by an `Interview` or `InterviewReport`, edits automatically create `version + 1`.
2. **Deterministic Interview Question Configuration & Secure Candidate Invitations (`HR Workspace` — `B2.2`, `B2.5`)**:
   - Configure ordered, deterministic `InterviewQuestion` items (`promptText`, `guidanceText?`, `maxAnswerSeconds`) on the vacancy's `Scorecard`.
   - Add a candidate (`Candidate` + `Application`) and generate an expiring, revocable `#token=...` copyable interview link (`InterviewInvitation`).
3. **Candidate Consents, Mic Check/Practice & Voice Interview (`Candidate Portal` — `B2.3`, `B2.6`)**:
   - Strip `#token=...` immediately via `history.replaceState`, exchange it for an `HttpOnly` `SameSite=Lax` cookie (`hrlodex_candidate_session`) bound strictly to `scopedInterviewId`.
   - Capture separate `RECORDING_CONSENT` and `AI_PROCESSING_CONSENT` checkboxes.
   - Provide a pre-interview microphone check and ungraded practice recordingplayback check.
   - Deliver configured questions in exact deterministic order, capture **one immutable final voice response** per question (with idempotent upload retry for network interruptions), and submit the interview.
4. **Offline-Stubbable Transcription & Evidence-Based Assessment (`Worker` — `B2.4`)**:
   - Transcribe uploaded question recordings via `SpeechToTextProvider` (deterministic stub in `B2.1–B2.8`) into an immutable `ORIGINAL` (`version = 1`) `Transcript` + `TranscriptSegment` rows.
   - Evaluate via `InterviewAssessmentProvider` (deterministic stub in `B2.1–B2.8`) against `ScorecardCriterion` and linked `JobRequirement` rows, enforce server-side verbatim quote substring verification, treat insufficient evidence as `UNKNOWN` (`score: null`), and compute `overallScore` & `coverage` deterministically on the server.
5. **HR Review & Human Hiring Decision (`HR Workspace` — `B2.5`)**:
   - Review synchronized audio playback, transcript segments, per-criterion scores/quotes, mandatory-requirement match status, and record the human hiring decision (`ACTIVE`, `HIRED`, `REJECTED`).

### 2.4 Explicit MVP Exclusions

- **General HRIS / Administration**: Payroll, leave, attendance, employee onboarding, org charts, performance management.
- **Complex ATS Automation**: Multi-stage drag-and-drop Kanban automation, bulk CSV imports, public job boards, external job-board syndication.
- **CV Parsing & Resume Matching (`CV_PARSE`, `MATCH`)**: Deferred until post-MVP (`B3`).
- **Unscripted Live LLM Follow-Up Questions**: Strictly excluded in `B2.1–B2.8`.
- **Production Cloud AI / STT Vendor Lock-In**: Strictly excluded in `B2.1–B2.8`.
- **Live Video / WebRTC Streaming & Calendar Sync**: Excluded in MVP.
- **Autonomous AI Rejection / Stack-Ranking & Prohibited Biometric/Trait Inferences**: Permanently excluded (no personality, emotion, sentiment, voice pitch, regional accent, or demographic inference).
- **`HIRING_MANAGER` Assigned-Scope Filtering (`job_assignments`)**: Deferred to `B2.9`.

---

## 3. Proposed System Architecture

### 3.1 Component & Data Flow Diagram

```mermaid
flowchart LR
  subgraph Frontends["First-Party Web Apps (Next.js 16)"]
    HRWeb["apps/hr-web (:3001)<br/>Vacancies, Rubrics, Invites, Fit Reports"]
    CandWeb["apps/candidate-web (:3002)<br/>Token Entry, Consents, Mic Practice, Voice Interview"]
  end

  subgraph Backend["Backend Services (NestJS 12)"]
    API["apps/api (:4000 /api/v1)<br/>Guards, Zod Pipes, Validated Media, Enqueue"]
    Worker["apps/worker (BullMQ)<br/>STT Pipeline, Assessment Verifier, 30d Retention Sweeper"]
  end

  subgraph Infra["Data & Storage Layer"]
    PG[("PostgreSQL 18<br/>FORCE RLS + Composite FKs")]
    Redis[("Redis 8<br/>Rate Limits + BullMQ Queues")]
    S3[("S3 Object Storage<br/>Private Audio, 30d Default TTL")]
  end

  subgraph Providers["Provider-Agnostic AI Ports (Deterministic Stubs in B2.1-B2.8)"]
    STT["SpeechToTextProvider<br/>(StubSpeechToTextProvider)"]
    LLM["InterviewAssessmentProvider<br/>(StubInterviewAssessmentProvider)"]
  end

  HRWeb -- "HttpOnly hrlodex_hr_session + Origin" --> API
  CandWeb -- "HttpOnly hrlodex_candidate_session + Origin" --> API
  API -- "withTenantContext / withInterviewTokenContext" --> PG
  API -- "RateLimiter + parseTenantJobPayload()" --> Redis
  API -- "PutObject / DeleteObject / Presigned GET" --> S3
  Redis -- "transcription / interview-report / retention jobs" --> Worker
  Worker -- "withTenantContext({ organizationId })" --> PG
  Worker -- "GetObject / DeleteObject" --> S3
  Worker --> STT
  Worker --> LLM
```

### 3.2 Key Architectural Decisions

1. **Strict Audience Separation**:
   - HR endpoints require `hrlodex_hr_session` and `@RequirePermission(...)` (`OWNER`, `HR_MANAGER`, `RECRUITER` in `B2.1–B2.8`).
   - Candidate interview endpoints (`/api/v1/candidate/interviews/...`) authenticate via `hrlodex_candidate_session` (`audience = 'CANDIDATE'`, bound to `scopedInterviewId`) and carry `@CandidateInterview()`, preserving 100% default-deny route-policy enforcement.
2. **Immutable Single-Submission Audio Upload + Idempotent Technical Recovery**:
   - Pre-interview microphone check and practice recording stay strictly client-local in browser memory (`Blob` + `URL.createObjectURL`) and are discarded before Question 1 starts—never uploaded or scored.
   - During the interview, each question accepts **one final response**. To handle flaky mobile Wi-Fi without granting extra recording takes, the client generates an idempotency key (`clientUploadId` UUID + audio `sha256`) for the recorded blob: if the HTTP response drops after upload or mid-transmission, retrying the same `clientUploadId` either returns the already-persisted `CandidateResponse(UPLOADED)` or completes the first upload, while any attempt to upload a different recording after `status == UPLOADED` is rejected with `409 Conflict`.
3. **Centralized Retention Policy (`packages/contracts/src/retention.ts`)**:
   - Defines `DEFAULT_AUDIO_RETENTION_DAYS = 30` and `resolveAudioRetentionDays(orgSettings?)` in one shared module so future per-organization retention configuration requires zero scattered magic numbers.
   - `FileObject` / `Recording` tracks `expiresAt = createdAt + 30 days` (computed via the centralized policy). Consent withdrawal immediately deletes the S3 audio objects and purges derived `Recording`, `Transcript`, `TranscriptSegment`, `InterviewReport`, and `ReportScore` rows inside an audited transaction.
4. **Provider-Agnostic Ports with Deterministic Stubs**:
   - `SpeechToTextProvider` and `InterviewAssessmentProvider` have zero dependency on any commercial AI SDK. `B2.1–B2.8` wire deterministic offline stubs so local development and CI require no external credentials or network access.

---

## 4. Domain Model & Schema Evolution

### 4.1 Entity Mapping & Phased Introduction

| Conceptual Entity | Repository Prisma Model (`@@map`) | Strategy & Phase |
|---|---|---|
| `Vacancy` | `Job` (`jobs`) | **Reuse existing** (`B2.1`). |
| `VacancyRequirement` | `JobRequirement` (`job_requirements`) | **Reuse existing** (`B2.1`). |
| `InterviewTemplate` / Rubric | `Scorecard` (`scorecards`) | **Extend existing** (`B2.1` adds `description?` and `(organizationId, jobId)` index; `B2.2` adds deterministic `InterviewQuestion` children). |
| `AssessmentCriterion` | `ScorecardCriterion` (`scorecard_criteria`) | **Extend existing** (`B2.1` adds optional composite FK `(jobRequirementId, organizationId) -> JobRequirement` with `ON DELETE RESTRICT`). |
| `InterviewQuestion` | `InterviewQuestion` (`interview_questions`) | **New tenant table** (`B2.2`) for ordered deterministic HR questions on `Scorecard`. |
| `Candidate` & `Application` | `Candidate` (`candidates`) + `Application` (`applications`) | **Reuse existing** (`B2.2`; `B2.1` already auto-seeds default `PipelineStage` rows per `Job`). |
| `InterviewSession` | `Interview` (`interviews`) | **Extend existing** (`B2.2` adds online lifecycle statuses, `expiresAt`, `consentedAt`, `startedAt`, `submittedAt`, `completedAt`, `cancelledAt`, `reviewedById`, `reviewedAt`, `currentQuestionPosition`). |
| `InterviewInvitation` | `InterviewInvitation` (`interview_invitations`) | **New tenant table** (`B2.2`) with SHA-256 `tokenHash`, `expiresAt`, `revokedAt`, and SELECT-only RLS policy `interview_invitation_by_token`. |
| `CandidateConsent` | `Consent` (`consents`) | **Reuse existing** (`B2.2` — separate `RECORDING_CONSENT` and `AI_PROCESSING_CONSENT`). |
| `CandidateResponse` | `CandidateResponse` (`candidate_responses`) | **New tenant table** (`B2.2`/`B2.3`) enforcing 1 final response per `(interviewId, questionId)` + `clientUploadId` idempotency key for network-drop recovery. |
| `Recording` & `FileObject` | `Recording` (`recordings`) + `FileObject` (`files`) | **Extend existing** (`B2.3` adds `durationMs?` and centralized 30-day `retentionExpiresAt`). |
| `Transcript` & `TranscriptSegment` | `Transcript` (`transcripts`) + `TranscriptSegment` (`transcript_segments`) | **Extend existing** (`B2.4` links `Transcript` to `(interviewId, organizationId)` and `TranscriptSegment` to `(responseId, organizationId)`). |
| `AssessmentResult` | `InterviewReport` (`interview_reports`) + `ReportScore` (`report_scores`) | **Extend existing** (`B2.4` adds `coverage`, `mandatoryRequirementsMet`, `matchStatus`, `explanation`). |
| `JobAssignment` | `JobAssignment` (`job_assignments`) | **Deferred to `B2.9`** per Approved Decision #4. |

### 4.2 Entity Specifications

1. **`Job` (`jobs`) & `JobRequirement` (`job_requirements`)** (`B2.1`):
   - Tenant-owned (`organization_id` + `ENABLE/FORCE RLS`).
   - `Job.status`: `DRAFT -> PUBLISHED -> CLOSED`. `Job.version` starts at `1` and increments whenever `JobRequirement` rows are added, removed, reordered, or have `text`/`kind`/`weight` modified.
   - Default `PipelineStage` rows (`"Yangi"`, `"Saralash"`, `"Intervyu"`, `"Taklif"`, `"Yakunlangan"`) are created atomically with each new `Job`.
2. **`Scorecard` (`scorecards`) & `ScorecardCriterion` (`scorecard_criteria`)** (`B2.1`):
   - Tenant-owned (`organization_id` + `ENABLE/FORCE RLS`), versioned per job via `@@unique([jobId, version])`.
   - `ScorecardCriterion` carries `name`, `description?`, `weight` (`1..10`), `scaleMin` (`1`), `scaleMax` (`5`), `position` (`1..N`), and optional `jobRequirementId` (composite FK `(job_requirement_id, organization_id) -> job_requirements(id, organization_id)` `ON DELETE RESTRICT`).
   - When a `JobRequirement` is removed during `Job` editing, any draft/existing `ScorecardCriterion` pointing to it is cleanly unlinked (`jobRequirementId = null`) inside the same transaction so the criterion's snapshotted text and weights remain intact.
   - Updating a `Scorecard` mutates in place while `isLocked == false` (`0` referencing `Interview`s and `0` `InterviewReport`s) and automatically creates `version + 1` once locked.
3. **`InterviewQuestion` (`interview_questions`)** (`B2.2`):
   - Tenant-owned (`organization_id` + `ENABLE/FORCE RLS`), child of `Scorecard` (`@@unique([scorecardId, position])`).
   - Fields: `id`, `organizationId`, `scorecardId`, `criterionId?`, `promptText`, `guidanceText?`, `maxAnswerSeconds` (`30..300`), `position`. Strictly deterministic—no live LLM question generation.
4. **`Interview`, `InterviewInvitation`, `Consent` & `CandidateResponse`** (`B2.2`–`B2.3`):
   - `InterviewInvitation` stores only `SHA-256(token)` (`token_hash`), `expiresAt`, `claimedAt?`, `revokedAt?`, protected by SELECT-only `interview_invitation_by_token` when `app.org_id` is unset.
   - `CandidateResponse` enforces `@@unique([interviewId, questionId])`: once `status == UPLOADED` or `SKIPPED`, normal re-submission is refused (`409`); a matching `clientUploadId` + `sha256` returns the existing result idempotently for technical network recovery.

---

## 5. Interview Lifecycle & State Machine

```mermaid
stateDiagram-v2
  [*] --> CREATED : HR creates interview
  CREATED --> INVITED : HR issues copyable #token link
  INVITED --> INVITED : HR re-issues link (prior token revoked)
  INVITED --> CONSENTED : Candidate claims link & grants BOTH consents
  CONSENTED --> IN_PROGRESS : Candidate completes mic check/practice & starts Q1
  IN_PROGRESS --> IN_PROGRESS : Deterministic question delivered / Single final audio uploaded
  IN_PROGRESS --> SUBMITTED : Candidate submits after final question
  SUBMITTED --> TRANSCRIBING : Worker runs TRANSCRIBE job
  TRANSCRIBING --> TRANSCRIBED : v1 ORIGINAL transcript persisted
  TRANSCRIBED --> ASSESSING : Worker runs INTERVIEW_REPORT job
  ASSESSING --> READY_FOR_REVIEW : Verbatim quotes verified & weighted score computed
  TRANSCRIBING --> PROCESSING_FAILED : Worker retries exhausted
  ASSESSING --> PROCESSING_FAILED : Worker retries exhausted
  PROCESSING_FAILED --> TRANSCRIBING : HR triggers retry (missing transcript)
  PROCESSING_FAILED --> ASSESSING : HR triggers retry (transcript exists)
  READY_FOR_REVIEW --> COMPLETED : HR completes review
  CREATED --> CANCELLED : HR cancels
  INVITED --> CANCELLED : HR cancels
  CONSENTED --> CANCELLED : HR cancels OR Candidate withdraws consent (purges data)
  IN_PROGRESS --> CANCELLED : HR cancels OR Candidate withdraws consent (purges audio/data)
  SUBMITTED --> CANCELLED : Candidate withdraws consent (purges audio & derived data)
  READY_FOR_REVIEW --> CANCELLED : Candidate withdraws consent (purges audio & derived report)
  INVITED --> EXPIRED : expiresAt passed
  CONSENTED --> EXPIRED : expiresAt passed
  IN_PROGRESS --> EXPIRED : expiresAt + grace passed
```

- **HR-Controlled Transitions**: `-> CREATED`, `-> INVITED` (issue/re-issue), `PROCESSING_FAILED -> TRANSCRIBING/ASSESSING` (retry), `READY_FOR_REVIEW -> COMPLETED`, `-> CANCELLED` (before completion), plus human `Application.status` decisions (`HIRED`, `REJECTED`, `WITHDRAWN`).
- **Candidate-Controlled Transitions**: `INVITED -> CONSENTED`, `CONSENTED -> IN_PROGRESS`, per-question single immutable upload/skip (`IN_PROGRESS -> IN_PROGRESS`), `IN_PROGRESS -> SUBMITTED`, and `Consent` withdrawal (`-> CANCELLED` + prompt audio/derived-data deletion).
- **System/Worker-Controlled Transitions**: `SUBMITTED -> TRANSCRIBING -> TRANSCRIBED -> ASSESSING -> READY_FOR_REVIEW`, `-> PROCESSING_FAILED`, `-> EXPIRED`, and 30-day audio retention expiration cleanup.

---

## 6. API & UI Plan

### 6.1 `B2.1` Vacancy & Evaluation Criteria Endpoints (Active Phase)

| Method & Path | Policy Decorator | Purpose |
|---|---|---|
| `POST /api/v1/jobs` | `@RequirePermission("jobs.write")` | Create vacancy (`title`, `description`, `status`, ordered `requirements[]`) + default `PipelineStage`s + atomic `job.create` audit log. |
| `GET /api/v1/jobs` | `@RequirePermission("jobs.read")` | List active organization's vacancies (`?status=` optional filter) with requirement count and scorecard summary. |
| `GET /api/v1/jobs/:id` | `@RequirePermission("jobs.read")` | Get vacancy details, ordered `JobRequirement`s, and latest `Scorecard` (`isLocked`, ordered `ScorecardCriterion[]`). |
| `PATCH /api/v1/jobs/:id` | `@RequirePermission("jobs.write")` | Update vacancy fields and/or ordered `JobRequirement`s (bumps `Job.version` when requirements or weights change) + atomic `job.update` audit log. |
| `GET /api/v1/jobs/:id/scorecard` | `@RequirePermission("jobs.read")` | Get latest evaluation scorecard & criteria for the vacancy. |
| `PUT /api/v1/jobs/:id/scorecard` | `@RequirePermission("jobs.write")` | Create or update evaluation `Scorecard` + `ScorecardCriterion[]` (updates draft in place when unlocked; creates `version + 1` when locked by an interview) + atomic `scorecard.upsert` audit log. |

### 6.2 Subsequent Interview, Candidate & Review Endpoints (`B2.2–B2.5`)

- **HR Endpoints**: `PUT/GET /jobs/:id/questions`, `POST /jobs/:id/candidates`, `GET /jobs/:id/applications`, `POST /applications/:id/interviews`, `POST /interviews/:id/invitations`, `POST /interviews/:id/cancel`, `POST /interviews/:id/retry-processing`, `GET /interviews/:id`, `GET /interviews/:id/responses/:responseId/audio-url`, `POST /interviews/:id/complete-review`, `PATCH /applications/:id/decision`.
- **Candidate Endpoints**: `POST /candidate/interviews/claim` (`@Public()`, rate-limited), and `@CandidateInterview()` endpoints `GET /candidate/interviews/current`, `POST .../consents`, `POST .../consents/withdraw`, `POST .../start`, `POST .../questions/:questionId/audio`, `POST .../questions/:questionId/skip`, `POST .../submit`.

### 6.3 UI Routes

- **HR Workspace (`apps/hr-web`)**:
  - `/vacancies` (`B2.1`): Permission-gated navigation item `"Vakansiyalar"` (`permissionScope(role, "jobs.read") === "all"`), status filter (`Barchasi`, `Qoralama`, `E'lon qilingan`, `Yopilgan`), vacancy table, and `"Yangi vakansiya"` creation form with initial requirements.
  - `/vacancies/[id]` (`B2.1`, extended in `B2.5`): Vacancy metadata & status editor (`DRAFT` / `PUBLISHED` / `CLOSED`), ordered `JobRequirement` builder (`MANDATORY` / `OPTIONAL`, weight `1..10`), and Evaluation Criteria (`Scorecard`) editor with `"Talablardan mezon yaratish"` helper and requirement-link selector. (`B2.5` adds deterministic question list & candidate invite section).
  - `/interviews/[id]` (`B2.5`): Audio player, transcript segments, quote-verified criterion scores, `UNKNOWN` coverage display, and human hiring decision controls.
- **Candidate Portal (`apps/candidate-web`)**:
  - `/interview` (`B2.6`): `#token` fragment stripping -> welcome -> separate recording & AI consents -> mic check & local practice recording -> deterministic ordered questions (1 final recording per question + idempotent network-retry upload) -> completion & consent-withdrawal controls.

---

## 7. AI Assessment Design

1. **Provider-Agnostic Interfaces + Offline Deterministic Stubs**:
   - `SpeechToTextProvider` and `InterviewAssessmentProvider` run offline deterministic stubs throughout `B2.1–B2.8`.
2. **Predefined Criteria & Verbatim Evidence Only**:
   - Evaluates strictly against HR's `ScorecardCriterion` and linked `JobRequirement` items.
   - Every `MATCH` or `NO_MATCH` score requires `>= 1` verbatim quote (`segmentId`, `verbatimQuote`, `startMs`, `endMs`) verified server-side as a substring of `TranscriptSegment.text`.
   - Uncovered or ambiguous criteria must return `matchStatus: "UNKNOWN"`, `insufficientEvidence: true`, `score: null`.
   - Server computes `overallScore` (weighted mean over scored criteria only), `coverage`, and `mandatoryRequirementsMet`—never the AI model.
3. **Hard Prohibitions**:
   - Zero unscripted follow-up questions; zero personality, emotion, accent, voice-tone, or demographic inference; zero autonomous candidate rejection.

---

## 8. Security, Privacy, and Reliability

- **PostgreSQL RLS & Composite FKs**: `ENABLE + FORCE ROW LEVEL SECURITY` and composite `(..., organization_id)` foreign keys on all tenant tables, verified by `packages/db/test/rls.int.test.ts`.
- **RBAC Enforcement**: `OWNER`, `HR_MANAGER`, and `RECRUITER` hold `"all"` scope on `jobs.read`/`jobs.write`; `HIRING_MANAGER` holds `"assigned"` scope on `jobs.read` and receives `403` until `B2.9` introduces `job_assignments`.
- **30-Day Centralized Audio Retention & Consent Withdrawal**:
  - Centralized `DEFAULT_AUDIO_RETENTION_DAYS = 30` policy governs `FileObject`/`Recording` expiration (ready for per-organization override).
  - Withdrawing `RECORDING_CONSENT` or `AI_PROCESSING_CONSENT` cancels any active/queued processing and promptly deletes associated S3 audio objects plus derived `Recording`, `Transcript`, `TranscriptSegment`, `InterviewReport`, and `ReportScore` records within legal/operational rules.
- **Copyable Fragment Token Links**: 256-bit base64url token in `#token=...`, stripped immediately in browser via `history.replaceState`, stored as SHA-256 hex, enforced `expiresAt`, never logged in server or audit logs.
- **Immutable Responses + Safe Upload Recovery**: Single final response per question enforced by `@@unique([interviewId, questionId])` and `status == UPLOADED` lock; transient network drops recover via matching `(clientUploadId, sha256)` without permitting re-takes.
- **Prompt-Injection Defense**: Delimiter-isolated untrusted transcript blocks, zero LLM tools, strict Zod output validation, and mandatory server-side quote-substring verification.

---

## 9. Phased Implementation Roadmap

### Phase `B2.1` — Vacancy & Evaluation Criteria *(Current Active Phase)*
- **Objective**: Establish the multi-tenant vacancy (`Job`), weighted job-requirement (`JobRequirement`), and evaluation criteria (`Scorecard` + `ScorecardCriterion`) foundation across database schema, contracts, API, and HR Workspace UI.
- **Modules / Files**:
  - `packages/db/prisma/schema.prisma` & `packages/db/prisma/migrations/20261128173000_b2_1_vacancy_evaluation_criteria/migration.sql`
  - `packages/db/test/rls.int.test.ts`
  - `packages/contracts/src/audit.ts`, `audit.test.ts`, `vacancies.ts`, `vacancies.test.ts`, `index.ts`
  - `apps/api/src/jobs/jobs.module.ts`, `jobs.controller.ts`, `jobs.service.ts`, `apps/api/src/app.module.ts`
  - `apps/api/test/jobs-scorecards.int.test.ts`
  - `apps/hr-web/lib/audit-logs.ts`, `apps/hr-web/lib/api-client.ts`, `apps/hr-web/lib/vacancies.ts`, `apps/hr-web/lib/vacancies.test.tsx`, `apps/hr-web/lib/team.test.tsx`
  - `apps/hr-web/app/vacancies/page.tsx`, `vacancies-workspace.tsx`, `vacancies-content.tsx`
  - `apps/hr-web/app/vacancies/[id]/page.tsx`, `vacancy-detail-workspace.tsx`, `vacancy-detail-content.tsx`
  - `apps/hr-web/e2e/vacancies.spec.ts`
- **Database Migrations**: 1 transactional SQL migration adding optional `Scorecard.description`, optional `ScorecardCriterion.jobRequirementId` with composite FK `(job_requirement_id, organization_id) -> job_requirements(id, organization_id) ON DELETE RESTRICT`, and supporting tenant indexes while preserving `ENABLE + FORCE ROW LEVEL SECURITY`.
- **API Endpoints**: `POST /api/v1/jobs`, `GET /api/v1/jobs`, `GET /api/v1/jobs/:id`, `PATCH /api/v1/jobs/:id`, `GET /api/v1/jobs/:id/scorecard`, `PUT /api/v1/jobs/:id/scorecard`.
- **UI Routes**: `/vacancies` and `/vacancies/[id]` in `apps/hr-web` + `"Vakansiyalar"` navigation item.
- **Tests**: Zod contract unit tests, RLS & composite-FK integration tests, API RBAC/tenant-isolation/versioning/audit integration tests, HR Workspace SSR/helper unit tests, and Playwright E2E coverage.
- **Acceptance Criteria**: Full `pnpm run ci`, `pnpm run test:int`, Playwright E2E, and `git diff --check` pass with zero cross-tenant leaks and `403` enforced on `HIRING_MANAGER`.

### Phase `B2.2` — Deterministic Interview Questions, Sessions, Fragment Invitations & Consents API
- **Objective**: Add `interview_questions`, `interview_invitations` (with `interview_invitation_by_token` RLS), `candidate_responses`, `sessions.scoped_interview_id`, and `Interview` lifecycle columns; implement deterministic question configuration, candidate/application creation, copyable `#token=...` link issuance, candidate session claim, and separate `RECORDING_CONSENT` / `AI_PROCESSING_CONSENT` APIs.
- **Dependencies**: `B2.1`.

### Phase `B2.3` — Private Audio Storage, Centralized 30-Day Retention & Single-Attempt Response API
- **Objective**: Add centralized `DEFAULT_AUDIO_RETENTION_DAYS = 30` config (`packages/contracts/src/retention.ts`), S3 `StorageService`, container magic-byte/size/SHA-256 validation, immutable single-attempt audio upload with idempotent `clientUploadId` recovery, prompt audio/derived-data deletion on consent withdrawal, and HR presigned playback URLs.
- **Dependencies**: `B2.2`.

### Phase `B2.4` — Worker Pipeline: Offline Stub STT, Evidence-Verified Assessment & Retries
- **Objective**: Wire BullMQ `transcription` and `interview-report` processors (`parseTenantJobPayload`) with provider-agnostic `SpeechToTextProvider` and `InterviewAssessmentProvider` backed by deterministic offline stubs, verbatim quote substring verifier, `UNKNOWN` handling, and server-side weighted fit calculation.
- **Dependencies**: `B2.3`.

### Phase `B2.5` — HR Workspace UI: Deterministic Question Builder, Copyable Invites & Fit Report Review
- **Objective**: Extend `/vacancies/[id]` with ordered question configuration and candidate invite link generation, and add `/interviews/[id]` for synchronized audio/transcript playback, evidence quote inspection, and human hiring decisions (`HIRED` / `REJECTED`).
- **Dependencies**: `B2.2`–`B2.4`.

### Phase `B2.6` — Candidate Portal UI: Consents, Mic Check + Practice & Single-Attempt Voice Interview
- **Objective**: Implement `/interview` in `apps/candidate-web` with `#token` fragment stripping, separate recording & AI consents, local microphone check + ungraded practice recording, deterministic ordered question flow, immutable single-submission answers with network retry, and consent withdrawal.
- **Dependencies**: `B2.3`.

### Phase `B2.7` — Cross-Portal Playwright E2E Suite & CI Integration
- **Objective**: End-to-end Chromium tests across `hr-web`, `candidate-web`, `api`, `worker`, PostgreSQL, Redis, and SeaweedFS using fake media streams and deterministic AI stubs.
- **Dependencies**: `B2.4`–`B2.6`.

### Phase `B2.8` — 30-Day Retention Sweeper & Operational Hardening
- **Objective**: Scheduled background purge of expired (`> 30 days`) audio objects, audit verification of retention/consent-withdrawal purges, and rate-limit hardening.
- **Dependencies**: `B2.3`, `B2.4`.

### Phase `B2.9` *(Deferred Post-MVP)* — `HIRING_MANAGER` Job Assignments & Assigned-Scope Authorization
- **Objective**: Add `job_assignments` table, job-assignment management endpoints/UI (`jobs.assign`), and enable `allowsAssignedScope: true` filtering on read/review endpoints for `HIRING_MANAGER`.
- **Dependencies**: `B2.1`–`B2.8`.

---

## 10. Risks, Assumptions & Post-MVP Open Items

### 10.1 Technical Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| **Prisma `P3006` Shadow DB Constraint** (`b1_auth_rls` revokes `_prisma_migrations`) | `prisma migrate dev` fails on shadow DB. | Write explicit `BEGIN ... COMMIT` SQL migrations in `packages/db/prisma/migrations/` and apply via `migrate:deploy`, verified by `rls.int.test.ts`. |
| **Browser `MediaRecorder` Codec Differences** | Chromium records `audio/webm;codecs=opus`; Safari records `audio/mp4`. | Negotiate supported MIME types dynamically and validate container magic bytes for WebM, Ogg, MP4, and WAV on upload. |
| **Spoken Prompt Injection** | Candidate attempts to dictate score overrides in audio. | Strict untrusted-data delimiters, zero LLM tools, mandatory server-verified substring quotes, and human-only `Application.status` control. |

### 10.2 Post-MVP Decisions (Not Blocking `B2.1–B2.8`)

- **Production STT & LLM Benchmarking (Post-`B2.8`)**: Benchmark candidate providers on Uzbek (`uz-Latn` / `uz-Cyrl`) and code-switched audio accuracy, data residency, privacy agreements, and per-interview unit cost before enabling any non-stub provider.
- **Transactional Email Integration (Post-MVP)**: Keep copyable `#token=...` links in MVP; evaluate SMTP/email provider alongside notification templates later.
- **Organization-Level Retention Customization (Post-MVP)**: Expose UI/API setting to override the centralized 30-day default per organization within statutory bounds.
