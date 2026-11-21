import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { fetchApiHealth } from "./api-health";
import { Workspace } from "./workspace";

// Rendered per request so the build never calls the API.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const health = await fetchApiHealth();

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-16">
      <header>
        <h1 className="text-3xl font-semibold">HRlodex — HR Workspace</h1>
        <p className="mt-2 text-muted-foreground">B1: kirish va tashkilotlar. Boshqa funksiyalar keyingi bosqichlarda.</p>
      </header>

      <Workspace />

      <Card>
        <CardTitle>API holati</CardTitle>
        {health ? (
          <CardDescription>
            {health.status === "ok" ? "Ishlayapti" : "Qisman ishlayapti"} · database: {health.checks.database} · redis:{" "}
            {health.checks.redis}
          </CardDescription>
        ) : (
          <CardDescription>API'ga ulanib bo&apos;lmadi. `pnpm --filter @hrlodex/api dev` ishga tushirilganini tekshiring.</CardDescription>
        )}
      </Card>
    </main>
  );
}
