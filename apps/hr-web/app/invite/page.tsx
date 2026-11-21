import type { Metadata } from "next";
import { InviteFlow } from "./invite-flow";

export const metadata: Metadata = {
  title: "Taklif — HRlodex",
  // The page is reached through a one-time link: keep it out of search engines and referrers.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function InvitePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-4 py-16">
      <InviteFlow />
    </main>
  );
}
