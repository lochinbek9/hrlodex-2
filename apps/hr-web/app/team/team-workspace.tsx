"use client";

import type {
  CreateInvitationResponse,
  InvitationSummary,
  MeResponse,
  MemberListResponse,
  MemberSummary,
  MembershipRoleName,
} from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardTitle } from "@hrlodex/ui/card";
import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../lib/api-client";
import { ROLE_LABELS, createAuditRequestSequencer } from "../../lib/audit-logs";
import {
  buildCreateInvitationPayload,
  buildUpdateMemberRolePayload,
  resolveTeamPageAccess,
} from "../../lib/team";
import { WorkspaceNav } from "../workspace-nav";
import {
  InviteMemberCard,
  MembersCard,
  PendingInvitationsCard,
  TeamAccessDeniedCard,
  TeamConfirmModal,
  TeamFeedbackBanner,
  type TeamConfirmTarget,
} from "./team-content";

type SessionState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; me: MeResponse };

type ResourceStatus = "initial-loading" | "refreshing" | "ready" | "error";

export function TeamWorkspace() {
  const router = useRouter();
  const membersSeqRef = useRef<ReturnType<typeof createAuditRequestSequencer> | null>(null);
  const invitesSeqRef = useRef<ReturnType<typeof createAuditRequestSequencer> | null>(null);
  if (!membersSeqRef.current) membersSeqRef.current = createAuditRequestSequencer();
  if (!invitesSeqRef.current) invitesSeqRef.current = createAuditRequestSequencer();

  const [session, setSession] = useState<SessionState>({ kind: "loading" });

  const [membersStatus, setMembersStatus] = useState<ResourceStatus>("initial-loading");
  const [members, setMembers] = useState<MemberSummary[]>([]);
  const [membersError, setMembersError] = useState<string | null>(null);
  const membersLoadedOnceRef = useRef(false);

  const [invitationsStatus, setInvitationsStatus] = useState<ResourceStatus>("initial-loading");
  const [invitations, setInvitations] = useState<InvitationSummary[]>([]);
  const [invitationsError, setInvitationsError] = useState<string | null>(null);
  const invitationsLoadedOnceRef = useRef(false);

  const [reloadMembersNonce, setReloadMembersNonce] = useState(0);
  const [reloadInvitationsNonce, setReloadInvitationsNonce] = useState(0);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<MembershipRoleName>("RECRUITER");
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteFormError, setInviteFormError] = useState<string | null>(null);
  const [inviteFieldErrors, setInviteFieldErrors] = useState<Record<string, string>>({});
  const [createdInvite, setCreatedInvite] = useState<{ id: string; email: string; inviteUrl: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const [pendingMemberId, setPendingMemberId] = useState<string | null>(null);
  const [pendingInvitationId, setPendingInvitationId] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<TeamConfirmTarget | null>(null);
  const [confirmPending, setConfirmPending] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);

  const resetOrganizationScopedState = useCallback(() => {
    membersSeqRef.current?.abortAll();
    invitesSeqRef.current?.abortAll();
    membersLoadedOnceRef.current = false;
    invitationsLoadedOnceRef.current = false;
    setMembers([]);
    setMembersError(null);
    setMembersStatus("initial-loading");
    setInvitations([]);
    setInvitationsError(null);
    setInvitationsStatus("initial-loading");
    setInviteEmail("");
    setInviteFormError(null);
    setInviteFieldErrors({});
    setCreatedInvite(null);
    setCopied(false);
    setPendingMemberId(null);
    setPendingInvitationId(null);
    setConfirmTarget(null);
    setConfirmPending(false);
    setFeedback(null);
  }, []);

  const loadSession = useCallback(async () => {
    setSession({ kind: "loading" });
    const result = await apiRequest<MeResponse>("/auth/me");
    if (result.ok) {
      setSession({ kind: "ready", me: result.data });
      return;
    }
    if (result.status === 401) {
      router.replace("/login");
      return;
    }
    setSession({ kind: "error", message: result.error.message });
  }, [router]);

  useEffect(() => {
    void loadSession();
    const membersSeq = membersSeqRef.current;
    const invitesSeq = invitesSeqRef.current;
    return () => {
      membersSeq?.abortAll();
      invitesSeq?.abortAll();
    };
  }, [loadSession]);

  const access = session.kind === "ready" ? resolveTeamPageAccess(session.me) : null;
  const allowedOrgId = access?.kind === "allowed" ? access.organizationId : null;
  const canInviteMembers = access?.kind === "allowed" ? access.capabilities.canInviteMembers : false;
  const assignableRolesKey = access?.kind === "allowed" ? access.capabilities.assignableRoles.join(",") : "";

  useEffect(() => {
    if (access?.kind === "allowed" && access.capabilities.assignableRoles.length > 0) {
      if (!access.capabilities.assignableRoles.includes(inviteRole)) {
        setInviteRole(access.capabilities.assignableRoles[0]!);
      }
    }
  }, [access, assignableRolesKey, inviteRole]);

  useEffect(() => {
    if (!allowedOrgId) {
      membersSeqRef.current?.abortAll();
      return;
    }
    const seq = membersSeqRef.current!;
    const { id, signal } = seq.begin();
    setMembersError(null);
    setMembersStatus(membersLoadedOnceRef.current ? "refreshing" : "initial-loading");

    void apiRequest<MemberListResponse>("/members", { signal }).then((result) => {
      if (!seq.isCurrent(id)) return;
      if (result.ok) {
        membersLoadedOnceRef.current = true;
        setMembers(result.data);
        setMembersStatus("ready");
        return;
      }
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      if (result.status === 403) {
        void loadSession();
        return;
      }
      setMembersError(result.error.message);
      setMembersStatus("error");
    });
  }, [allowedOrgId, reloadMembersNonce, router, loadSession]);

  useEffect(() => {
    if (!allowedOrgId || !canInviteMembers) {
      invitesSeqRef.current?.abortAll();
      return;
    }
    const seq = invitesSeqRef.current!;
    const { id, signal } = seq.begin();
    setInvitationsError(null);
    setInvitationsStatus(invitationsLoadedOnceRef.current ? "refreshing" : "initial-loading");

    void apiRequest<InvitationSummary[]>("/invitations", { signal }).then((result) => {
      if (!seq.isCurrent(id)) return;
      if (result.ok) {
        invitationsLoadedOnceRef.current = true;
        setInvitations(result.data);
        setInvitationsStatus("ready");
        return;
      }
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      if (result.status === 403) {
        void loadSession();
        return;
      }
      setInvitationsError(result.error.message);
      setInvitationsStatus("error");
    });
  }, [allowedOrgId, canInviteMembers, reloadInvitationsNonce, router, loadSession]);

  useEffect(() => {
    if (!confirmTarget || confirmPending) {
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setConfirmTarget(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmTarget, confirmPending]);

  async function switchTo(organizationId: string) {
    if (session.kind === "ready" && session.me.activeOrganization?.organizationId === organizationId) {
      return;
    }
    resetOrganizationScopedState();
    const result = await apiRequest<MeResponse>("/auth/switch-organization", {
      method: "POST",
      body: { organizationId },
    });
    if (result.ok) {
      setSession({ kind: "ready", me: result.data });
    } else if (result.status === 401) {
      router.replace("/login");
    } else {
      setFeedback({ kind: "error", message: result.error.message });
      await loadSession();
    }
  }

  async function logout() {
    resetOrganizationScopedState();
    await apiRequest("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  async function handleRoleChange(member: MemberSummary, nextRole: MembershipRoleName) {
    if (access?.kind !== "allowed" || nextRole === member.role || pendingMemberId !== null) {
      return;
    }
    const check = buildUpdateMemberRolePayload(access.role, nextRole);
    if (!check.ok) {
      setFeedback({ kind: "error", message: check.message });
      return;
    }

    setPendingMemberId(member.id);
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;
    const result = await apiRequest<MemberSummary>(`/members/${member.id}`, {
      method: "PATCH",
      body: check.data,
      context: "member-manage",
    });
    setPendingMemberId(null);

    if (session.kind !== "ready" || session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }

    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setFeedback({ kind: "error", message: result.error.message });
      if (result.status === 404 || result.status === 403) {
        setReloadMembersNonce((n) => n + 1);
      }
      return;
    }

    setMembers((prev) => prev.map((m) => (m.id === result.data.id ? result.data : m)));
    setFeedback({
      kind: "success",
      message: `${result.data.fullName} roli yangilandi (${ROLE_LABELS[result.data.role] ?? result.data.role}).`,
    });

    if (result.data.userId === session.me.user.id) {
      await loadSession();
    }
  }

  async function handleInviteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access?.kind !== "allowed" || inviteSubmitting) {
      return;
    }

    const validated = buildCreateInvitationPayload(access.role, {
      email: inviteEmail,
      role: inviteRole,
    });
    if (!validated.ok) {
      setInviteFormError(validated.message);
      setInviteFieldErrors(validated.fields);
      return;
    }

    setInviteSubmitting(true);
    setInviteFormError(null);
    setInviteFieldErrors({});
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;

    const result = await apiRequest<CreateInvitationResponse>("/invitations", {
      method: "POST",
      body: validated.data,
      context: "invite-create",
    });
    setInviteSubmitting(false);

    if (session.kind !== "ready" || session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }

    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setInviteFormError(result.error.message);
      setInviteFieldErrors(result.error.fields);
      return;
    }

    setInvitations((prev) => [result.data.invitation, ...prev.filter((i) => i.id !== result.data.invitation.id)]);
    setInviteEmail("");
    setCopied(false);
    setCreatedInvite({
      id: result.data.invitation.id,
      email: result.data.invitation.email,
      inviteUrl: result.data.inviteUrl,
    });
    setFeedback({
      kind: "success",
      message: `${result.data.invitation.email} uchun taklif yaratildi.`,
    });
  }

  async function handleConfirmAction() {
    if (!confirmTarget || confirmPending || access?.kind !== "allowed" || session.kind !== "ready") {
      return;
    }
    setConfirmPending(true);
    setFeedback(null);
    const activeOrgAtCall = access.organizationId;

    if (confirmTarget.kind === "remove-member") {
      const { member, isSelf } = confirmTarget;
      setPendingMemberId(member.id);
      const result = await apiRequest<undefined>(`/members/${member.id}`, {
        method: "DELETE",
        context: "member-manage",
      });
      setPendingMemberId(null);
      setConfirmPending(false);
      setConfirmTarget(null);

      if (session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
        return;
      }
      if (!result.ok) {
        if (result.status === 401) {
          router.replace("/login");
          return;
        }
        setFeedback({ kind: "error", message: result.error.message });
        if (result.status === 404 || result.status === 403) {
          setReloadMembersNonce((n) => n + 1);
        }
        return;
      }

      if (isSelf) {
        resetOrganizationScopedState();
        await loadSession();
        return;
      }

      setMembers((prev) => prev.filter((m) => m.id !== member.id));
      setFeedback({
        kind: "success",
        message: `${member.fullName} tashkilotdan chiqarildi.`,
      });
      return;
    }

    const { invitation } = confirmTarget;
    setPendingInvitationId(invitation.id);
    const result = await apiRequest<undefined>(`/invitations/${invitation.id}`, {
      method: "DELETE",
      context: "invite-revoke",
    });
    setPendingInvitationId(null);
    setConfirmPending(false);
    setConfirmTarget(null);

    if (session.me.activeOrganization?.organizationId !== activeOrgAtCall) {
      return;
    }
    if (!result.ok) {
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      setFeedback({ kind: "error", message: result.error.message });
      if (result.status === 404 || result.status === 409) {
        setReloadInvitationsNonce((n) => n + 1);
      }
      return;
    }

    setInvitations((prev) => prev.filter((i) => i.id !== invitation.id));
    if (createdInvite?.id === invitation.id) {
      setCreatedInvite(null);
    }
    setFeedback({
      kind: "success",
      message: `${invitation.email} uchun taklif bekor qilindi.`,
    });
  }

  async function handleCopyInviteUrl() {
    if (!createdInvite?.inviteUrl || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(createdInvite.inviteUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (session.kind === "loading") {
    return <p className="text-sm text-muted-foreground">Yuklanmoqda...</p>;
  }

  if (session.kind === "error") {
    return (
      <Card>
        <CardTitle>Xatolik</CardTitle>
        <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {session.message}
        </p>
        <div className="mt-4">
          <Button variant="outline" size="sm" onClick={() => void loadSession()}>
            Qayta urinish
          </Button>
        </div>
      </Card>
    );
  }

  const { me } = session;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-medium">{me.user.fullName}</p>
          <p className="text-sm text-muted-foreground">
            {me.user.email}
            {me.activeOrganization
              ? ` · ${me.activeOrganization.organizationName} (${ROLE_LABELS[me.activeOrganization.role] ?? me.activeOrganization.role})`
              : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {me.memberships.length > 1 ? (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <span className="sr-only">Tashkilotni almashtirish</span>
              <select
                aria-label="Tashkilotni almashtirish"
                className="h-9 rounded-md border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={me.activeOrganization?.organizationId ?? ""}
                onChange={(e) => {
                  if (e.target.value) void switchTo(e.target.value);
                }}
              >
                {me.memberships.map((m) => (
                  <option key={m.organizationId} value={m.organizationId}>
                    {m.organizationName} ({ROLE_LABELS[m.role] ?? m.role})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <Button variant="outline" onClick={logout}>
            Chiqish
          </Button>
        </div>
      </div>

      <WorkspaceNav activePath="/team" role={me.activeOrganization?.role ?? null} />

      {access?.kind === "no-organization" ? <TeamAccessDeniedCard reason="no-organization" /> : null}
      {access?.kind === "forbidden" ? <TeamAccessDeniedCard reason="forbidden" role={access.role} /> : null}

      {access?.kind === "allowed" ? (
        <>
          <TeamFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

          <MembersCard
            status={membersStatus}
            members={members}
            currentUserId={me.user.id}
            actorRole={access.role}
            capabilities={access.capabilities}
            pendingMemberId={pendingMemberId}
            errorMessage={membersError}
            onRefresh={() => setReloadMembersNonce((n) => n + 1)}
            onChangeRole={(member, nextRole) => void handleRoleChange(member, nextRole)}
            onRequestRemove={(member) =>
              setConfirmTarget({
                kind: "remove-member",
                member,
                isSelf: member.userId === me.user.id,
              })
            }
          />

          {access.capabilities.canInviteMembers ? (
            <>
              <InviteMemberCard
                assignableRoles={access.capabilities.assignableRoles}
                email={inviteEmail}
                role={inviteRole}
                submitting={inviteSubmitting}
                formError={inviteFormError}
                fieldErrors={inviteFieldErrors}
                createdInvite={createdInvite}
                copied={copied}
                onEmailChange={setInviteEmail}
                onRoleChange={setInviteRole}
                onSubmit={(event) => void handleInviteSubmit(event)}
                onCopyInviteUrl={() => void handleCopyInviteUrl()}
                onDismissInviteUrl={() => setCreatedInvite(null)}
              />

              <PendingInvitationsCard
                status={invitationsStatus}
                invitations={invitations}
                actorRole={access.role}
                pendingInvitationId={pendingInvitationId}
                errorMessage={invitationsError}
                onRefresh={() => setReloadInvitationsNonce((n) => n + 1)}
                onRequestRevoke={(invitation) =>
                  setConfirmTarget({
                    kind: "revoke-invitation",
                    invitation,
                  })
                }
              />
            </>
          ) : null}

          <TeamConfirmModal
            target={confirmTarget}
            pending={confirmPending}
            onConfirm={() => void handleConfirmAction()}
            onCancel={() => setConfirmTarget(null)}
          />
        </>
      ) : null}
    </div>
  );
}
