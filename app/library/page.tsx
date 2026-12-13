import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AddPaper } from "@/components/add-paper";
import { AutoRefresh } from "@/components/auto-refresh";
import { SiteHeader } from "@/components/site-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getUserClient } from "@/lib/supabase/user";
import type { PaperStatus, PaperWithScores, ReadStatus } from "@/lib/types";

const STATUS_LABEL: Record<PaperStatus, string> = {
  queued: "Queued",
  running: "Running",
  done: "Reviewed",
  failed: "Failed",
  rejected: "Not a paper",
};

const STATUS_VARIANT: Record<
  PaperStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  queued: "outline",
  running: "secondary",
  done: "default",
  failed: "destructive",
  rejected: "destructive",
};

const READ_LABEL: Record<ReadStatus, string> = {
  to_read: "To read",
  read: "Read",
  skip: "Skip",
};

function sourceLabel(paper: PaperWithScores): string {
  if (!paper.source_url) return "PDF upload";
  return paper.source_url.includes("biorxiv.org") ? "bioRxiv" : "arXiv";
}

async function LibraryContent() {
  const { supabase, userId } = await getUserClient();
  // The proxy already protects this page; this is a second check.
  if (!userId) redirect("/auth/login");

  const [focusResult, papersResult] = await Promise.all([
    supabase.from("research_focus").select("user_id").maybeSingle(),
    supabase
      .from("papers")
      .select("*, reviews(evidence_yes, evidence_applicable, relevance_score)")
      .order("created_at", { ascending: false })
      .returns<PaperWithScores[]>(),
  ]);

  const error = focusResult.error ?? papersResult.error;
  if (error) {
    return <p className="text-sm text-red-500">{error.message}</p>;
  }
  const hasFocus = focusResult.data !== null;
  const papers = papersResult.data ?? [];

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
        active={papers.some((p) => p.status === "queued" || p.status === "running")}
      />

      {papers.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <p className="font-medium">Your library is empty.</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Paste a link or upload a PDF to add your first paper.
          </p>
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
                    <p className="font-medium">{paper.title}</p>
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
                    {paper.reviews?.evidence_applicable != null
                      ? `${paper.reviews.evidence_yes ?? 0}/${paper.reviews.evidence_applicable}`
                      : "—"}
                  </td>
                  <td className="p-3">
                    {paper.reviews?.relevance_score != null
                      ? `${paper.reviews.relevance_score}/5`
                      : "—"}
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

export default function LibraryPage() {
  return (
    <main className="min-h-screen flex flex-col items-center">
      <SiteHeader />
      <div className="w-full max-w-5xl flex flex-col gap-6 p-5 pt-10">
        <h1 className="text-2xl font-bold">Library</h1>
        <Suspense
          fallback={<p className="text-sm text-muted-foreground">Loading...</p>}
        >
          <LibraryContent />
        </Suspense>
      </div>
    </main>
  );
}
