import type { Metadata } from "next";
import { VacancyDetailWorkspace } from "./vacancy-detail-workspace";

export const metadata: Metadata = {
  title: "Vakansiya tafsilotlari — HRlodex",
};

export default async function VacancyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-10">
      <header>
        <h1 className="text-2xl font-semibold">Vakansiya va baholash mezonlari</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Talablar vazni va intervyu mezonlarini sozlang.
        </p>
      </header>
      <VacancyDetailWorkspace jobId={id} />
    </main>
  );
}
