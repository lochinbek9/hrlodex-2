import type { Metadata } from "next";
import { VacanciesWorkspace } from "./vacancies-workspace";

export const metadata: Metadata = {
  title: "Vakansiyalar — HRlodex",
};

export default function VacanciesPage() {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-10">
      <header>
        <h1 className="text-2xl font-semibold">Vakansiyalar va baholash mezonlari</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Vakansiya talablari hamda onlayn intervyu uchun baholash mezonlarini boshqaring.
        </p>
      </header>
      <VacanciesWorkspace />
    </main>
  );
}
