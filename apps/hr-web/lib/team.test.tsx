import type {
  CreateInvitationResponse,
  InvitationSummary,
  MeResponse,
  MemberSummary,
} from "@hrlodex/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  InviteMemberCard,
  MembersCard,
  PendingInvitationsCard,
  TeamAccessDeniedCard,
  TeamConfirmModal,
  TeamFeedbackBanner,
} from "../app/team/team-content";
import { WorkspaceNav } from "../app/workspace-nav";
import { apiRequest } from "./api-client";
import { createAuditRequestSequencer, getWorkspaceNavItems } from "./audit-logs";
import {
  buildCreateInvitationPayload,
  buildUpdateMemberRolePayload,
  canManageTargetMember,
  canRevokeTargetInvitation,
  getAssignableRoles,
  getTeamCapabilities,
  resolveTeamPageAccess,
} from "./team";

const noop = () => undefined;

const ownerMember: MemberSummary = {
  id: "01890000-0000-7000-8000-000000000001",
  userId: "01890000-0000-7000-8000-000000000011",
  email: "owner@example.test",
  fullName: "Aziza Karimova",
  role: "OWNER",
  createdAt: "2026-11-28T06:00:00.000Z",
};

const recruiterMember: MemberSummary = {
  id: "01890000-0000-7000-8000-000000000002",
  userId: "01890000-0000-7000-8000-000000000012",
  email: "recruiter@example.test",
  fullName: "Bobur Aliyev",
  role: "RECRUITER",
  createdAt: "2026-11-28T07:00:00.000Z",
};

const pendingOwnerInvite: InvitationSummary = {
  id: "01890000-0000-7000-8000-000000000031",
  email: "coowner@example.test",
  role: "OWNER",
  expiresAt: "2026-12-05T06:00:00.000Z",
  createdAt: "2026-11-28T06:00:00.000Z",
};

const pendingRecruiterInvite: InvitationSummary = {
  id: "01890000-0000-7000-8000-000000000032",
  email: "newrec@example.test",
  role: "RECRUITER",
  expiresAt: "2026-12-05T07:00:00.000Z",
  createdAt: "2026-11-28T07:00:00.000Z",
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("1. team navigation visibility by permission", () => {
  it("shows Jamoa (/team) for roles holding members.read and hides it for HIRING_MANAGER and null", () => {
    expect(getWorkspaceNavItems("OWNER").map((i) => i.href)).toEqual(["/", "/vacancies", "/team", "/audit-logs"]);
    expect(getWorkspaceNavItems("HR_MANAGER").map((i) => i.href)).toEqual(["/", "/vacancies", "/team"]);
    expect(getWorkspaceNavItems("RECRUITER").map((i) => i.href)).toEqual(["/", "/vacancies", "/team"]);
    expect(getWorkspaceNavItems("HIRING_MANAGER").map((i) => i.href)).toEqual(["/"]);
    expect(getWorkspaceNavItems(null).map((i) => i.href)).toEqual(["/"]);

    for (const allowedRole of ["OWNER", "HR_MANAGER", "RECRUITER"] as const) {
      const html = renderToStaticMarkup(<WorkspaceNav activePath="/team" role={allowedRole} />);
      expect(html).toContain('href="/team"');
      expect(html).toContain("Jamoa");
    }

    for (const deniedRole of ["HIRING_MANAGER", null] as const) {
      const html = renderToStaticMarkup(<WorkspaceNav activePath="/" role={deniedRole} />);
      expect(html).not.toContain('href="/team"');
      expect(html).not.toContain("Jamoa");
    }
  });
});

describe("2. route access control and permission-aware capabilities", () => {
  const user = { id: ownerMember.userId, email: ownerMember.email, fullName: ownerMember.fullName };
  const orgId = "01890000-0000-7000-8000-000000000099";

  it("allows roles with members.read, scopes capabilities per RBAC, and blocks HIRING_MANAGER or missing org", () => {
    const ownerAccess = resolveTeamPageAccess({
      user,
      activeOrganization: { organizationId: orgId, organizationName: "Org A", role: "OWNER" },
      memberships: [{ organizationId: orgId, organizationName: "Org A", role: "OWNER" }],
    });
    expect(ownerAccess).toMatchObject({
      kind: "allowed",
      capabilities: {
        canReadMembers: true,
        canManageMembers: true,
        canInviteMembers: true,
        assignableRoles: ["OWNER", "HR_MANAGER", "RECRUITER", "HIRING_MANAGER"],
      },
    });

    const hrmAccess = resolveTeamPageAccess({
      user,
      activeOrganization: { organizationId: orgId, organizationName: "Org A", role: "HR_MANAGER" },
      memberships: [{ organizationId: orgId, organizationName: "Org A", role: "HR_MANAGER" }],
    });
    expect(hrmAccess).toMatchObject({
      kind: "allowed",
      capabilities: {
        canReadMembers: true,
        canManageMembers: false,
        canInviteMembers: true,
        assignableRoles: ["RECRUITER", "HIRING_MANAGER"],
      },
    });

    const recAccess = resolveTeamPageAccess({
      user,
      activeOrganization: { organizationId: orgId, organizationName: "Org A", role: "RECRUITER" },
      memberships: [{ organizationId: orgId, organizationName: "Org A", role: "RECRUITER" }],
    });
    expect(recAccess).toMatchObject({
      kind: "allowed",
      capabilities: {
        canReadMembers: true,
        canManageMembers: false,
        canInviteMembers: false,
        assignableRoles: [],
      },
    });

    const hmAccess = resolveTeamPageAccess({
      user,
      activeOrganization: { organizationId: orgId, organizationName: "Org A", role: "HIRING_MANAGER" },
      memberships: [{ organizationId: orgId, organizationName: "Org A", role: "HIRING_MANAGER" }],
    });
    expect(hmAccess).toEqual({ kind: "forbidden", role: "HIRING_MANAGER" });

    const noOrgAccess: MeResponse = { user, activeOrganization: null, memberships: [] };
    expect(resolveTeamPageAccess(noOrgAccess)).toEqual({ kind: "no-organization" });

    const deniedHtml = renderToStaticMarkup(<TeamAccessDeniedCard reason="forbidden" role="HIRING_MANAGER" />);
    expect(deniedHtml).toContain("Ruxsat yo&#x27;q");
    expect(deniedHtml).toContain("Bo&#x27;lim rahbari");
  });
});

describe("3 and 10. member list rendering, sole-owner protection, and permission-restricted actions", () => {
  it("renders role selector and remove button for manageable members, protects sole OWNER, and renders read-only for non-managers", () => {
    // Sole OWNER cannot demote/remove themselves when ownerCount === 1, but CAN manage RECRUITER.
    expect(canManageTargetMember("OWNER", ownerMember, 1)).toBe(false);
    expect(canManageTargetMember("OWNER", ownerMember, 2)).toBe(true);
    expect(canManageTargetMember("OWNER", recruiterMember, 1)).toBe(true);
    expect(canManageTargetMember("HR_MANAGER", recruiterMember, 1)).toBe(false);

    const ownerViewHtml = renderToStaticMarkup(
      <MembersCard
        status="ready"
        members={[ownerMember, recruiterMember]}
        currentUserId={ownerMember.userId}
        actorRole="OWNER"
        capabilities={getTeamCapabilities("OWNER")}
        pendingMemberId={null}
        errorMessage={null}
        onRefresh={noop}
        onChangeRole={noop}
        onRequestRemove={noop}
      />,
    );
    expect(ownerViewHtml).toContain("Aziza Karimova");
    expect(ownerViewHtml).toContain("Siz");
    expect(ownerViewHtml).toContain("Yagona egasi");
    expect(ownerViewHtml).toContain("Himoyalangan");
    expect(ownerViewHtml).toContain("Bobur Aliyev");
    expect(ownerViewHtml).toContain('aria-label="Bobur Aliyev roli"');
    expect(ownerViewHtml).toContain("Chiqarish");

    // RECRUITER view: sees member list, no role <select>, no Amallar / Chiqarish buttons.
    const recruiterViewHtml = renderToStaticMarkup(
      <MembersCard
        status="ready"
        members={[ownerMember, recruiterMember]}
        currentUserId={recruiterMember.userId}
        actorRole="RECRUITER"
        capabilities={getTeamCapabilities("RECRUITER")}
        pendingMemberId={null}
        errorMessage={null}
        onRefresh={noop}
        onChangeRole={noop}
        onRequestRemove={noop}
      />,
    );
    expect(recruiterViewHtml).toContain("Aziza Karimova");
    expect(recruiterViewHtml).toContain("owner@example.test");
    expect(recruiterViewHtml).not.toContain("<select");
    expect(recruiterViewHtml).not.toContain("Chiqarish");
  });
});

describe("4 and 5. role change serialization, member removal confirmation, and mocked API calls", () => {
  it("serializes PATCH /members/:id without organizationId and sends DELETE /members/:id after confirmation", async () => {
    const validRolePayload = buildUpdateMemberRolePayload("OWNER", "HR_MANAGER");
    expect(validRolePayload).toEqual({ ok: true, data: { role: "HR_MANAGER" } });
    expect(validRolePayload.ok && "organizationId" in validRolePayload.data).toBe(false);

    expect(buildUpdateMemberRolePayload("HR_MANAGER", "RECRUITER").ok).toBe(false);
    expect(buildUpdateMemberRolePayload("OWNER", "INVALID_ROLE").ok).toBe(false);

    // Confirmation dialog renders member identity and disables buttons when pending.
    const confirmHtml = renderToStaticMarkup(
      <TeamConfirmModal
        target={{ kind: "remove-member", member: recruiterMember, isSelf: false }}
        pending={false}
        onConfirm={noop}
        onCancel={noop}
      />,
    );
    expect(confirmHtml).toContain('role="dialog"');
    expect(confirmHtml).toContain("Bobur Aliyev (recruiter@example.test)");
    expect(confirmHtml).toContain("Ha, chiqarish");

    const calls: { url: string; method: string; body: string | undefined }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ url, method, body });
      if (method === "PATCH") {
        return new Response(JSON.stringify({ ...recruiterMember, role: "HR_MANAGER" }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    });

    const patchRes = await apiRequest<MemberSummary>(`/members/${recruiterMember.id}`, {
      method: "PATCH",
      body: validRolePayload.ok ? validRolePayload.data : undefined,
      context: "member-manage",
    });
    expect(patchRes.ok).toBe(true);
    if (patchRes.ok) expect(patchRes.data.role).toBe("HR_MANAGER");

    const delRes = await apiRequest<undefined>(`/members/${recruiterMember.id}`, {
      method: "DELETE",
      context: "member-manage",
    });
    expect(delRes).toEqual({ ok: true, status: 204, data: undefined });

    expect(calls).toEqual([
      {
        url: `http://localhost:4000/api/v1/members/${recruiterMember.id}`,
        method: "PATCH",
        body: JSON.stringify({ role: "HR_MANAGER" }),
      },
      {
        url: `http://localhost:4000/api/v1/members/${recruiterMember.id}`,
        method: "DELETE",
        body: undefined,
      },
    ]);
  });
});

describe("6, 7, 8, and 9. invitation validation, creation serialization, pending list, and revocation", () => {
  it("validates email and assignable role, normalizes email, and serializes POST /invitations without organizationId", async () => {
    expect(getAssignableRoles("OWNER")).toEqual(["OWNER", "HR_MANAGER", "RECRUITER", "HIRING_MANAGER"]);
    expect(getAssignableRoles("HR_MANAGER")).toEqual(["RECRUITER", "HIRING_MANAGER"]);
    expect(getAssignableRoles("RECRUITER")).toEqual([]);

    const invalidEmail = buildCreateInvitationPayload("OWNER", { email: "not-an-email", role: "RECRUITER" });
    expect(invalidEmail.ok).toBe(false);
    if (!invalidEmail.ok) {
      expect(invalidEmail.fields.email).toBe("Email manzil noto'g'ri.");
    }

    // HR_MANAGER cannot create an OWNER invitation.
    const unauthorizedRole = buildCreateInvitationPayload("HR_MANAGER", {
      email: "boss@example.test",
      role: "OWNER",
    });
    expect(unauthorizedRole.ok).toBe(false);

    const validInvite = buildCreateInvitationPayload("HR_MANAGER", {
      email: "  New.Person@Example.TEST  ",
      role: "HIRING_MANAGER",
    });
    expect(validInvite).toEqual({
      ok: true,
      data: { email: "new.person@example.test", role: "HIRING_MANAGER" },
    });

    const formHtml = renderToStaticMarkup(
      <InviteMemberCard
        assignableRoles={getAssignableRoles("HR_MANAGER")}
        email=""
        role="RECRUITER"
        submitting={false}
        formError={null}
        fieldErrors={{}}
        createdInvite={{
          email: "new.person@example.test",
          inviteUrl: "http://localhost:3001/invite#token=abc",
        }}
        copied={false}
        onEmailChange={noop}
        onRoleChange={noop}
        onSubmit={noop}
        onCopyInviteUrl={noop}
        onDismissInviteUrl={noop}
      />,
    );
    expect(formHtml).toContain("Rekruter");
    expect(formHtml).toContain("Bo&#x27;lim rahbari");
    expect(formHtml).not.toContain(">Egasi<");
    expect(formHtml).not.toContain(">HR menejer<");
    expect(formHtml).toContain("http://localhost:3001/invite#token=abc");
  });

  it("renders pending invitations with role-hierarchy revoke controls, confirmation dialog, and DELETE /invitations/:id call", async () => {
    expect(canRevokeTargetInvitation("OWNER", pendingOwnerInvite)).toBe(true);
    expect(canRevokeTargetInvitation("HR_MANAGER", pendingOwnerInvite)).toBe(false);
    expect(canRevokeTargetInvitation("HR_MANAGER", pendingRecruiterInvite)).toBe(true);

    // HR_MANAGER sees both pending rows, with Bekor qilish enabled only on RECRUITER invite (not OWNER invite).
    const hrmInvitesHtml = renderToStaticMarkup(
      <PendingInvitationsCard
        status="ready"
        invitations={[pendingOwnerInvite, pendingRecruiterInvite]}
        actorRole="HR_MANAGER"
        pendingInvitationId={null}
        errorMessage={null}
        onRefresh={noop}
        onRequestRevoke={noop}
      />,
    );
    expect(hrmInvitesHtml).toContain("coowner@example.test");
    expect(hrmInvitesHtml).toContain("newrec@example.test");
    expect(hrmInvitesHtml).toContain("Kutilmoqda");
    expect(hrmInvitesHtml.match(/Bekor qilish/g)).toHaveLength(1);

    const revokeDialogHtml = renderToStaticMarkup(
      <TeamConfirmModal
        target={{ kind: "revoke-invitation", invitation: pendingRecruiterInvite }}
        pending={false}
        onConfirm={noop}
        onCancel={noop}
      />,
    );
    expect(revokeDialogHtml).toContain("newrec@example.test");
    expect(revokeDialogHtml).toContain("Ha, bekor qilish");

    const calls: { url: string; method: string; body: string | undefined }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ url, method, body });
      if (method === "POST") {
        const payload: CreateInvitationResponse = {
          invitation: pendingRecruiterInvite,
          inviteUrl: "http://localhost:3001/invite#token=xyz",
        };
        return new Response(JSON.stringify(payload), { status: 201 });
      }
      return new Response(null, { status: 204 });
    });

    const createRes = await apiRequest<CreateInvitationResponse>("/invitations", {
      method: "POST",
      body: { email: pendingRecruiterInvite.email, role: pendingRecruiterInvite.role },
      context: "invite-create",
    });
    expect(createRes.ok).toBe(true);

    const revokeRes = await apiRequest<undefined>(`/invitations/${pendingRecruiterInvite.id}`, {
      method: "DELETE",
      context: "invite-revoke",
    });
    expect(revokeRes).toEqual({ ok: true, status: 204, data: undefined });

    expect(calls).toEqual([
      {
        url: "http://localhost:4000/api/v1/invitations",
        method: "POST",
        body: JSON.stringify({ email: "newrec@example.test", role: "RECRUITER" }),
      },
      {
        url: `http://localhost:4000/api/v1/invitations/${pendingRecruiterInvite.id}`,
        method: "DELETE",
        body: undefined,
      },
    ]);
  });
});

describe("11 and 12. loading, empty, success, error states, and organization-switch stale-request cancellation", () => {
  it("renders initial loading, empty team, empty invitations, success banner, and retryable error states", () => {
    const loadingMembers = renderToStaticMarkup(
      <MembersCard
        status="initial-loading"
        members={[]}
        currentUserId={ownerMember.userId}
        actorRole="OWNER"
        capabilities={getTeamCapabilities("OWNER")}
        pendingMemberId={null}
        errorMessage={null}
        onRefresh={noop}
        onChangeRole={noop}
        onRequestRemove={noop}
      />,
    );
    expect(loadingMembers).toContain("Jamoa a&#x27;zolari yuklanmoqda...");

    const emptyMembers = renderToStaticMarkup(
      <MembersCard
        status="ready"
        members={[]}
        currentUserId={ownerMember.userId}
        actorRole="OWNER"
        capabilities={getTeamCapabilities("OWNER")}
        pendingMemberId={null}
        errorMessage={null}
        onRefresh={noop}
        onChangeRole={noop}
        onRequestRemove={noop}
      />,
    );
    expect(emptyMembers).toContain("Hozircha tashkilotda a&#x27;zolar topilmadi.");

    const emptyInvites = renderToStaticMarkup(
      <PendingInvitationsCard
        status="ready"
        invitations={[]}
        actorRole="OWNER"
        pendingInvitationId={null}
        errorMessage={null}
        onRefresh={noop}
        onRequestRevoke={noop}
      />,
    );
    expect(emptyInvites).toContain("Hozircha kutilayotgan takliflar yo&#x27;q.");

    const errorInvites = renderToStaticMarkup(
      <PendingInvitationsCard
        status="error"
        invitations={[]}
        actorRole="OWNER"
        pendingInvitationId={null}
        errorMessage="Serverga ulanib bo'lmadi."
        onRefresh={noop}
        onRequestRevoke={noop}
      />,
    );
    expect(errorInvites).toContain('role="alert"');
    expect(errorInvites).toContain("Qayta urinish");

    const successBanner = renderToStaticMarkup(
      <TeamFeedbackBanner feedback={{ kind: "success", message: "Taklif bekor qilindi." }} onDismiss={noop} />,
    );
    expect(successBanner).toContain('role="status"');
    expect(successBanner).toContain("Taklif bekor qilindi.");
  });

  it("aborts in-flight previous-organization requests so stale responses cannot overwrite the new organization", async () => {
    const membersSeq = createAuditRequestSequencer();
    const invitesSeq = createAuditRequestSequencer();

    const orgARequest = membersSeq.begin();
    const orgAInvitesRequest = invitesSeq.begin();
    expect(orgARequest.signal.aborted).toBe(false);
    expect(orgAInvitesRequest.signal.aborted).toBe(false);

    // Simulate switching from Org A to Org B: abortAll runs first, then Org B begins new requests.
    membersSeq.abortAll();
    invitesSeq.abortAll();
    expect(orgARequest.signal.aborted).toBe(true);
    expect(orgAInvitesRequest.signal.aborted).toBe(true);
    expect(membersSeq.isCurrent(orgARequest.id)).toBe(false);
    expect(invitesSeq.isCurrent(orgAInvitesRequest.id)).toBe(false);

    const orgBRequest = membersSeq.begin();
    expect(membersSeq.isCurrent(orgBRequest.id)).toBe(true);
    expect(membersSeq.isCurrent(orgARequest.id)).toBe(false);
  });
});
