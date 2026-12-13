-- Foldnotes schema: research focus, papers, reviews, agent steps.
-- Every table has row-level security filtered on user_id = auth.uid().
-- Reviews and agent steps are written only by the server (service role),
-- so signed-in users get read access to their own rows and nothing else.

create table public.research_focus (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  description text not null check (char_length(description) between 1 and 4000),
  keywords text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table public.papers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 500),
  source_url text,
  storage_path text,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'done', 'failed', 'rejected')),
  read_status text not null default 'to_read'
    check (read_status in ('to_read', 'read', 'skip')),
  note text,
  created_at timestamptz not null default now(),
  -- A paper comes from an uploaded PDF or a pasted link (or both).
  check (source_url is not null or storage_path is not null)
);
create index papers_user_created_idx on public.papers (user_id, created_at desc);

create table public.reviews (
  paper_id uuid primary key references public.papers (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  extraction jsonb,
  evidence jsonb,
  evidence_yes int,
  evidence_applicable int,
  relevance_score int check (relevance_score between 1 and 5),
  relevance_note text,
  brief text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index reviews_user_idx on public.reviews (user_id);

create table public.agent_steps (
  id bigint generated always as identity primary key,
  paper_id uuid not null references public.papers (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  run_id uuid not null,
  agent text not null,
  tool text,
  status text not null,
  summary text,
  duration_ms int,
  tokens int,
  created_at timestamptz not null default now()
);
create index agent_steps_paper_idx on public.agent_steps (paper_id, created_at);
create index agent_steps_user_idx on public.agent_steps (user_id);

alter table public.research_focus enable row level security;
alter table public.papers enable row level security;
alter table public.reviews enable row level security;
alter table public.agent_steps enable row level security;

-- research_focus: a user reads and writes only their own row.
create policy "research_focus_select_own" on public.research_focus
  for select to authenticated using (user_id = (select auth.uid()));
create policy "research_focus_insert_own" on public.research_focus
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "research_focus_update_own" on public.research_focus
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- papers: a user reads, adds and updates only their own papers.
-- No delete policy: rows also count towards the daily upload cap.
create policy "papers_select_own" on public.papers
  for select to authenticated using (user_id = (select auth.uid()));
create policy "papers_insert_own" on public.papers
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "papers_update_own" on public.papers
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- reviews and agent_steps: read-only for the owner; the server writes them.
create policy "reviews_select_own" on public.reviews
  for select to authenticated using (user_id = (select auth.uid()));
create policy "agent_steps_select_own" on public.agent_steps
  for select to authenticated using (user_id = (select auth.uid()));

-- Table privileges, stated explicitly so they do not depend on project defaults.
revoke all on public.research_focus, public.papers, public.reviews, public.agent_steps
  from anon, authenticated;
grant select, insert, update on public.research_focus, public.papers to authenticated;
grant select on public.reviews, public.agent_steps to authenticated;
grant all on public.research_focus, public.papers, public.reviews, public.agent_steps
  to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Private bucket for PDFs, stored as <user_id>/<paper_id>.pdf.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('papers', 'papers', false, 20971520, array['application/pdf'])
on conflict (id) do nothing;

create policy "papers_bucket_select_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'papers' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "papers_bucket_insert_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'papers' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "papers_bucket_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'papers' and (storage.foldername(name))[1] = (select auth.uid())::text);
