import { Card, CardDescription, CardTitle } from "@hrlodex/ui/card";
import { fetchApiHealth } from "./api-health";

// Rendered per request so the build never calls the API.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const health = await fetchApiHealth();

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-16">
      <header>
        <h1 className="text-3xl font-semibold">HRlodex — Nomzod portali</h1>
        <p className="mt-2 text-muted-foreground">B0 skeleti. Ariza va rozilik sahifalari B3 bosqichida qo&apos;shiladi.</p>
      </header>

      <Card>
        <CardTitle>Xizmat holati</CardTitle>
        <CardDescription>
          {health?.status === "ok" ? "Ishlayapti" : health ? "Qisman ishlayapti" : "Xizmatga ulanib bo'lmadi"}
        </CardDescription>
      </Card>
    </main>
  );
}
