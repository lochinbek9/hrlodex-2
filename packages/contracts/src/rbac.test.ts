import { describe, expect, it } from "vitest";
import { membershipRoles } from "./auth.js";
import { canAssignRole, hasPermission, permissionScope, permissions, rolePermissions } from "./rbac.js";

describe("RBAC matrix v2 (approved 2026-11-19)", () => {
  it("is pinned: any change to roles or scopes must update this snapshot deliberately", () => {
    const matrix = Object.fromEntries(
      permissions.map((p) => [
        p,
        membershipRoles
          .map((role) => [role, permissionScope(role, p)] as const)
          .filter(([, scope]) => scope !== null)
          .map(([role, scope]) => (scope === "all" ? role : `${role}(assigned)`))
          .join(","),
      ]),
    );
    expect(matrix).toEqual({
      "org.read": "OWNER,HR_MANAGER,RECRUITER,HIRING_MANAGER",
      "org.settings.manage": "OWNER",
      "members.read": "OWNER,HR_MANAGER,RECRUITER",
      "members.invite": "OWNER,HR_MANAGER",
      "members.manage": "OWNER",
      "audit.read": "OWNER",
      "jobs.read": "OWNER,HR_MANAGER,RECRUITER,HIRING_MANAGER(assigned)",
      "jobs.write": "OWNER,HR_MANAGER,RECRUITER",
      "jobs.assign": "OWNER,HR_MANAGER,RECRUITER",
      "candidates.read": "OWNER,HR_MANAGER,RECRUITER,HIRING_MANAGER(assigned)",
      "candidates.write": "OWNER,HR_MANAGER,RECRUITER",
      "applications.read": "OWNER,HR_MANAGER,RECRUITER,HIRING_MANAGER(assigned)",
      "applications.move": "OWNER,HR_MANAGER,RECRUITER",
      "applications.decide": "OWNER,HR_MANAGER,RECRUITER",
      "notes.write": "OWNER,HR_MANAGER,RECRUITER,HIRING_MANAGER(assigned)",
      "interviews.read": "OWNER,HR_MANAGER,RECRUITER,HIRING_MANAGER(assigned)",
      "interviews.schedule": "OWNER,HR_MANAGER,RECRUITER",
      "interviews.conduct": "OWNER,HR_MANAGER,RECRUITER,HIRING_MANAGER(assigned)",
      "scorecards.submit": "OWNER,HR_MANAGER,RECRUITER,HIRING_MANAGER(assigned)",
      "reports.read": "OWNER,HR_MANAGER,RECRUITER,HIRING_MANAGER(assigned)",
    });
  });

  it("HIRING_MANAGER never gets organization settings, members, roles or audit rights", () => {
    for (const p of ["org.settings.manage", "members.read", "members.invite", "members.manage", "audit.read"] as const) {
      expect(hasPermission("HIRING_MANAGER", p)).toBe(false);
    }
  });

  it("HIRING_MANAGER rights other than org.read are all assignment-scoped", () => {
    const scopes = Object.entries(rolePermissions.HIRING_MANAGER).filter(([p]) => p !== "org.read");
    expect(scopes.length).toBeGreaterThan(0);
    expect(scopes.every(([, scope]) => scope === "assigned")).toBe(true);
  });

  it("grants nothing to a missing or unknown role", () => {
    for (const p of permissions) {
      expect(permissionScope(null, p)).toBeNull();
      expect(hasPermission(undefined, p)).toBe(false);
      expect(hasPermission("ADMIN" as never, p)).toBe(false);
    }
  });

  it("every role's grants only name known permissions", () => {
    for (const role of membershipRoles) {
      expect(Object.keys(rolePermissions[role]).every((p) => (permissions as readonly string[]).includes(p))).toBe(true);
    }
  });

  it("nobody can grant a role above their own", () => {
    expect(canAssignRole("OWNER", "OWNER")).toBe(true);
    expect(canAssignRole("HR_MANAGER", "RECRUITER")).toBe(true);
    expect(canAssignRole("HR_MANAGER", "HIRING_MANAGER")).toBe(true);
    expect(canAssignRole("HR_MANAGER", "HR_MANAGER")).toBe(false);
    expect(canAssignRole("HR_MANAGER", "OWNER")).toBe(false);
    expect(canAssignRole("RECRUITER", "HIRING_MANAGER")).toBe(false);
    expect(canAssignRole("HIRING_MANAGER", "HIRING_MANAGER")).toBe(false);
    expect(canAssignRole(null, "HIRING_MANAGER")).toBe(false);
  });
});
