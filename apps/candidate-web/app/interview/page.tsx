import type { Metadata } from "next";
import { InterviewPortal } from "./interview-portal";

export const metadata: Metadata = {
  title: "Onlayn suhbat — HRlodex Nomzod portali",
};

export default function CandidateInterviewPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-12">
      <header>
        <h1 className="text-2xl font-semibold">HRlodex — Onlayn suhbat</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Maxfiy nomzod suhbat sahifasi.
        </p>
      </header>
      <InterviewPortal />
    </main>
  );
}
