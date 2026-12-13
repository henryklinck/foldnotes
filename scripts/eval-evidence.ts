// Evidence eval: runs the evidence reviewer on every labelled paper in
// evals/evidence.json and compares its verdicts with the hand labels.
// Usage: npm run eval:evidence
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SUBAGENT_MODEL } from "../lib/agents/config";
import {
  RUBRIC_ITEMS,
  VERDICTS,
  type RubricItem,
  type Verdict,
} from "../lib/agents/schemas";
import { runEvidenceReview, runExtractor } from "../lib/agents/subagents";
import { parsePaperLink, pdfUrlFor } from "../lib/paper-links";

const RUNS = 3;
const EVALS_DIR = path.join(process.cwd(), "evals");
const PAPERS_DIR = path.join(EVALS_DIR, "papers");

type LabelledPaper = {
  id: string;
  file: string;
  source_url?: string;
  labels: Record<string, { verdict: string }>;
};

function isVerdict(value: string): value is Verdict {
  return (VERDICTS as readonly string[]).includes(value);
}

// The labelled items of a paper; empty verdicts mean "not labelled yet".
function labelsOf(paper: LabelledPaper): Map<RubricItem, Verdict> {
  const labels = new Map<RubricItem, Verdict>();
  for (const item of RUBRIC_ITEMS) {
    const verdict = paper.labels[item]?.verdict ?? "";
    if (isVerdict(verdict)) labels.set(item, verdict);
  }
  return labels;
}

async function loadPdf(paper: LabelledPaper): Promise<Buffer | null> {
  const file = path.join(PAPERS_DIR, path.basename(paper.file));
  if (existsSync(file)) return readFileSync(file);
  const link = paper.source_url ? parsePaperLink(paper.source_url) : null;
  if (!link) return null;
  console.log(`  ${paper.file} not found locally, downloading ${pdfUrlFor(link)}`);
  const response = await fetch(pdfUrlFor(link));
  if (!response.ok) return null;
  const pdf = Buffer.from(await response.arrayBuffer());
  if (pdf.subarray(0, 5).toString() !== "%PDF-") return null;
  mkdirSync(PAPERS_DIR, { recursive: true });
  writeFileSync(file, pdf);
  return pdf;
}

function pad(text: string, width: number): string {
  return text.length >= width ? text : text + " ".repeat(width - text.length);
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // No .env.local (for example in CI): the key comes from the environment.
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("ANTHROPIC_API_KEY is not set.");
    process.exit(1);
  }

  const golden = JSON.parse(
    readFileSync(path.join(EVALS_DIR, "evidence.json"), "utf8"),
  ) as { papers: LabelledPaper[] };

  console.log(`Evidence eval: reviewer model ${SUBAGENT_MODEL}, ${RUNS} runs per paper\n`);

  let totalLabels = 0;
  let totalMajorityAgree = 0;
  let totalRunAgree = 0;
  let totalStable = 0;
  let papersEvaluated = 0;
  let failed = false;

  for (const paper of golden.papers) {
    const labels = labelsOf(paper);
    if (labels.size === 0) {
      console.log(`${paper.id}: skipped (no labels yet)\n`);
      continue;
    }
    console.log(`${paper.id}: ${labels.size} labels`);

    const pdf = await loadPdf(paper);
    if (!pdf) {
      console.log(`  skipped: no PDF at evals/papers/${paper.file} and none could be downloaded\n`);
      failed = true;
      continue;
    }
    const pdfBase64 = pdf.toString("base64");

    // The reviewer's input is the paper plus the extractor's claims, as in the app.
    let extraction = await runExtractor(pdfBase64);
    if (!extraction.ok) extraction = await runExtractor(pdfBase64);
    if (!extraction.ok) {
      console.log(`  extractor failed twice: ${extraction.error}\n`);
      failed = true;
      continue;
    }
    const claims = extraction.data.key_claims;

    // First run alone so the next two can reuse the cached PDF.
    const first = await runEvidenceReview(pdfBase64, claims);
    const rest = await Promise.all(
      Array.from({ length: RUNS - 1 }, () => runEvidenceReview(pdfBase64, claims)),
    );
    const runs = [first, ...rest];
    const reviews = runs.flatMap((run) => (run.ok ? [run.data] : []));
    for (const run of runs) {
      if (!run.ok) console.log(`  a reviewer run failed: ${run.error}`);
    }
    if (reviews.length < RUNS) {
      failed = true;
      if (reviews.length === 0) continue;
    }
    papersEvaluated++;

    const runHeaders = reviews.map((_, i) => pad(`run ${i + 1}`, 8)).join(" ");
    console.log(`\n  ${pad("rubric item", 26)} ${pad("label", 8)} ${runHeaders} ${pad("agree", 6)} stable`);
    const disagreements: string[] = [];
    const unstable: string[] = [];

    for (const [item, label] of labels) {
      const verdicts = reviews.map((review) => review.rubric[item].verdict);
      const agreeing = verdicts.filter((v) => v === label).length;
      const stable = verdicts.every((v) => v === verdicts[0]);
      // Majority verdict across runs; a Partial against a Yes label is a miss.
      const majorityAgrees = agreeing * 2 > verdicts.length;

      totalLabels++;
      totalRunAgree += agreeing;
      if (majorityAgrees) totalMajorityAgree++;
      else disagreements.push(item);
      if (stable) totalStable++;
      else unstable.push(item);

      console.log(
        `  ${pad(item, 26)} ${pad(label, 8)} ${verdicts.map((v) => pad(v, 8)).join(" ")} ${pad(`${agreeing}/${verdicts.length}`, 6)} ${stable ? "yes" : "NO"}`,
      );
    }
    console.log(
      `\n  disagreements: ${disagreements.join(", ") || "none"}; unstable: ${unstable.join(", ") || "none"}\n`,
    );
  }

  if (papersEvaluated === 0) {
    console.log("No labelled paper could be evaluated.");
    process.exit(1);
  }

  const runTotal = totalLabels * RUNS;
  console.log("Summary");
  console.log(`  papers evaluated:           ${papersEvaluated}`);
  console.log(`  agreement (majority of ${RUNS}):  ${totalMajorityAgree}/${totalLabels}`);
  console.log(`  agreement (every run):      ${totalRunAgree}/${runTotal}`);
  console.log(`  stable across ${RUNS} runs:       ${totalStable}/${totalLabels}`);
  console.log(
    `\n  One paper is too few to claim accuracy; this checks the harness and catches regressions.`,
  );
  if (failed) process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
