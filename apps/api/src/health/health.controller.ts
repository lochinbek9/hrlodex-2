import { Controller, Get, HttpCode, HttpStatus, Res } from "@nestjs/common";
import type { HealthResponse } from "@hrlodex/contracts";
import { Public } from "../auth/decorators.js";
import { HealthService } from "./health.service.js";

interface StatusSettable {
  status(code: number): unknown;
}

@Public()
@Controller("health")
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** GET /api/v1/health — 200 when all dependencies are up, 503 otherwise. No auth, no tenant data. */
  @Get()
  @HttpCode(HttpStatus.OK)
  async get(@Res({ passthrough: true }) res: StatusSettable): Promise<HealthResponse> {
    const result = await this.health.check();
    if (result.status !== "ok") {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }
}
