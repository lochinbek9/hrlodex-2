import type { Metadata } from "next";
import { AuditLogsWorkspace } from "./audit-logs-workspace";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Audit jurnali — HRlodex",
};

export default function AuditLogsPage() {
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-12">
      <header>
        <h1 className="text-3xl font-semibold">Audit jurnali</h1>
        <p className="mt-2 text-muted-foreground">
          Tashkilotingizdagi barcha muhim xavfsizlik va boshqaruv amallari qaydnomasi.
        </p>
      </header>

      <AuditLogsWorkspace />
    </main>
  );
}
