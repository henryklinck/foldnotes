import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AddPaper } from "@/components/add-paper";
import { AutoRefresh } from "@/components/auto-refresh";
import { SiteHeader } from "@/components/site-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TASK_TYPES } from "@/lib/agents/schemas";
import {
  evidenceLabel,
  FOCUS_CHANGED_LABEL,
  focusChangedSince,
  humanize,
  READ_LABEL,
  STATUS_LABEL,
  STATUS_VARIANT,
  verdictCounts,
} from "@/lib/labels";
import { getUserClient } from "@/lib/supabase/user";
import type { PaperWithScores, ReadStatus } from "@/lib/types";

type LibrarySearch = { sort?: string; read?: string; task?: string };
const READ_STATUSES: ReadStatus[] = ["to_read", "read", "skip"];
const SELECT_CLASS =
  "h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm";

function sourceLabel(paper: PaperWithScores): string {
  if (!paper.source_url) return "PDF upload";
  return paper.source_url.includes("biorxiv.org") ? "bioRxiv" : "arXiv";
}

// Sorting and filtering are driven by URL query params (?sort=&read=&task=)
// and applied on the server. Papers without a score sort last.
function applyView(papers: PaperWithScores[], search: LibrarySearch): PaperWithScores[] {
  const filtered = papers.filter(
    (paper) =>
      (!search.read || paper.read_status === search.read) &&
      (!search.task || paper.reviews?.task_type === search.task),
  );
  if (search.sort === "relevance") {
    return filtered.sort(
      (a, b) => (b.reviews?.relevance_score ?? -1) - (a.reviews?.relevance_score ?? -1),
    );
  }
  if (search.sort === "evidence") {
    // Yes count first, then Partial count as the tie-breaker.
    const key = (paper: PaperWithScores) =>
      paper.reviews?.evidence_applicable == null
        ? -1
        : (paper.reviews.evidence_yes ?? 0) * 100 +
          (verdictCounts(paper.reviews.evidence)?.Partial ?? 0);
    return filtered.sort((a, b) => key(b) - key(a));
  }
  return filtered; // already newest first
}

async function LibraryContent({ searchParams }: { searchParams: Promise<LibrarySearch> }) {
  const raw = await searchParams;
  // Only known values are used; anything else falls back to the default.
  const search: LibrarySearch = {
    sort: raw.sort === "evidence" || raw.sort === "relevance" ? raw.sort : "newest",
    read: READ_STATUSES.find((status) => status === raw.read),
    task: TASK_TYPES.find((task) => task === raw.task),
  };

  const { supabase, userId } = await getUserClient();
  // The proxy already protects this page; this is a second check.
  if (!userId) redirect("/auth/login");

  const [focusResult, papersResult] = await Promise.all([
    supabase
      .from("research_focus")
      .select("user_id, updated_at")
      .maybeSingle<{ user_id: string; updated_at: string }>(),
    supabase
      .from("papers")
      .select(
        "*, reviews(evidence_yes, evidence_applicable, relevance_score, evidence, updated_at, task_type:extraction->>task_type)",
      )
      .order("created_at", { ascending: false })
      .returns<PaperWithScores[]>(),
  ]);

  const error = focusResult.error ?? papersResult.error;
  if (error) {
    return <p className="text-sm text-red-500">{error.message}</p>;
  }
  const hasFocus = focusResult.data !== null;
  const allPapers = papersResult.data ?? [];
  const papers = applyView([...allPapers], search);

  return (
    <>
      {!hasFocus && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-5">
          <div>
            <p className="font-medium">Start by setting your research focus.</p>
            <p className="text-sm text-muted-foreground">
              Relevance scores compare each paper with the project you describe.
            </p>
          </div>
          <Button asChild>
            <Link href="/focus">Set research focus</Link>
          </Button>
        </div>
      )}

      <AddPaper />
      <AutoRefresh
        active={allPapers.some((p) => p.status === "queued" || p.status === "running")}
      />

      {allPapers.length > 0 && (
        <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Sort by</span>
            <select name="sort" defaultValue={search.sort} className={SELECT_CLASS}>
              <option value="newest">Newest</option>
              <option value="evidence">Evidence strength</option>
              <option value="relevance">Relevance</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Reading status</span>
            <select name="read" defaultValue={search.read ?? ""} className={SELECT_CLASS}>
              <option value="">All</option>
              {READ_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {READ_LABEL[status]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Task type</span>
            <select name="task" defaultValue={search.task ?? ""} className={SELECT_CLASS}>
              <option value="">All</option>
              {TASK_TYPES.map((task) => (
                <option key={task} value={task}>
                  {humanize(task)}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" size="sm" variant="outline">
            Apply
          </Button>
          {(search.read || search.task || search.sort !== "newest") && (
            <Link href="/library" className="pb-2 text-xs underline underline-offset-4">
              Reset
            </Link>
          )}
        </form>
      )}

      {allPapers.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <p className="font-medium">Your library is empty.</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Paste a link or upload a PDF to add your first paper.
          </p>
        </div>
      ) : papers.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          No papers match these filters.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Paper</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 font-medium">Evidence strength</th>
                <th className="p-3 font-medium">Relevance</th>
                <th className="p-3 font-medium">Reading</th>
                <th className="p-3 font-medium">Added</th>
              </tr>
            </thead>
            <tbody>
              {papers.map((paper) => (
                <tr key={paper.id} className="border-b last:border-b-0">
                  <td className="p-3">
                    <Link
                      href={`/papers/${paper.id}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {paper.title}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {paper.source_url ? (
                        <a
                          href={paper.source_url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-4"
                        >
                          {sourceLabel(paper)}
                        </a>
                      ) : (
                        sourceLabel(paper)
                      )}
                    </p>
                  </td>
                  <td className="p-3">
                    <Badge variant={STATUS_VARIANT[paper.status]}>
                      {STATUS_LABEL[paper.status]}
                    </Badge>
                  </td>
                  <td className="p-3">
                    {evidenceLabel(paper.reviews) ?? "—"}
                  </td>
                  <td className="p-3">
                    {paper.reviews?.relevance_score != null
                      ? `${paper.reviews.relevance_score}/5`
                      : "—"}
                    {focusChangedSince(focusResult.data?.updated_at, paper.reviews?.updated_at) && (
                      <Badge variant="outline" className="ml-2 font-normal">
                        {FOCUS_CHANGED_LABEL}
                      </Badge>
                    )}
                  </td>
                  <td className="p-3">{READ_LABEL[paper.read_status]}</td>
                  <td className="p-3 whitespace-nowrap text-muted-foreground">
                    {new Date(paper.created_at).toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                      timeZone: "UTC",
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<LibrarySearch>;
}) {
  return (
    <main className="min-h-screen flex flex-col items-center">
      <SiteHeader />
      <div className="w-full max-w-5xl flex flex-col gap-6 p-5 pt-10">
        <h1 className="text-2xl font-bold">Library</h1>
        <Suspense
          fallback={<p className="text-sm text-muted-foreground">Loading...</p>}
        >
          <LibraryContent searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
