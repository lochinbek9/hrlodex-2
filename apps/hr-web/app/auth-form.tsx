"use client";

import { loginRequestSchema, registerRequestSchema, type MeResponse } from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { Input, Label } from "@hrlodex/ui/input";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { apiRequest, describeApiError } from "../lib/api-client";

type Mode = "login" | "register";

const FIELDS: Record<Mode, { name: string; label: string; type: string; autoComplete: string }[]> = {
  login: [
    { name: "email", label: "Email", type: "email", autoComplete: "username" },
    { name: "password", label: "Parol", type: "password", autoComplete: "current-password" },
  ],
  register: [
    { name: "fullName", label: "Ism va familiya", type: "text", autoComplete: "name" },
    { name: "organizationName", label: "Tashkilot nomi", type: "text", autoComplete: "organization" },
    { name: "email", label: "Email", type: "email", autoComplete: "username" },
    { name: "password", label: "Parol (kamida 10 belgi)", type: "password", autoComplete: "new-password" },
  ],
};

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const schema = mode === "login" ? loginRequestSchema : registerRequestSchema;
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      // Same messages as the server would give; values are never shown back.
      const local = describeApiError(400, {
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join(".") })),
      });
      setFieldErrors(local.fields);
      setMessage(local.message);
      return;
    }
    setPending(true);
    setMessage(null);
    setFieldErrors({});
    const result = await apiRequest<MeResponse>(mode === "login" ? "/auth/login" : "/auth/register", {
      method: "POST",
      body: parsed.data,
      context: mode,
    });
    setPending(false);
    if (!result.ok) {
      setMessage(result.error.message);
      setFieldErrors(result.error.fields);
      return;
    }
    router.replace("/");
    router.refresh();
  }

  const isLogin = mode === "login";
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-4 py-16">
      <Card>
        <CardTitle>{isLogin ? "HR Workspace'ga kirish" : "HR akkaunt yaratish"}</CardTitle>
        <CardDescription>
          {isLogin ? "Tashkilotingiz HR akkaunti bilan kiring." : "Yangi tashkilot yaratiladi va siz uning egasi (OWNER) bo'lasiz."}
        </CardDescription>
        <form className="mt-6 flex flex-col gap-4" onSubmit={onSubmit} noValidate>
          {FIELDS[mode].map((field) => (
            <div key={field.name} className="flex flex-col gap-2">
              <Label htmlFor={field.name}>{field.label}</Label>
              <Input
                id={field.name}
                name={field.name}
                type={field.type}
                autoComplete={field.autoComplete}
                required
                maxLength={field.type === "password" ? 128 : 254}
                aria-invalid={fieldErrors[field.name] ? true : undefined}
                aria-describedby={fieldErrors[field.name] ? `${field.name}-error` : undefined}
              />
              {fieldErrors[field.name] ? (
                <p id={`${field.name}-error`} className="text-sm text-red-600">
                  {fieldErrors[field.name]}
                </p>
              ) : null}
            </div>
          ))}
          {message ? (
            <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {message}
            </p>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? "Kuting..." : isLogin ? "Kirish" : "Ro'yxatdan o'tish"}
          </Button>
        </form>
        <p className="mt-4 text-sm text-muted-foreground">
          {isLogin ? (
            <>
              Akkauntingiz yo&apos;qmi?{" "}
              <Link className="underline" href="/register">
                Ro&apos;yxatdan o&apos;ting
              </Link>
            </>
          ) : (
            <>
              Akkauntingiz bormi?{" "}
              <Link className="underline" href="/login">
                Kirish
              </Link>
            </>
          )}
        </p>
      </Card>
    </main>
  );
}
