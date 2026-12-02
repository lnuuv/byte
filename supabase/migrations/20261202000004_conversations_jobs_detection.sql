-- BTEC AI — conversations, background jobs, AI usage, AI-content detection

create table public.conversations (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind           public.conversation_kind not null,
  assessment_id  uuid,
  assignment_id  uuid,
  title          text not null default '' check (char_length(title) <= 300),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint conversations_id_owner_key unique (id, owner_id),
  constraint conversations_assessment_fk foreign key (assessment_id, owner_id)
    references public.assessments (id, owner_id) on delete cascade,
  constraint conversations_assignment_fk foreign key (assignment_id, owner_id)
    references public.assignments (id, owner_id) on delete set null (assignment_id),
  -- Keep the two agents' contexts separate.
  constraint conversations_kind_context check (
    (kind = 'assessment_discussion' and assessment_id is not null)
    or (kind = 'teaching_assistant' and assessment_id is null)
  )
);
create index conversations_owner_idx on public.conversations (owner_id, kind, updated_at desc);
create index conversations_assessment_idx on public.conversations (assessment_id);
create index conversations_assignment_idx on public.conversations (assignment_id);
create trigger conversations_updated_at before update on public.conversations
  for each row execute function public.set_updated_at();

create table public.messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null,
  owner_id         uuid not null default auth.uid(),
  role             public.message_role not null,
  content          text not null check (char_length(content) <= 100000),
  citations        jsonb not null default '[]'::jsonb,
  tool_trace       jsonb not null default '[]'::jsonb,
  mode             text,
  model            text,
  usage            jsonb,
  created_at       timestamptz not null default now(),
  constraint messages_conversation_fk foreign key (conversation_id, owner_id)
    references public.conversations (id, owner_id) on delete cascade
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);
create index messages_owner_idx on public.messages (owner_id);

alter table public.assessment_events
  add constraint assessment_events_message_fk foreign key (message_id)
  references public.messages (id) on delete set null;
create index assessment_events_message_idx on public.assessment_events (message_id);

-- Background jobs run by the API process on behalf of the signed-in teacher.
create table public.ai_jobs (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind          public.job_kind not null,
  target_id     uuid not null,
  status        public.job_status not null default 'queued',
  stage         text,
  progress      int not null default 0 check (progress between 0 and 100),
  error         text,
  result        jsonb,
  heartbeat_at  timestamptz,
  started_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz not null default now()
);
create index ai_jobs_owner_idx on public.ai_jobs (owner_id, created_at desc);
create index ai_jobs_target_idx on public.ai_jobs (target_id, created_at desc);

-- Token / call accounting per provider and feature.
create table public.ai_usage (
  id             bigint generated always as identity primary key,
  owner_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  provider       text not null,
  model          text not null,
  feature        text not null,
  input_tokens   int,
  output_tokens  int,
  total_tokens   int,
  latency_ms     int,
  success        boolean not null,
  created_at     timestamptz not null default now()
);
create index ai_usage_owner_idx on public.ai_usage (owner_id, created_at desc);

-- AI-content detection results. raw_response is preserved verbatim for auditing.
create table public.detection_analyses (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title              text not null check (char_length(title) between 1 and 300),
  source             text not null check (source in ('text', 'document', 'submission')),
  submission_id      uuid,
  document_id        uuid,
  input_text         text not null,
  language           text,
  language_source    text check (language_source in ('auto', 'teacher')),
  word_count         int not null,
  char_count         int not null,
  provider           text not null,
  provider_model     text,
  status             public.detection_status not null default 'queued',
  classification     public.detection_class,
  ai_score           real check (ai_score between 0 and 1),
  human_score        real check (human_score between 0 and 1),
  mixed_score        real check (mixed_score between 0 and 1),
  confidence_label   text,
  result             jsonb,
  raw_response       jsonb,
  warnings           jsonb not null default '[]'::jsonb,
  explanation        text,
  explanation_model  text,
  error              text,
  created_at         timestamptz not null default now(),
  completed_at       timestamptz,
  constraint detection_submission_fk foreign key (submission_id, owner_id)
    references public.submissions (id, owner_id) on delete set null (submission_id),
  constraint detection_document_fk foreign key (document_id, owner_id)
    references public.documents (id, owner_id) on delete set null (document_id)
);
create index detection_owner_idx on public.detection_analyses (owner_id, created_at desc);
create index detection_submission_idx on public.detection_analyses (submission_id);
create index detection_document_idx on public.detection_analyses (document_id);
