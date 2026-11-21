/**
 * Build-time guard for the tenant job payload rule (packages/contracts/src/jobs.ts).
 * No tenant queue exists yet; this test makes the rule mandatory for the first one:
 * - every BullMQ processor in the worker, except the system queue, calls parseTenantJobPayload;
 * - every API file that injects a queue (a producer) calls parseTenantJobPayload.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith(".ts") && !path.endsWith(".test.ts") ? [path] : [];
  });
}

function offenders(dir: string, isQueueCode: (source: string) => boolean): string[] {
  return sourceFiles(join(repoRoot, dir))
    .filter((file) => {
      const source = readFileSync(file, "utf8");
      return isQueueCode(source) && !source.includes("parseTenantJobPayload(");
    })
    .map((file) => relative(repoRoot, file));
}

describe("tenant job payload guard", () => {
  it("every worker processor except the system queue validates its payload", () => {
    const isTenantProcessor = (source: string) =>
      /@Processor\(/.test(source) && !/@Processor\(\s*SYSTEM_QUEUE\s*\)/.test(source);
    expect(offenders("apps/worker/src", isTenantProcessor)).toEqual([]);
  });

  it("every API queue producer validates the payload before enqueueing", () => {
    const isProducer = (source: string) => /@InjectQueue\(/.test(source) || /from "bullmq"/.test(source);
    expect(offenders("apps/api/src", isProducer)).toEqual([]);
  });

  it("detects a processor that skips validation (self-check of the rule)", () => {
    const fake = `@Processor(CV_QUEUE)\nexport class CvProcessor { process(job) { return job.data.organizationId; } }`;
    const isTenantProcessor = /@Processor\(/.test(fake) && !/@Processor\(\s*SYSTEM_QUEUE\s*\)/.test(fake);
    expect(isTenantProcessor && !fake.includes("parseTenantJobPayload(")).toBe(true);
  });
});
