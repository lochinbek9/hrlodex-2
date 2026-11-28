import { Controller, Get, Query } from "@nestjs/common";
import {
  type AuditLogListResponse,
  type ListAuditLogsQuery,
  listAuditLogsQuerySchema,
} from "@hrlodex/contracts";
import { CurrentAuth, RequirePermission, requireOrganization } from "../auth/decorators.js";
import type { AuthContext } from "../common/http.js";
import { ZodValidationPipe } from "../common/zod-validation.pipe.js";
import { AuditService } from "./audit.service.js";

/** Read-only audit log viewer scoped strictly to the session's active organization. */
@Controller("audit-logs")
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @RequirePermission("audit.read")
  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(listAuditLogsQuerySchema)) query: ListAuditLogsQuery,
  ): Promise<AuditLogListResponse> {
    return this.audit.list(requireOrganization(auth), query);
  }
}
