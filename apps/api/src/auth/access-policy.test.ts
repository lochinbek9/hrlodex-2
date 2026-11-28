import { permissions } from "@hrlodex/contracts";
import { describe, expect, it } from "vitest";
import type { AuthContext, CandidateAuthContext } from "../common/http.js";
import { decideAccess } from "./access-policy.js";

const owner: AuthContext = { sessionId: "s", userId: "u", organizationId: "o", role: "OWNER" };
const recruiter: AuthContext = { ...owner, role: "RECRUITER" };
const hiringManager: AuthContext = { ...owner, role: "HIRING_MANAGER" };
const noOrg: AuthContext = { ...owner, organizationId: null, role: null };
const candidate: CandidateAuthContext = {
  sessionId: "cs",
  candidateAccountId: "ca",
  organizationId: "o",
  interviewId: "i",
};

describe("decideAccess", () => {
  it("refuses an endpoint without any policy, even for an OWNER (deny by default)", () => {
    expect(decideAccess({}, owner).decision).toBe("deny:no-policy");
    expect(decideAccess({}, undefined).decision).toBe("deny:no-policy");
  });

  it("allows public endpoints without a session", () => {
    expect(decideAccess({ isPublic: true }, undefined).decision).toBe("allow");
  });

  it("user-scoped endpoints need a session but no organization", () => {
    expect(decideAccess({ userScoped: true }, undefined).decision).toBe("deny:unauthenticated");
    expect(decideAccess({ userScoped: true }, noOrg).decision).toBe("allow");
  });

  it("permission endpoints need an active organization and the permission", () => {
    expect(decideAccess({ permission: "members.invite" }, undefined).decision).toBe("deny:unauthenticated");
    expect(decideAccess({ permission: "members.invite" }, noOrg).decision).toBe("deny:no-organization");
    expect(decideAccess({ permission: "members.invite" }, hiringManager).decision).toBe("deny:permission");
    expect(decideAccess({ permission: "members.invite" }, owner)).toEqual({ decision: "allow", scope: "all" });
  });

  it("an assigned-scope role is refused unless the endpoint declares assignment filtering", () => {
    expect(decideAccess({ permission: "applications.read" }, hiringManager).decision).toBe("deny:scope");
    expect(decideAccess({ permission: "applications.read", allowsAssignedScope: true }, hiringManager)).toEqual({
      decision: "allow",
      scope: "assigned",
    });
  });

  it("all-scope roles get scope 'all' on assignment-aware endpoints too", () => {
    expect(decideAccess({ permission: "applications.read", allowsAssignedScope: true }, recruiter)).toEqual({
      decision: "allow",
      scope: "all",
    });
  });

  it("HIRING_MANAGER cannot reach settings, members or audit endpoints in any form", () => {
    for (const permission of ["org.settings.manage", "members.read", "members.invite", "members.manage", "audit.read"] as const) {
      expect(decideAccess({ permission, allowsAssignedScope: true }, hiringManager).decision).toBe("deny:permission");
    }
  });

  it("an OWNER is allowed every permission with scope 'all', a missing role none", () => {
    for (const permission of permissions) {
      expect(decideAccess({ permission }, owner)).toEqual({ decision: "allow", scope: "all" });
      expect(decideAccess({ permission }, { ...owner, role: null }).decision).toBe("deny:no-organization");
    }
  });

  it("enforces strict audience separation on candidateInterview endpoints and rejects conflicting policies", () => {
    expect(decideAccess({ candidateInterview: true }, undefined, undefined).decision).toBe("deny:unauthenticated");
    // An HR OWNER session cannot satisfy a candidateInterview endpoint.
    expect(decideAccess({ candidateInterview: true }, owner, undefined).decision).toBe("deny:unauthenticated");
    // A valid candidate interview session satisfies candidateInterview, never HR endpoints.
    expect(decideAccess({ candidateInterview: true }, undefined, candidate).decision).toBe("allow");
    expect(decideAccess({ userScoped: true }, undefined, candidate).decision).toBe("deny:unauthenticated");
    expect(decideAccess({ permission: "jobs.read" }, undefined, candidate).decision).toBe("deny:unauthenticated");
    // Multiple policies on one route are rejected as misconfigured.
    expect(decideAccess({ isPublic: true, candidateInterview: true }, owner, candidate).decision).toBe("deny:no-policy");
  });
});
