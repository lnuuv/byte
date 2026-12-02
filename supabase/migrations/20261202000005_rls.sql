-- BTEC AI — Row Level Security. Every teacher sees only their own rows.
-- `(select auth.uid())` is evaluated once per statement (initplan) for performance.

alter table public.profiles            enable row level security;
alter table public.subjects            enable row level security;
alter table public.units               enable row level security;
alter table public.documents           enable row level security;
alter table public.document_segments   enable row level security;
alter table public.document_chunks     enable row level security;
alter table public.assignments         enable row level security;
alter table public.assessment_criteria enable row level security;
alter table public.teaching_materials  enable row level security;
alter table public.students            enable row level security;
alter table public.submissions         enable row level security;
alter table public.assessments         enable row level security;
alter table public.criterion_results   enable row level security;
alter table public.evidence_items      enable row level security;
alter table public.assessment_events   enable row level security;
alter table public.conversations       enable row level security;
alter table public.messages            enable row level security;
alter table public.ai_jobs             enable row level security;
alter table public.ai_usage            enable row level security;
alter table public.detection_analyses  enable row level security;

-- Profiles: read/update own (rows are created by the auth trigger).
create policy profiles_select_own on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()) and role = 'teacher');

-- Shared curriculum: readable by any signed-in teacher; custom units are private to their owner.
create policy subjects_read on public.subjects for select to authenticated using (true);
create policy units_read on public.units for select to authenticated
  using (owner_id is null or owner_id = (select auth.uid()));
create policy units_insert_own on public.units for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy units_update_own on public.units for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy units_delete_own on public.units for delete to authenticated
  using (owner_id = (select auth.uid()));

-- Owner-scoped tables: one policy per command for clarity.
do $$
declare t text;
begin
  foreach t in array array[
    'documents', 'document_segments', 'document_chunks', 'assignments', 'assessment_criteria',
    'teaching_materials', 'students', 'submissions', 'assessments', 'criterion_results',
    'evidence_items', 'conversations', 'messages', 'ai_jobs', 'detection_analyses'
  ] loop
    execute format('create policy %I on public.%I for select to authenticated using (owner_id = (select auth.uid()))', t || '_select_own', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (owner_id = (select auth.uid()))', t || '_insert_own', t);
    execute format('create policy %I on public.%I for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))', t || '_update_own', t);
    execute format('create policy %I on public.%I for delete to authenticated using (owner_id = (select auth.uid()))', t || '_delete_own', t);
  end loop;
end $$;

-- Append-only tables: history and usage records cannot be edited or deleted by clients.
create policy assessment_events_select_own on public.assessment_events for select to authenticated
  using (owner_id = (select auth.uid()));
create policy assessment_events_insert_own on public.assessment_events for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy ai_usage_select_own on public.ai_usage for select to authenticated
  using (owner_id = (select auth.uid()));
create policy ai_usage_insert_own on public.ai_usage for insert to authenticated
  with check (owner_id = (select auth.uid()));

-- The anon role gets nothing: no policies target it. Remove default table privileges as defence in depth.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
