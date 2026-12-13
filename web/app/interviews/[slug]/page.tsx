import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { INTERVIEW_DOCS, renderDoc } from "@/lib/interviews";


export function generateStaticParams() {
  return INTERVIEW_DOCS.map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({ params }: PageProps<"/interviews/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const doc = INTERVIEW_DOCS.find((d) => d.slug === slug);
  return { title: doc?.title ?? "Interview" };
}

export default async function InterviewPage({ params }: PageProps<"/interviews/[slug]">) {
  const { slug } = await params;
  const doc = INTERVIEW_DOCS.find((d) => d.slug === slug);
  if (!doc) notFound();
  const { title, html } = renderDoc(doc.file);
  return (
    <div className="space-y-6">
      <Link href="/interviews" className="text-sm font-semibold text-accent hover:underline">← All six interviews and verdicts</Link>
      <PageHeader title={title} />
      <article className="doc" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
