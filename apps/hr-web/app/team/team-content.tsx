import type {
  InvitationSummary,
  MemberSummary,
  MembershipRoleName,
} from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { Input, Label } from "@hrlodex/ui/input";
import Link from "next/link";
import type { FormEvent } from "react";
import { ROLE_LABELS } from "../../lib/audit-logs";
import {
  canManageTargetMember,
  canRevokeTargetInvitation,
  countOrganizationOwners,
  isSoleOwnerMember,
  type TeamCapabilities,
} from "../../lib/team";

const SELECT_CLASS =
  "flex h-9 rounded-md border border-border bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export function formatShortDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function TeamAccessDeniedCard({
  reason,
  role,
}: {
  reason: "no-organization" | "forbidden";
  role?: MembershipRoleName;
}) {
  return (
    <Card>
      <CardTitle>{reason === "no-organization" ? "Faol tashkilot tanlanmagan" : "Ruxsat yo'q"}</CardTitle>
      <CardDescription>
        {reason === "no-organization"
          ? "Jamoa va takliflarni ko'rish uchun avval faol tashkilotga ega bo'lishingiz kerak."
          : `Jamoa sahifasini ko'rish uchun ruxsatingiz yo'q. Sizning joriy rolingiz: ${role ? (ROLE_LABELS[role] ?? role) : "noma'lum"}.`}
      </CardDescription>
      <div className="mt-4">
        <Link
          href="/"
          className="inline-flex h-9 items-center justify-center rounded-md border border-border bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Asosiy sahifaga qaytish
        </Link>
      </div>
    </Card>
  );
}

export function TeamFeedbackBanner({
  feedback,
  onDismiss,
}: {
  feedback: { kind: "success" | "error"; message: string } | null;
  onDismiss: () => void;
}) {
  if (!feedback) {
    return null;
  }

  const isSuccess = feedback.kind === "success";
  return (
    <div
      role={isSuccess ? "status" : "alert"}
      className={
        isSuccess
          ? "flex items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
          : "flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
      }
    >
      <span>{feedback.message}</span>
      <Button variant="ghost" size="sm" onClick={onDismiss}>
        Yopish
      </Button>
    </div>
  );
}

export interface MembersCardProps {
  status: "initial-loading" | "refreshing" | "ready" | "error";
  members: MemberSummary[];
  currentUserId: string;
  actorRole: MembershipRoleName;
  capabilities: TeamCapabilities;
  pendingMemberId: string | null;
  errorMessage: string | null;
  onRefresh: () => void;
  onChangeRole: (member: MemberSummary, nextRole: MembershipRoleName) => void;
  onRequestRemove: (member: MemberSummary) => void;
}

export function MembersCard({
  status,
  members,
  currentUserId,
  actorRole,
  capabilities,
  pendingMemberId,
  errorMessage,
  onRefresh,
  onChangeRole,
  onRequestRemove,
}: MembersCardProps) {
  const ownerCount = countOrganizationOwners(members);
  const isBusy = status === "initial-loading" || status === "refreshing";

  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
        <div>
          <CardTitle>Tashkilot a&apos;zolari</CardTitle>
          <CardDescription>Faol tashkilotdagi barcha HR a&apos;zolari va ularning rollari.</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {status === "refreshing" ? (
            <span aria-live="polite" className="text-xs font-medium text-muted-foreground">
              Yangilanmoqda...
            </span>
          ) : null}
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={isBusy}>
            Yangilash
          </Button>
        </div>
      </div>

      {status === "initial-loading" ? (
        <div className="px-6 py-12 text-center text-sm text-muted-foreground">Jamoa a&apos;zolari yuklanmoqda...</div>
      ) : null}

      {status === "error" ? (
        <div className="flex flex-col items-start gap-3 px-6 py-8">
          <p role="alert" className="w-full rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {errorMessage ?? "Jamoa a'zolarini yuklab bo'lmadi."}
          </p>
          <Button variant="outline" size="sm" onClick={onRefresh}>
            Qayta urinish
          </Button>
        </div>
      ) : null}

      {(status === "ready" || status === "refreshing") && members.length === 0 ? (
        <div className="px-6 py-12 text-center text-sm text-muted-foreground">
          Hozircha tashkilotda a&apos;zolar topilmadi.
        </div>
      ) : null}

      {(status === "ready" || status === "refreshing") && members.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-muted-foreground">
                <th scope="col" className="px-6 py-3 font-medium">
                  A&apos;zo
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Email
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Rol
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Qo&apos;shilgan vaqti
                </th>
                {capabilities.canManageMembers ? (
                  <th scope="col" className="px-6 py-3 text-right font-medium">
                    Amallar
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {members.map((member) => {
                const isSelf = member.userId === currentUserId;
                const soleOwner = isSoleOwnerMember(member, ownerCount);
                const canManageRow = canManageTargetMember(actorRole, member, ownerCount);
                const rowPending = pendingMemberId === member.id;

                return (
                  <tr key={member.id} className="transition-colors hover:bg-muted/30">
                    <td className="px-6 py-3.5">
                      <div className="flex items-center gap-2 font-medium">
                        <span>{member.fullName}</span>
                        {isSelf ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                            Siz
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-muted-foreground">{member.email}</td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      {capabilities.canManageMembers && canManageRow ? (
                        <select
                          aria-label={`${member.fullName} roli`}
                          className={SELECT_CLASS}
                          value={member.role}
                          disabled={rowPending}
                          onChange={(e) => onChangeRole(member, e.target.value as MembershipRoleName)}
                        >
                          {capabilities.assignableRoles.map((roleOpt) => (
                            <option key={roleOpt} value={roleOpt}>
                              {ROLE_LABELS[roleOpt] ?? roleOpt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div>
                          <span className="inline-flex items-center rounded-md border border-border bg-muted/50 px-2.5 py-0.5 text-xs font-medium">
                            {ROLE_LABELS[member.role] ?? member.role}
                          </span>
                          {capabilities.canManageMembers && soleOwner ? (
                            <div className="mt-1 text-xs text-muted-foreground">Yagona egasi</div>
                          ) : null}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 tabular-nums text-muted-foreground">
                      <time dateTime={member.createdAt}>{formatShortDateTime(member.createdAt)}</time>
                    </td>
                    {capabilities.canManageMembers ? (
                      <td className="whitespace-nowrap px-6 py-3.5 text-right">
                        {canManageRow ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={rowPending}
                            onClick={() => onRequestRemove(member)}
                          >
                            {rowPending ? "Kuting..." : "Chiqarish"}
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {soleOwner ? "Himoyalangan" : "—"}
                          </span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}

export interface InviteMemberCardProps {
  assignableRoles: MembershipRoleName[];
  email: string;
  role: MembershipRoleName;
  submitting: boolean;
  formError: string | null;
  fieldErrors: Record<string, string>;
  createdInvite: { email: string; inviteUrl: string } | null;
  copied: boolean;
  onEmailChange: (value: string) => void;
  onRoleChange: (value: MembershipRoleName) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCopyInviteUrl: () => void;
  onDismissInviteUrl: () => void;
}

export function InviteMemberCard({
  assignableRoles,
  email,
  role,
  submitting,
  formError,
  fieldErrors,
  createdInvite,
  copied,
  onEmailChange,
  onRoleChange,
  onSubmit,
  onCopyInviteUrl,
  onDismissInviteUrl,
}: InviteMemberCardProps) {
  if (assignableRoles.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardTitle>Yangi a&apos;zoni taklif qilish</CardTitle>
      <CardDescription>
        Taklif havolasi bir martalik bo&apos;lib, 7 kun davomida amal qiladi.
      </CardDescription>

      <form className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-12" onSubmit={onSubmit} noValidate>
        <div className="flex flex-col gap-2 sm:col-span-6">
          <Label htmlFor="team-invite-email">Email</Label>
          <Input
            id="team-invite-email"
            name="email"
            type="email"
            placeholder="hamkasb@kompaniya.uz"
            value={email}
            maxLength={254}
            disabled={submitting}
            aria-invalid={fieldErrors.email ? true : undefined}
            aria-describedby={fieldErrors.email ? "team-invite-email-error" : undefined}
            onChange={(e) => onEmailChange(e.target.value)}
          />
          {fieldErrors.email ? (
            <p id="team-invite-email-error" className="text-sm text-red-600">
              {fieldErrors.email}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-2 sm:col-span-4">
          <Label htmlFor="team-invite-role">Rol</Label>
          <select
            id="team-invite-role"
            name="role"
            className={`${SELECT_CLASS} w-full`}
            value={role}
            disabled={submitting}
            aria-invalid={fieldErrors.role ? true : undefined}
            onChange={(e) => onRoleChange(e.target.value as MembershipRoleName)}
          >
            {assignableRoles.map((roleOpt) => (
              <option key={roleOpt} value={roleOpt}>
                {ROLE_LABELS[roleOpt] ?? roleOpt}
              </option>
            ))}
          </select>
          {fieldErrors.role ? <p className="text-sm text-red-600">{fieldErrors.role}</p> : null}
        </div>

        <div className="flex items-end sm:col-span-2">
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? "Kuting..." : "Taklif yuborish"}
          </Button>
        </div>
      </form>

      {formError ? (
        <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {formError}
        </p>
      ) : null}

      {createdInvite ? (
        <div className="mt-4 rounded-md border border-border bg-muted/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">
              {createdInvite.email} uchun bir martalik taklif havolasi
            </p>
            <Button variant="ghost" size="sm" onClick={onDismissInviteUrl}>
              Yopish
            </Button>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Ushbu havola faqat hozir ko&apos;rsatiladi. Uni nusxalab, taklif qilingan xodimga yuboring.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <Input
              readOnly
              aria-label="Bir martalik taklif havolasi"
              value={createdInvite.inviteUrl}
              className="font-mono text-xs"
            />
            <Button variant="outline" size="sm" onClick={onCopyInviteUrl}>
              {copied ? "Nusxalandi" : "Nusxalash"}
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

export interface PendingInvitationsCardProps {
  status: "initial-loading" | "refreshing" | "ready" | "error";
  invitations: InvitationSummary[];
  actorRole: MembershipRoleName;
  pendingInvitationId: string | null;
  errorMessage: string | null;
  onRefresh: () => void;
  onRequestRevoke: (invitation: InvitationSummary) => void;
}

export function PendingInvitationsCard({
  status,
  invitations,
  actorRole,
  pendingInvitationId,
  errorMessage,
  onRefresh,
  onRequestRevoke,
}: PendingInvitationsCardProps) {
  const isBusy = status === "initial-loading" || status === "refreshing";

  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
        <div>
          <CardTitle>Kutilayotgan takliflar</CardTitle>
          <CardDescription>Hali qabul qilinmagan va muddati tugamagan faol takliflar.</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {status === "refreshing" ? (
            <span aria-live="polite" className="text-xs font-medium text-muted-foreground">
              Yangilanmoqda...
            </span>
          ) : null}
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={isBusy}>
            Yangilash
          </Button>
        </div>
      </div>

      {status === "initial-loading" ? (
        <div className="px-6 py-10 text-center text-sm text-muted-foreground">Takliflar yuklanmoqda...</div>
      ) : null}

      {status === "error" ? (
        <div className="flex flex-col items-start gap-3 px-6 py-8">
          <p role="alert" className="w-full rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {errorMessage ?? "Takliflarni yuklab bo'lmadi."}
          </p>
          <Button variant="outline" size="sm" onClick={onRefresh}>
            Qayta urinish
          </Button>
        </div>
      ) : null}

      {(status === "ready" || status === "refreshing") && invitations.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-muted-foreground">
          Hozircha kutilayotgan takliflar yo&apos;q.
        </div>
      ) : null}

      {(status === "ready" || status === "refreshing") && invitations.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-muted-foreground">
                <th scope="col" className="px-6 py-3 font-medium">
                  Email
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Rol
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Holat
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Amal qilish muddati
                </th>
                <th scope="col" className="px-6 py-3 text-right font-medium">
                  Amallar
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {invitations.map((inv) => {
                const canRevoke = canRevokeTargetInvitation(actorRole, inv);
                const rowPending = pendingInvitationId === inv.id;

                return (
                  <tr key={inv.id} className="transition-colors hover:bg-muted/30">
                    <td className="whitespace-nowrap px-6 py-3.5 font-medium">{inv.email}</td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span className="inline-flex items-center rounded-md border border-border bg-muted/50 px-2.5 py-0.5 text-xs font-medium">
                        {ROLE_LABELS[inv.role] ?? inv.role}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                        Kutilmoqda
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 tabular-nums text-muted-foreground">
                      <time dateTime={inv.expiresAt}>{formatShortDateTime(inv.expiresAt)}</time>
                    </td>
                    <td className="whitespace-nowrap px-6 py-3.5 text-right">
                      {canRevoke ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={rowPending}
                          onClick={() => onRequestRevoke(inv)}
                        >
                          {rowPending ? "Kuting..." : "Bekor qilish"}
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}

export type TeamConfirmTarget =
  | { kind: "remove-member"; member: MemberSummary; isSelf: boolean }
  | { kind: "revoke-invitation"; invitation: InvitationSummary };

export interface TeamConfirmModalProps {
  target: TeamConfirmTarget | null;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function TeamConfirmModal({ target, pending, onConfirm, onCancel }: TeamConfirmModalProps) {
  if (!target) {
    return null;
  }

  const isMemberRemoval = target.kind === "remove-member";
  const title = isMemberRemoval ? "A'zoni tashkilotdan chiqarish" : "Taklifni bekor qilish";
  const description = isMemberRemoval
    ? target.isSelf
      ? "O'zingizni ushbu tashkilotdan chiqarmoqchimisiz? Tashkilotdagi joriy sessiyangiz darhol yopiladi."
      : `${target.member.fullName} (${target.member.email}) ushbu tashkilotdan chiqarilsinmi? Uning ushbu tashkilotdagi faol sessiyasi darhol tugatiladi.`
    : `${target.invitation.email} (${ROLE_LABELS[target.invitation.role] ?? target.invitation.role}) uchun yuborilgan taklif bekor qilinsinmi? Bir martalik havola darhol yaroqsiz bo'ladi.`;
  const confirmLabel = isMemberRemoval ? "Ha, chiqarish" : "Ha, bekor qilish";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={pending ? undefined : onCancel}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="team-confirm-title"
        className="w-full max-w-md rounded-lg border border-border bg-card p-6 text-card-foreground shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="team-confirm-title" className="text-lg font-semibold leading-none">
          {title}
        </h2>
        <p className="mt-3 text-sm text-muted-foreground">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onCancel} disabled={pending}>
            Bekor qilish
          </Button>
          <Button size="sm" onClick={onConfirm} disabled={pending}>
            {pending ? "Kuting..." : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
