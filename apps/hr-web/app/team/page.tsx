import type { Metadata } from "next";
import { TeamWorkspace } from "./team-workspace";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Jamoa va takliflar — HRlodex",
};

export default function TeamPage() {
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-12">
      <header>
        <h1 className="text-3xl font-semibold">Jamoa va takliflar</h1>
        <p className="mt-2 text-muted-foreground">
          Tashkilot a&apos;zolarini, ularning rollarini va yangi xodimlar uchun takliflarni boshqaring.
        </p>
      </header>

      <TeamWorkspace />
    </main>
  );
}
