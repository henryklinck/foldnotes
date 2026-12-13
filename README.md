# Foldnotes

A reading assistant for protein ML papers: upload a paper, and three agents return
what was built, how strong the evidence is, and how it bears on your own project.

Live: https://foldnotes.vercel.app · Demo video: `<add link>`

## What works

- **Accounts.** Email and password sign-up, sign-in and sign-out with Supabase Auth. Email confirmation is off, so a new account can sign in immediately. Every page except the home page and the auth pages requires a signed-in user.
- **Per-user data.** Four tables (`research_focus`, `papers`, `reviews`, `agent_steps`) with row-level security on `user_id = auth.uid()`, and a private Storage bucket for PDFs. Reviews and agent steps are written only by the server.
- **Research focus.** A few sentences about your current project plus optional keywords, editable later.
- **Adding papers.** Upload a PDF (up to 20 MB) or paste an arXiv link. Adding a paper starts its review. Limits: 5 papers and 10 review runs per user per 24 hours.
- **Agents.** A manager agent (`claude-opus-5-5`) runs a hand-rolled tool-use loop, capped at 8 tool calls, and delegates to two subagents (`claude-haiku-5-5`): an extractor and an evidence reviewer. Subagent output is JSON validated with Zod; on a validation error the manager may retry that subagent once.
- **Review page.** The manager's brief, a relevance score (1 to 5) and note against your focus, the evidence rubric (verdict, reasoning and quote for each of seven items), the extraction (task type, model family, datasets, metrics, baselines, wet-lab validation, key claims with quotes and pages), and the agent trace. The trace polls every 2 seconds while a run is in progress.
- **Quote check in code.** Every quote from the extractor and the evidence reviewer is searched for in the PDF's text, ignoring spacing, hyphenation and letter case. Each quote shows a "quote verified" or "quote not found" badge.
- **Evidence strength.** Shown as "N of M Yes" plus the number of Partial items, for example "1 of 7 Yes · 4 Partial".
- **Not a paper.** The manager rejects uploads that are not research papers (tested with a receipt) and the page shows its reason.
- **Failed runs.** The review page names the step that failed and offers a retry.
- **Library.** Status, evidence strength, relevance and reading status per paper; sort by newest, evidence strength or relevance; filter by reading status and task type.
- **Reading status and notes.** Mark a paper To read, Read or Skip, and keep a personal note.
- **Focus changed badge.** If you edit your research focus after a review was saved, that paper shows "focus changed since this review".
- **Evidence eval.** `npm run eval:evidence` scores the evidence reviewer against hand labels (result below).
- **CI.** Lint, typecheck and build on every push.

## What is incomplete

- **Re-scoring relevance when the focus changes.** Not built. A "focus changed since this review" badge is shown instead; the relevance score itself stays as it was.
- **Pasted bioRxiv links.** bioRxiv blocks the PDF download from the server (HTTP 429), so these runs fail at the first step. Upload the PDF instead.
- **Forgot password.** The flow is in place but untested end to end.
- **Retry.** Only on the review page, not in the library list, and it was not clicked in a browser (the route it calls was tested directly).
- **Quote check.** It can report "quote not found" for text inside tables or equations, and it cannot check scanned PDFs with no text layer.
- **Eval.** One labelled paper, which is far too few to claim accuracy. It shows the harness works and catches regressions.
- **Model family list.** Short: diffusion, protein language model, flow matching, or "other" with a free-text detail.
- **Browser testing.** Most testing was done by scripts against the pages, server actions and API route, not by clicking through the UI.

## How to run

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in the Supabase and Anthropic values
3. `npx supabase db push` to create the tables (after `npx supabase link` to your project)
4. `npm run dev`, then open http://localhost:3000
5. `npm run eval:evidence` to run the evidence eval. It reads PDFs from `evals/papers/` (not committed) and downloads a missing one from its `source_url`.

In Supabase, turn off "Confirm email" and set the minimum password length to 8.

## Eval result

The evidence reviewer was run 3 times on Leak Proof PDBBind (arXiv 2308.09639) and compared with 7 hand labels in `evals/evidence.json`:

- **Agreement:** 6 of 7 rubric items.
- **Stability:** 7 of 7 items gave the same verdict in all 3 runs.
- **Disagreement:** data leakage controls. The label says Yes; the reviewer said Partial each time.

The prompt was not tuned towards the labels.

## Design notes

- **A manager with tools, not a fixed pipeline.** The manager decides what to call and in what order. It can reject a non-paper, retry a failed subagent once, or skip the evidence review for a non-empirical paper.
- **The evidence reviewer is blind to the research focus.** It sees only the paper and the extractor's claims, so how relevant a paper is to you cannot bias how its evidence is graded.
- **Quotes are mandatory, and verified in code.** Every claim and every rubric verdict carries a quote from the paper. A plain string search, with no model involved, checks that each quote is really in the PDF.
- **The score is computed in code.** Evidence strength is a count of the reviewer's verdicts. No model produces a number for credibility.
- **Papers are untrusted input.** The two agents that read the PDF have no tools. Only the manager can write, through one tool (`save_review`), and it stores the subagents' validated output directly instead of retyping it.

The three prompts are in `lib/agents/prompts.ts`, the Zod schemas in `lib/agents/schemas.ts`, and the models and limits in `lib/agents/config.ts`.

## Prepared before the timebox

Account setup, test papers, research focus text, and eval labels drafted with Claude and reviewed by me.

## AI tools used

Claude Code.
