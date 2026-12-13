# Protein paper review agent: 2-hour project spec

Dec 12, 2026

## Concept

Foldnotes (working title) is a reading assistant for people who work on AI for protein discovery. You upload a paper, and a small team of agents returns a structured review: what was built, how strong the evidence is, and how it bears on the project you are working on right now.

**Who it is for.** A student or researcher in protein ML who has 30 unread preprints and needs to decide which three deserve a full read this week.

**What makes it valuable.** Three questions answered per paper, each backed by quotes from the paper:

1. What did they do? A protein-specific extraction, not a generic summary.
2. Should I believe it? A transparent evidence rubric.
3. Does it matter to my work? A relevance score against a research focus you wrote yourself.

**Why it reads as yours.** The brief asks for something unmistakably personal, and a generic PDF summarizer would fail that test. The domain lives in the schema: task type (structure prediction, inverse folding, de novo design, binder design, fitness prediction), model family (diffusion, protein language model, flow matching), datasets (PDB, UniRef, CATH), metrics (TM-score, RMSD, pLDDT, sequence recovery, binding affinity), and whether anything was validated in a wet lab. A reviewer should see those fields and know within ten seconds what you care about.

## MVP scope

The two-hour build is four screens and one agent run. Everything below must work on the deployed URL with an account a reviewer creates themselves using their own email and a password.

| Screen | What the user does | Why it counts |
| --- | --- | --- |
| Sign up and sign in | Creates an account with email and password, signs in and out; lands on an empty library with a prompt to set a research focus | Real auth, per-user data |
| Research focus | Writes 3 to 6 sentences on their current project, plus optional keywords; can edit it later | The input that makes relevance personal |
| Library | Uploads a PDF or pastes an arXiv or bioRxiv link; sees papers with status, evidence score and relevance score; sorts and filters by either score, task type, or read status | The home screen; multiple interactions |
| Paper review | Reads the extraction, evidence rubric and relevance note; watches the agent trace fill in live; marks the paper as To read, Read or Skip; adds a personal note | The payoff, and the place the agents are visible |

**Interactions beyond the happy path**

- Re-score: editing the research focus offers to re-run relevance on the whole library. Only the relevance step reruns, reusing the stored extraction.
- Not a paper: the manager can reject an upload (a receipt, a slide deck) with a reason instead of producing a junk review.
- Failure and retry: a failed run shows which agent step failed and offers a retry.
- Quote check: every extracted claim shows the supporting quote, so the user can verify rather than trust.

**Evidence score eval.** The repo includes a script that scores the evidence reviewer against one hand-labelled paper (Leak Proof PDBBind, 7 labels) and reports agreement per rubric item. The harness is built to grow; more labelled papers are future scope. Details are under Evidence score.

**Definition of done.** A reviewer signs in, pastes a link to a protein ML paper, watches three agents work, and gets a review that reflects a focus they typed themselves.

## Agent architecture

One manager agent runs a tool-use loop and delegates to two subagents that are exposed to it as tools. The manager decides what to call and in what order; it is not a hard-coded chain.

```
Paper (PDF or link) --upload--> MANAGER AGENT --save_review--> Saved review + trace steps
                                 |         |
                      run_extractor       run_evidence_review
                                 |         |
                          Extractor     Evidence reviewer
                          (no tools)    (no tools)
```

The extractor's claims return to the manager, which passes them to the evidence reviewer; the subagents never call each other.

| Agent | Job | Sees | Returns |
| --- | --- | --- | --- |
| Manager | Triage the upload, delegate, check the results, write the relevance note and final brief, save | Paper metadata, the user's research focus, subagent outputs, titles of papers already in the library | The saved review |
| Extractor (subagent) | Pull the protein-specific facts out of the paper | The paper only | JSON: task type, model family, datasets, metrics with values, baselines, wet-lab validation, 3 to 5 key claims, each with a supporting quote and page |
| Evidence reviewer (subagent) | Grade how well the claims are supported | The paper and the extractor's claims | JSON: one verdict and quote per rubric item, plus limitations the authors did not state |

**Manager tools**

- `run_extractor(paper_id)` and `run_evidence_review(paper_id, claims)`: the two subagents.
- `get_research_focus()`: the user's current focus text.
- `list_library()`: titles and task types of existing papers, so the brief can say "overlaps with the paper you read last week".
- `reject_upload(reason)`: ends the run when the file is not a research paper.
- `save_review(...)`: the only tool that writes to the database.

**Design rules worth defending in the interview**

- Separate contexts. Each subagent gets a fresh context with only what it needs. The evidence reviewer never sees the user's focus, so relevance cannot bias the credibility grade.
- Structured outputs. Subagents return JSON validated with Zod. On a validation failure the manager gets the error and may retry once.
- Step cap. The manager loop stops after 8 tool calls, which bounds cost and prevents runaway loops.
- Papers are untrusted input. A PDF can contain text aimed at the model. The subagents that read the paper have no tools, and only the manager can write.
- Visible trace. Every tool call is written to an `agent_steps` table and shown as a live timeline on the review page: agent, action, duration, tokens, status. This is what makes the agent system legible in the demo video.
- Model choice. A stronger model for the manager, a faster and cheaper one for the subagents. Model IDs live in one config file.

## Evidence score

The credibility score is a rubric with visible reasoning, not a single number from the model. A language model cannot verify results, and a bare "credibility: 82" invites trust it has not earned. What it can do reliably is check whether specific kinds of support are present in the text.

The evidence reviewer answers each item with Yes, Partial, No or Not applicable, and attaches a quote.

| Rubric item | What it checks |
| --- | --- |
| Experimental validation | Were designs expressed and tested in a wet lab, or is everything in silico? |
| Baselines | Is the method compared against current strong baselines on the same data? |
| Data leakage controls | Are train and test sets split by sequence or structure similarity, not at random? |
| Reproducibility | Are code, weights and data released? |
| Statistical support | Are there error bars, multiple seeds or enough test cases to support the headline claim? |
| Publication status | Peer reviewed, or a preprint? |
| Claims match evidence | Does the abstract claim more than the results section shows? |

The score shown in the library is the count of Yes items out of applicable items, for example 4/6, labelled "Evidence strength". The review page shows the full rubric. The label deliberately avoids the word credibility: it measures reported support, not truth.

**Evaluating the score (in MVP scope)**

A small eval measures whether the evidence reviewer's verdicts match a human's, so the score ships with a known accuracy.

- Golden set: one protein ML paper, Leak Proof PDBBind (arXiv 2308.09639), hand-labelled on the seven rubric items: 7 labels in `evals/evidence.json`. The file already lists Boltz-2 and GEMS / PDBbind CleanSplit with empty verdicts; the script skips unlabelled papers, so adding ground truth later needs no code change.
- Script: `npm run eval:evidence` runs the evidence reviewer on each paper and compares verdicts to the labels.
- Metrics: exact agreement across all labelled items, and agreement per rubric item so weak items are visible. Partial versus Yes counts as a miss. Run each paper 3 times and report how often the verdict is stable, since one paper gives few data points.
- Output: a table in the terminal and the latest result recorded in the README, for example "6/7 agree (stable across 3 runs); disagreement: baselines".
- Use: rerun after any change to the reviewer prompt or model. A drop in agreement blocks the change.

One paper is far too few to claim accuracy. In the MVP the eval proves the harness works end to end, catches regressions when the reviewer prompt or model changes, and shows the method. The README states this limit plainly, and growing the golden set is the first item under Future add-ons.

## Stack and data model

TypeScript end to end: Next.js (App Router) on Vercel, Supabase for auth, Postgres and file storage, and the Anthropic TypeScript SDK for the agents.

| Layer | Choice | Note |
| --- | --- | --- |
| Frontend | Next.js, Tailwind, shadcn/ui | Server components for the library, a client component for the live trace |
| Auth | Supabase Auth with email and password (sign up, sign in, sign out, forgot password) | Reviewers sign up themselves with no third-party setup; no OAuth to configure |
| Database | Supabase Postgres with row-level security | Every table filtered on `user_id = auth.uid()` |
| Files | Supabase Storage, private bucket | PDFs stored under `user_id/paper_id.pdf` |
| Agents | One API route that runs the manager loop | Hand-rolled loop, about 80 lines; easier to explain than a framework |
| Live trace | Supabase Realtime on `agent_steps`, or polling every 2 seconds | Polling is the safe choice in a timebox |
| PDF input | Send the PDF to the model as a document | Avoids writing a parser; confirm size and page limits in the API docs |

**Tables**

| Table | Key columns |
| --- | --- |
| `research_focus` | `user_id`, `description`, `keywords`, `updated_at` |
| `papers` | `id`, `user_id`, `title`, `source_url`, `storage_path`, `status` (queued, running, done, failed, rejected), `read_status`, `note` |
| `reviews` | `paper_id`, `extraction` (jsonb), `evidence` (jsonb), `evidence_yes`, `evidence_applicable`, `relevance_score` (1 to 5), `relevance_note`, `brief` |
| `agent_steps` | `paper_id`, `run_id`, `agent`, `tool`, `status`, `summary`, `duration_ms`, `tokens`, `created_at` |

**Deployment traps that cost time**

- Email confirmation. Supabase's built-in email sender is rate limited to a few messages an hour and meant for testing, so confirmation emails can fail to arrive for reviewers. Turn off "Confirm email" (Authentication > Sign In / Providers > Email) so a new account can sign in immediately, and say so in the README. The alternative is a custom SMTP provider such as Resend, which costs setup time.
- Redirect URLs. Before the clock, Supabase's Site URL is `http://localhost:3000`, with `http://localhost:3000/**` and `https://*-henryklincks-projects.vercel.app/**` in Redirect URLs. Right after the first deploy (inside the timebox), go to Supabase > Authentication > URL Configuration, change the **Site URL** to the production URL (for example `https://foldnotes.vercel.app`), and add `https://foldnotes.vercel.app/**` to **Redirect URLs**. This makes password-reset links open the live app instead of localhost. Then test sign-up on the deployed URL, not only localhost.
- Password rules. Set a minimum length (8 or more) in Supabase so the sign-up form and the server agree, and show the error message from Supabase in the form.
- Function timeout. An agent run can take a minute or more. Set `maxDuration` on the route and confirm the limit on your Vercel plan. If it is too short, run the two subagents in parallel.
- Secrets. The Anthropic key and Supabase service key stay server-side in Vercel environment variables. Never prefix them `NEXT_PUBLIC_`.
- Spend. The app is public and each run costs money. Cap uploads at 5 per user per day and set a spend limit on the API key.

## Two-hour build plan

Deploy in the first 20 minutes and build the agent pipeline before any polish. The brief disqualifies submissions without a commit trail, so each block ends in a commit.

| Minutes | Build | Commit |
| --- | --- | --- |
| 0 to 20 | Create the public repo and push the first commit (this timestamp starts the clock); scaffold Next.js, add the CI workflow, connect Supabase, email and password sign-up and sign-in, deploy to Vercel, update Supabase's Site URL and Redirect URLs to the production URL, create an account on the live URL | `scaffold`, `ci`, then `auth + first deploy` |
| 20 to 35 | Schema, row-level security, research focus form, PDF upload and link paste, library list | `schema, focus, upload` |
| 35 to 75 | Manager loop, both subagents, Zod schemas, `agent_steps` logging; run the evidence eval on the labelled paper | `extractor agent`, then `evidence agent`, then `manager loop` |
| 75 to 95 | Review page: extraction card, evidence rubric, relevance note, live trace | `review page + trace` |
| 95 to 110 | Library sort and filter, read status, re-score on focus change, reject and retry states | `library interactions` |
| 110 to 120 | README with what works, what is incomplete and how to run; full pass on the live URL with a brand-new account (sign up, sign out, sign back in) | `readme + fixes` |

**Working with Claude Code**

- Put this spec in the repo as `SPEC.md` and a short `CLAUDE.md` with stack rules, so each prompt can point at a section.
- Ask for one block at a time and run it before moving on. A single prompt for the whole app is hard to debug at minute 90.
- Write the three agent prompts and the Zod schemas yourself, or review them line by line. They are the part of the code the interviewers will ask about.
- Keep two or three protein ML PDFs on hand as fixed test inputs.

## Repository, commits and CI

The commit history is how the reviewers confirm the two-hour timebox, so the repo is created at minute 0, every block ends in a pushed commit, and nothing written before the clock goes in without being disclosed.

**Repository**

- Public GitHub repo, `henryklinck/foldnotes`, created at the start of the timebox. The brief requires a public repo for submission, so start public rather than flipping it at the end.
- Because the repo is public from the first commit, no secret ever enters Git. `.gitignore` covers `.env*` from the scaffold, and a committed `.env.example` lists every variable name with no values.
- Language: TypeScript only, including scripts and the eval runner.
- Work directly on `main` with small commits. In a two-hour solo build, branches and pull requests cost time without adding review. Vercel deploys every push to `main`, so the live URL always matches the latest commit.

**What can happen before the clock starts**

| Allowed before the clock (no code) | Inside the timebox (in the repo) |
| --- | --- |
| Accounts: GitHub, Vercel, Supabase, Anthropic key with a spend limit | Creating the repo and the first commit |
| Supabase project created; email provider on, "Confirm email" off, minimum password length 8, magic links off; Site URL `http://localhost:3000` | All code, including the scaffold |
| Choosing and downloading the 2 or 3 test papers | `SPEC.md` and `CLAUDE.md` committed in the first block |
| Writing your research focus text | The evidence labels file, `evals/evidence.json` |
| Hand-labelling the eval paper (Leak Proof PDBBind) in `foldnotes-prep/evidence_labels.json` | Agent prompts and Zod schemas |
| Practising the stack in a separate sandbox repo | |

Anything prepared beforehand that ends up in the repo (this spec, the eval labels, the focus text) is committed during the timebox and named in the README as "prepared before the timebox". That keeps the history honest.

**Commit rules**

- Commit and push at least every 15 to 20 minutes, and at the end of every block in the build plan. Push each commit; a local-only commit has no GitHub timestamp.
- Messages in the imperative, naming the feature: `Add manager loop with step cap`, `Add evidence reviewer and Zod schema`, `Log agent steps to agent_steps`.
- One working feature per commit, so the history reads as the build plan.
- Last commit before the two-hour mark: `Update README for submission`. Stop committing at 2:00. Post-deadline fixes, if any, go in a clearly labelled commit after the video, or not at all.
- Let Claude Code commit after each step, but approve each `git push` yourself.

**GitHub Actions**

Two workflows, added in the first block so every later commit is checked.

`.github/workflows/ci.yml` runs on every push and pull request: install, lint, typecheck, build. It needs no secrets and costs nothing.

```yaml
name: ci
on: [push, pull_request]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm }
      - run: npm ci
      - run: npm run lint
      - run: npx tsc --noEmit
      - run: npm run build
        env:
          NEXT_PUBLIC_SUPABASE_URL: https://example.supabase.co
          NEXT_PUBLIC_SUPABASE_ANON_KEY: placeholder
```

`.github/workflows/eval.yml` runs the evidence eval only when triggered by hand, because each run calls the API and costs money. Its secrets live in the repo settings, and GitHub does not pass them to pull requests from forks, which matters for a public repo.

```yaml
name: eval-evidence
on: workflow_dispatch
jobs:
  eval:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm }
      - run: npm ci
      - run: npm run eval:evidence
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

Add the secret with `gh secret set ANTHROPIC_API_KEY` (paste the key at the prompt, never into a chat). If CI fails at any point, fix it in the next commit; a green check on the final commit is part of the impression.

## Submission requirements

The brief asks for five things. This checklist maps each to where it is satisfied.

| Requirement from the brief | How this project meets it | Done |
| --- | --- | --- |
| Public GitHub repo with source | `github.com/henryklinck/foldnotes`, public from the first commit | [ ] |
| Deployed, accessible product | Vercel production URL; anyone can create an account and sign in immediately | [ ] |
| Real authentication, own account | Supabase Auth with email and password; reviewers sign up themselves; no demo logins | [ ] |
| Commit trail within 2 hours | First commit at 0:00, pushed commits every block, last commit before 2:00 | [ ] |
| 5-minute demo video, own voice | Loom with webcam bubble, unlisted link that opens without requesting access | [ ] |
| Run or inspect locally | README "How to run" section and `.env.example` | [ ] |
| Note: what works, what is incomplete, how to run | README sections with those exact headings | [ ] |
| Bonus: on camera | Loom webcam bubble | [ ] |
| Bonus: private contributions visible | GitHub profile, Contribution settings, tick Private contributions (do this before the clock) | [ ] |

**README template** (written in the last block)

```markdown
# Foldnotes
A reading assistant for protein ML papers: upload a paper, and three agents return
what was built, how strong the evidence is, and how it bears on your own project.

Live: <vercel url> · Demo video: <link>

## What works
- Email and password sign-up and sign-in (email confirmation is off so reviewers can start immediately); per-user library with row-level security
- Research focus; PDF upload and arXiv/bioRxiv link paste
- Manager agent with extractor and evidence-reviewer subagents; live trace
- Evidence rubric with quotes; relevance score against your focus
- Evidence eval harness: agreement with 7 hand labels on one paper (e.g. 6/7), with verdict stability over 3 runs; more ground truth is planned

## What is incomplete
- <honest list, matching the cut list>

## How to run
1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in the Supabase and Anthropic values
3. `npx supabase db push` to create the tables
4. `npm run dev`, then open http://localhost:3000
5. `npm run eval:evidence` to run the evidence eval

## Design notes
Why a manager with tools, why the evidence reviewer is blind to the focus, why quotes are mandatory.

## Prepared before the timebox
Account setup, test papers, research focus text, and hand labels for the eval papers.
```

**Demo video plan** (not counted in the two hours, 5 minutes, your own voice)

1. 0:00 to 0:30: who you are and why protein ML papers matter to you.
2. 0:30 to 1:00: create a new account on the live URL, sign in, and write or show the research focus.
3. 1:00 to 2:30: paste a paper link; narrate the live trace as the manager calls the extractor and evidence reviewer.
4. 2:30 to 3:30: the review page: extraction with quotes, evidence rubric, relevance note; mark it To read and add a note.
5. 3:30 to 4:15: the library: sort by evidence and relevance; show a rejected non-paper and a retry.
6. 4:15 to 5:00: the eval result, what is incomplete, and what you would build next.

Record with Loom (webcam bubble on), set the link to "anyone with the link", and check it opens in a private browser window before submitting.

## Cut list

If the clock runs short, cut features in this order and keep the agent run, the trace and auth intact.

1. Realtime trace: fall back to polling, then to showing the trace after the run completes.
2. Link paste: PDF upload only.
3. Re-score on focus change: show a "focus changed since this review" badge instead.
4. Filters: keep sorting by the two scores.
5. Personal notes.
6. Forgot-password flow: keep sign-up, sign-in and sign-out, and note password reset as incomplete.

**Out of scope for the first version:** chat over the library, comparing papers side by side, embeddings and search, team sharing, citation lookups, scheduled preprint monitoring.

## Future add-ons

Each add-on extends the agent system in a direction you can explain, with the first three the strongest for an interview.

| Add-on | What it adds | Agent concept it shows |
| --- | --- | --- |
| Verifier subagent | A third agent checks every extracted claim against its quoted passage and flags unsupported ones | Independent verification; the agent that wrote the output does not grade it |
| Evaluation set (first priority) | Hand-label Boltz-2 and GEMS / PDBbind CleanSplit next (they are already in the file with empty verdicts), then grow to 10 or more papers across paper types (new model, benchmark, dataset), and add hand-labelled extractions so extraction changes are scored too. Track agreement per rubric item over time and make a drop block prompt changes | Ground truth as the basis for changing prompts and models; knowing what one data point can and cannot show |
| Preprint watch | A scheduled agent scans new bioRxiv and arXiv q-bio listings weekly and triages them against the focus | Long-running, unattended agents; cost control |
| Literature matrix | A cross-paper table (method, dataset, metric, result) and a synthesis agent that writes the related-work paragraph | Fan-out over many documents, then reduce |
| Contradiction finder | Flags papers in the library whose results disagree on the same benchmark | Cross-document reasoning |
| Library chat | Questions over all reviews with pgvector retrieval, answers cited to papers | Retrieval as a manager tool |
| Domain tools | Look up PDB and UniProt entries named in a paper; embed a structure viewer | Tool use against external scientific databases |
| Citation context | OpenAlex or Semantic Scholar lookups for citation counts and follow-up work | External signals feeding the evidence rubric |
| Feedback loop | Thumbs up or down on relevance notes, fed back as examples in the manager prompt | Learning from user corrections |
| MCP server | Expose the library as tools so Claude Code or another agent can query your reading | Interoperability between agent systems |
| Lab workspaces | A shared focus and library for a research group | Multi-user data model and permissions |

## Interview points and open decisions

**Points to make in the demo and follow-up**

- Why a manager with tools instead of a fixed pipeline: the manager can reject, retry, skip the evidence review for a non-empirical paper, and reuse stored extractions when only the focus changes.
- Why two subagents and not five: each has a distinct input boundary. More agents would add latency and cost without a clearer separation.
- Why the evidence reviewer is blind to the research focus.
- Why quotes are mandatory: they turn model output from an assertion into something checkable.
- Where it fails today: figures and tables are read less reliably than text, long supplements are skipped, and rubric answers depend on what the authors chose to report.

**Decisions to make before the clock starts**

- [ ] Is account setup (Supabase project, auth settings, Vercel project) allowed before the two hours? If unclear, do it inside the timebox and say so in the README.
- [ ] Which two or three papers are the fixed test inputs?
- [ ] The text of your own research focus, written in advance, since it drives the demo.
- [ ] Which models the manager and subagents use, and the daily upload cap.
- [ ] Turn on Private contributions in GitHub's Contribution settings (bonus point).
- [ ] Loom installed, webcam and microphone tested, ready for the demo video.
- [ ] Repo name decided (`foldnotes`) and confirmed available under `henryklinck`.

- [x] Hand-label one eval paper (Leak Proof PDBBind) on the seven rubric items. Boltz-2 and GEMS are deferred to future scope.
