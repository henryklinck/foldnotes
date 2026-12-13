import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { AgentTrace } from "@/components/agent-trace";
import { PaperControls, RunButton } from "@/components/paper-controls";
import { SiteHeader } from "@/components/site-header";
import { Badge } from "@/components/ui/badge";
import {
  EvidenceReviewSchema,
  ExtractionSchema,
  RUBRIC_ITEMS,
  type EvidenceReview,
  type Extraction,
  type Verdict,
} from "@/lib/agents/schemas";
import {
  evidenceLabel,
  FOCUS_CHANGED_LABEL,
  focusChangedSince,
  humanize,
  RUBRIC_LABEL,
  RUBRIC_QUESTION,
  STATUS_LABEL,
  STATUS_VARIANT,
} from "@/lib/labels";
import type { QuoteCheck, QuoteChecks } from "@/lib/quote-check";
import { getUserClient } from "@/lib/supabase/user";
import type { AgentStep, Paper, Review } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const VERDICT_STYLE: Record<Verdict, string> = {
  Yes: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
  Partial: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  No: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  NA: "bg-muted text-muted-foreground",
};

const VERDICT_TEXT: Record<Verdict, string> = {
  Yes: "Yes",
  Partial: "Partial",
  No: "No",
  NA: "Not applicable",
};

// Result of the code check that the quote appears in the PDF text.
function QuoteBadge({ check, statedPage }: { check: QuoteCheck | null | undefined; statedPage?: number }) {
  if (!check) return null;
  if (!check.found) {
    return (
      <span
        className="ml-2 inline-block rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium not-italic text-red-900 dark:bg-red-950 dark:text-red-200"
        title="This text was not found in the PDF. The model may have paraphrased it, or the PDF's text may differ (equations, tables, scanned pages)."
      >
        ✕ quote not found
      </span>
    );
  }
  const elsewhere = statedPage != null && check.page != null && check.page !== statedPage;
  return (
    <span
      className="ml-2 inline-block rounded bg-green-100 px-1.5 py-0.5 text-xs font-medium not-italic text-green-900 dark:bg-green-950 dark:text-green-200"
      title="This text appears in the PDF (ignoring spacing, hyphenation and letter case)."
    >
      ✓ quote verified{elsewhere ? ` (found on p. ${check.page})` : ""}
    </span>
  );
}

function Quote({
  text,
  page,
  check,
}: {
  text: string;
  page?: number;
  check?: QuoteCheck | null;
}) {
  return (
    <blockquote className="mt-2 border-l-2 pl-3 text-sm italic text-muted-foreground">
      &ldquo;{text}&rdquo;
      {page != null && <span className="not-italic"> (p. {page})</span>}
      <QuoteBadge check={check} statedPage={page} />
    </blockquote>
  );
}

// The stored check is read defensively; older reviews have none.
function readQuoteChecks(value: unknown): QuoteChecks | null {
  const checks = value as Partial<QuoteChecks> | null;
  if (!checks || !Array.isArray(checks.claims) || typeof checks.rubric !== "object" || !checks.rubric) {
    return null;
  }
  return checks as QuoteChecks;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm">{children}</dd>
    </div>
  );
}

function ExtractionCard({
  extraction,
  checks,
}: {
  extraction: Extraction;
  checks: QuoteChecks | null;
}) {
  return (
    <section className="rounded-lg border p-5">
      <h2 className="text-lg font-semibold">What they did</h2>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Task type">{humanize(extraction.task_type)}</Field>
        <Field label="Model family">
          {humanize(extraction.model_family)}
          {extraction.model_family_detail && (
            <span className="text-muted-foreground"> ({extraction.model_family_detail})</span>
          )}
        </Field>
        <Field label="Datasets">{extraction.datasets.join(", ") || "None named"}</Field>
        <Field label="Baselines">{extraction.baselines.join(", ") || "None named"}</Field>
        <Field label="Wet-lab validation">
          <span className="font-medium">{extraction.wet_lab_validation.performed ? "Yes. " : "No. "}</span>
          {extraction.wet_lab_validation.description}
        </Field>
      </dl>

      {extraction.metrics.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Metrics</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <tbody>
                {extraction.metrics.map((metric, index) => (
                  <tr key={index} className="border-b last:border-b-0 align-top">
                    <td className="py-1.5 pr-4 font-medium whitespace-nowrap">{metric.name}</td>
                    <td className="py-1.5 pr-4 whitespace-nowrap">{metric.value}</td>
                    <td className="py-1.5 text-muted-foreground">{metric.context}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-5">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Key claims, with the supporting quote
        </h3>
        <ol className="mt-2 flex flex-col gap-4">
          {extraction.key_claims.map((claim, index) => (
            <li key={index} className="text-sm">
              <p>
                <span className="font-medium">{index + 1}.</span> {claim.claim}
              </p>
              <Quote text={claim.quote} page={claim.page} check={checks?.claims[index]} />
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function EvidenceCard({
  evidence,
  label,
  checks,
}: {
  evidence: EvidenceReview;
  label: string | null;
  checks: QuoteChecks | null;
}) {
  return (
    <section className="rounded-lg border p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">Should I believe it?</h2>
        {label && <p className="text-sm font-medium">Evidence strength: {label}</p>}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Measures the support the paper reports, not whether its results are true. Check each
        verdict against its quote.
      </p>
      <ul className="mt-4 flex flex-col divide-y">
        {RUBRIC_ITEMS.map((item) => {
          const answer = evidence.rubric[item];
          return (
            <li key={item} className="py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded px-2 py-0.5 text-xs font-semibold ${VERDICT_STYLE[answer.verdict]}`}>
                  {VERDICT_TEXT[answer.verdict]}
                </span>
                <span className="text-sm font-medium">{RUBRIC_LABEL[item]}</span>
                <span className="text-xs text-muted-foreground">{RUBRIC_QUESTION[item]}</span>
              </div>
              <p className="mt-2 text-sm">{answer.reasoning}</p>
              {answer.quote.trim() ? (
                <Quote text={answer.quote} check={checks?.rubric[item]} />
              ) : (
                <p className="mt-2 text-sm italic text-muted-foreground">
                  No related passage in the paper.
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {evidence.unstated_limitations.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Limitations the authors did not state
          </h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            {evidence.unstated_limitations.map((limitation, index) => (
              <li key={index}>{limitation}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

async function PaperContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const { supabase, userId } = await getUserClient();
  if (!userId) redirect("/auth/login");

  // Row-level security limits all three queries to the signed-in user's rows.
  const [paperResult, reviewResult, stepsResult, focusResult] = await Promise.all([
    supabase.from("papers").select("*").eq("id", id).maybeSingle<Paper>(),
    supabase.from("reviews").select("*").eq("paper_id", id).maybeSingle<Review>(),
    supabase
      .from("agent_steps")
      .select("id, run_id, agent, tool, status, summary, duration_ms, tokens, created_at")
      .eq("paper_id", id)
      .order("id")
      .returns<AgentStep[]>(),
    supabase.from("research_focus").select("updated_at").maybeSingle<{ updated_at: string }>(),
  ]);
  const paper = paperResult.data;
  if (!paper) notFound();

  const review = reviewResult.data;
  const steps = stepsResult.data ?? [];
  const lastRunId = steps[steps.length - 1]?.run_id;
  const lastRun = steps.filter((step) => step.run_id === lastRunId);

  // Stored JSON is validated again before rendering.
  const extraction = review ? ExtractionSchema.safeParse(review.extraction) : null;
  const evidence = review?.evidence ? EvidenceReviewSchema.safeParse(review.evidence) : null;

  const quoteChecks = readQuoteChecks(review?.quote_checks);

  const rejection = lastRun.find((step) => step.tool === "reject_upload" && step.status === "ok");
  const failure = [...lastRun].reverse().find((step) => step.status === "error");
  const showReview = paper.status === "done" && review;

  return (
    <>
      <div>
        <Link href="/library" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          ← Library
        </Link>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-2xl font-bold">{paper.title}</h1>
          <Badge variant={STATUS_VARIANT[paper.status]}>{STATUS_LABEL[paper.status]}</Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {paper.source_url ? (
            <a href={paper.source_url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
              {paper.source_url}
            </a>
          ) : (
            "PDF upload"
          )}
        </p>
      </div>

      {paper.status === "rejected" && (
        <section className="rounded-lg border border-destructive/50 p-5">
          <h2 className="text-lg font-semibold">Not reviewed: this is not a research paper</h2>
          <p className="mt-2 text-sm">
            {rejection?.summary ?? "The manager rejected this upload without giving a reason."}
          </p>
        </section>
      )}

      {paper.status === "failed" && (
        <section className="rounded-lg border border-destructive/50 p-5">
          <h2 className="text-lg font-semibold">The review failed</h2>
          <p className="mt-2 text-sm">
            {failure ? (
              <>
                Failed step: <code className="text-xs">{failure.tool}</code>. {failure.summary}
              </>
            ) : (
              "The run stopped before it recorded an error."
            )}
          </p>
          <div className="mt-4">
            <RunButton paperId={paper.id} label="Retry" />
          </div>
        </section>
      )}

      {paper.status === "queued" && (
        <section className="rounded-lg border border-dashed p-5">
          <p className="text-sm">The review has not started yet.</p>
          <div className="mt-3">
            <RunButton paperId={paper.id} label="Start review" />
          </div>
        </section>
      )}

      {paper.status === "running" && (
        <section className="rounded-lg border border-dashed p-5 text-sm">
          The agents are reading the paper. This usually takes two to three minutes; the trace
          below shows each step as it happens.
        </section>
      )}

      {showReview && (
        <>
          <section className="rounded-lg border p-5">
            <h2 className="text-lg font-semibold">Brief</h2>
            <p className="mt-2 text-sm leading-relaxed">{review.brief}</p>
            <div className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="font-semibold">Does it matter to my work?</h3>
              <p className="text-sm font-medium">
                {review.relevance_score != null
                  ? `Relevance: ${review.relevance_score} of 5`
                  : "Relevance: not scored"}
              </p>
              {focusChangedSince(focusResult.data?.updated_at, review.updated_at) && (
                <Badge variant="outline" className="font-normal">
                  {FOCUS_CHANGED_LABEL}
                </Badge>
              )}
            </div>
            <p className="mt-2 text-sm leading-relaxed">{review.relevance_note}</p>
            {review.relevance_score == null && (
              <p className="mt-2 text-sm">
                <Link href="/focus" className="underline underline-offset-4">
                  Set your research focus
                </Link>{" "}
                to get relevance scores.
              </p>
            )}
          </section>

          {evidence?.success ? (
            <EvidenceCard evidence={evidence.data} label={evidenceLabel(review)} checks={quoteChecks} />
          ) : (
            <section className="rounded-lg border p-5 text-sm text-muted-foreground">
              {review.evidence
                ? "The stored evidence review is in an older format and cannot be shown."
                : "The manager skipped the evidence review for this paper; the brief says why."}
            </section>
          )}

          {extraction?.success ? (
            <ExtractionCard extraction={extraction.data} checks={quoteChecks} />
          ) : (
            <section className="rounded-lg border p-5 text-sm text-muted-foreground">
              The stored extraction is in an older format and cannot be shown.
            </section>
          )}
        </>
      )}

      {paper.status !== "rejected" && (
        <section className="rounded-lg border p-5">
          <PaperControls paperId={paper.id} readStatus={paper.read_status} note={paper.note ?? ""} />
        </section>
      )}

      <AgentTrace paperId={paper.id} initialSteps={lastRun} initialStatus={paper.status} />
    </>
  );
}

export default function PaperPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="min-h-screen flex flex-col items-center">
      <SiteHeader />
      <div className="w-full max-w-3xl flex flex-col gap-6 p-5 pt-10 pb-16">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading...</p>}>
          <PaperContent params={params} />
        </Suspense>
      </div>
    </main>
  );
}
