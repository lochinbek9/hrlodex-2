"use client";

import type { MeResponse } from "@hrlodex/contracts";
import { Button } from "@hrlodex/ui/button";
import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api-client";
import { ROLE_LABELS } from "../lib/audit-logs";
import { WorkspaceNav } from "./workspace-nav";

/** Signed-in home. Without a valid session the API answers 401 and the user is sent to /login. */
export function Workspace() {
  const router = useRouter();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void apiRequest<MeResponse>("/auth/me").then((result) => {
      if (cancelled) return;
      if (result.ok) setMe(result.data);
      else if (result.status === 401) router.replace("/login");
      else setError(result.error.message);
    });
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function switchTo(organizationId: string) {
    const result = await apiRequest<MeResponse>("/auth/switch-organization", { method: "POST", body: { organizationId } });
    if (result.ok) setMe(result.data);
    else setError(result.error.message);
  }

  async function logout() {
    await apiRequest("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  if (error) {
    return (
      <p role="alert" className="text-sm text-red-700">
        {error}
      </p>
    );
  }
  if (!me) {
    return <p className="text-sm text-muted-foreground">Yuklanmoqda...</p>;
  }
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-medium">{me.user.fullName}</p>
          <p className="text-sm text-muted-foreground">{me.user.email}</p>
        </div>
        <Button variant="outline" onClick={logout}>
          Chiqish
        </Button>
      </div>
      <WorkspaceNav activePath="/" role={me.activeOrganization?.role ?? null} />
      <Card>
        <CardTitle>Faol tashkilot</CardTitle>
        <CardDescription>
          {me.activeOrganization
            ? `${me.activeOrganization.organizationName} · ${ROLE_LABELS[me.activeOrganization.role] ?? me.activeOrganization.role}`
            : "Faol tashkilot yo'q."}
        </CardDescription>
        {me.memberships.length > 1 ? (
          <ul className="mt-4 flex flex-col gap-2">
            {me.memberships.map((m) => (
              <li key={m.organizationId} className="flex items-center justify-between gap-4 text-sm">
                <span>
                  {m.organizationName} · {ROLE_LABELS[m.role] ?? m.role}
                </span>
                {m.organizationId === me.activeOrganization?.organizationId ? (
                  <span className="text-muted-foreground">faol</span>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => switchTo(m.organizationId)}>
                    O&apos;tish
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
    </div>
  );
}
