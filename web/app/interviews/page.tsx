import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { INTERVIEW_DOCS, renderDoc } from "@/lib/interviews";

export const metadata: Metadata = { title: "Interviews" };

export default function InterviewsPage() {
  const { html } = renderDoc("v9-summary.md");
  return (
    <div className="space-y-6">
      <PageHeader title="Six interviews, and what they say about the engine"
        subtitle="Part 2 research (Nov 2026). Participants appear as P1 to P6 only." learn="validation" />
      <nav aria-label="Interview notes" className="flex flex-wrap gap-2">
        {INTERVIEW_DOCS.map((d) => (
          <Link key={d.slug} href={`/interviews/${d.slug}`}
            className="rounded-full bg-tile px-3 py-1.5 text-sm font-semibold hover:underline">{d.short}</Link>
        ))}
      </nav>
      <article className="doc" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
