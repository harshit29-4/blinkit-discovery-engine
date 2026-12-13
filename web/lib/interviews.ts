/**
 * The six Part 2 interview notes, their V9 summary and the interview kit, served as pages at
 * /interviews. The Markdown in content/interviews/ is a copy of docs/ in the will-it-suit-me repo;
 * the deck links here so its links carry no personal account name.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { marked } from "marked";

export type InterviewDoc = { slug: string; file: string; title: string; short: string };

export const INTERVIEW_DOCS: InterviewDoc[] = [
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ slug: `p${n}`, file: `interview-${n}.md`, title: `Interview ${n} (P${n})`, short: `P${n}` })),
  { slug: "guide", file: "interview-guide.md", title: "Interview kit: hypotheses, screener and script", short: "Interview kit" },
];

const DIR = path.join(process.cwd(), "content", "interviews");

/** Links between the notes point at the .md files; send them to the matching page instead. */
function relink(md: string): string {
  return md
    .replace(/\[part2-interview-guide\.md\]/g, "[interview kit]")
    .replace(/\]\((?:\.\.\/)?part2-interview-guide\.md\)/g, "](/interviews/guide)")
    .replace(/\]\(interview-(\d)\.md\)/g, "](/interviews/p$1)")
    .replace(/\]\((?:interviews\/)?v9-summary\.md\)/g, "](/interviews)");
}

export function renderDoc(file: string): { title: string; html: string } {
  const md = relink(readFileSync(path.join(DIR, file), "utf8"));
  const first = md.match(/^#\s+(.+)$/m);
  const body = first ? md.replace(first[0], "") : md; // the page header shows the title
  return { title: first?.[1].trim() ?? file, html: marked.parse(body, { async: false, breaks: true }) as string };
}
