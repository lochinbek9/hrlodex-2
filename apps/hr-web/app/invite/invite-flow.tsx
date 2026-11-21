"use client";

import { type InvitationPreview, type MeResponse, newPasswordSchema } from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { Input, Label } from "@hrlodex/ui/input";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../lib/api-client";
import { takeInviteToken } from "../../lib/invite-token";

const ROLE_LABELS: Record<string, string> = {
  OWNER: "Egasi",
  HR_MANAGER: "HR menejer",
  RECRUITER: "Rekruter",
  HIRING_MANAGER: "Bo'lim rahbari",
};

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; preview: InvitationPreview };

export function InviteFlow() {
  const router = useRouter();
  // The token lives only in memory for this page; it is never put in storage or back into the URL.
  const token = useRef<string | null>(null);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function loadPreview() {
    if (!token.current) {
      setState({ kind: "error", message: "Taklif havolasi to'liq emas. Havolani xatdan qayta oching." });
      return;
    }
    const result = await apiRequest<InvitationPreview>("/invitations/preview", { method: "POST", body: { token: token.current }, context: "invite" });
    setState(result.ok ? { kind: "ready", preview: result.data } : { kind: "error", message: result.error.message });
  }

  useEffect(() => {
    // Read once: the fragment is removed on the first read, and React Strict Mode runs this effect
    // twice in development, so a second read must not overwrite the token with null.
    token.current ??= takeInviteToken(window.location, window.history);
    void loadPreview();
  }, []);

  async function accept(extra: { fullName?: string; password?: string } = {}) {
    setPending(true);
    setMessage(null);
    setFieldErrors({});
    const result = await apiRequest<MeResponse>("/invitations/accept", { method: "POST", body: { token: token.current, ...extra }, context: "invite" });
    setPending(false);
    if (result.ok) {
      router.replace("/");
      return;
    }
    setMessage(result.error.message);
    setFieldErrors(result.error.fields);
  }

  async function onCreateAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const fullName = (values.fullName ?? "").trim();
    const errors: Record<string, string> = {};
    if (!fullName) errors.fullName = "Ismingizni kiriting.";
    if (!newPasswordSchema.safeParse(values.password ?? "").success) errors.password = "Parol kamida 10 ta belgidan iborat bo'lishi kerak.";
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setMessage("Ma'lumotlarni tekshiring.");
      return;
    }
    await accept({ fullName, password: values.password });
  }

  async function onLogin(event: FormEvent<HTMLFormElement>, email: string) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    setPending(true);
    setMessage(null);
    const login = await apiRequest<MeResponse>("/auth/login", { method: "POST", body: { email, password }, context: "login" });
    setPending(false);
    if (!login.ok) {
      setMessage(login.error.message);
      return;
    }
    await accept();
  }

  async function logout() {
    await apiRequest("/auth/logout", { method: "POST" });
    await loadPreview();
  }

  if (state.kind === "loading") {
    return <p className="text-sm text-muted-foreground">Taklif tekshirilmoqda...</p>;
  }
  if (state.kind === "error") {
    return (
      <Card>
        <CardTitle>Taklif</CardTitle>
        <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.message}
        </p>
      </Card>
    );
  }

  const { preview } = state;
  const errorBox = message ? (
    <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      {message}
    </p>
  ) : null;

  return (
    <Card>
      <CardTitle>{preview.organizationName} jamoasiga taklif</CardTitle>
      <CardDescription>
        {preview.email} · {ROLE_LABELS[preview.role] ?? preview.role}
      </CardDescription>

      {preview.account === "signed_in" ? (
        <div className="mt-6 flex flex-col gap-4">
          {errorBox}
          <Button onClick={() => accept()} disabled={pending}>
            {pending ? "Kuting..." : "Taklifni qabul qilish"}
          </Button>
        </div>
      ) : null}

      {preview.account === "signed_in_other" ? (
        <div className="mt-6 flex flex-col gap-4">
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            Siz boshqa akkaunt bilan kirgansiz. Taklifni qabul qilish uchun chiqing va {preview.email} bilan kiring.
          </p>
          <Button variant="outline" onClick={logout}>
            Chiqish
          </Button>
        </div>
      ) : null}

      {preview.account === "existing" ? (
        <form className="mt-6 flex flex-col gap-4" onSubmit={(e) => onLogin(e, preview.email)} noValidate>
          <p className="text-sm text-muted-foreground">Bu email bilan akkaunt bor. Taklifni qabul qilish uchun kiring.</p>
          <div className="flex flex-col gap-2">
            <Label htmlFor="invite-email">Email</Label>
            <Input id="invite-email" type="email" value={preview.email} readOnly autoComplete="username" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="invite-password">Parol</Label>
            <Input id="invite-password" name="password" type="password" autoComplete="current-password" required maxLength={128} />
          </div>
          {errorBox}
          <Button type="submit" disabled={pending}>
            {pending ? "Kuting..." : "Kirish va qabul qilish"}
          </Button>
        </form>
      ) : null}

      {preview.account === "new" ? (
        <form className="mt-6 flex flex-col gap-4" onSubmit={onCreateAccount} noValidate>
          <div className="flex flex-col gap-2">
            <Label htmlFor="invite-email">Email</Label>
            <Input id="invite-email" type="email" value={preview.email} readOnly autoComplete="username" />
          </div>
          {[
            { name: "fullName", label: "Ism va familiya", type: "text", autoComplete: "name" },
            { name: "password", label: "Parol (kamida 10 belgi)", type: "password", autoComplete: "new-password" },
          ].map((field) => (
            <div key={field.name} className="flex flex-col gap-2">
              <Label htmlFor={`invite-${field.name}`}>{field.label}</Label>
              <Input
                id={`invite-${field.name}`}
                name={field.name}
                type={field.type}
                autoComplete={field.autoComplete}
                required
                maxLength={field.type === "password" ? 128 : 120}
                aria-invalid={fieldErrors[field.name] ? true : undefined}
              />
              {fieldErrors[field.name] ? <p className="text-sm text-red-600">{fieldErrors[field.name]}</p> : null}
            </div>
          ))}
          {errorBox}
          <Button type="submit" disabled={pending}>
            {pending ? "Kuting..." : "Akkaunt yaratish va qo'shilish"}
          </Button>
        </form>
      ) : null}
    </Card>
  );
}
