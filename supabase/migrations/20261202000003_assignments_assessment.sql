-- BTEC AI — assignments, criteria, teaching materials, students, submissions, assessments

create table public.assignments (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title              text not null check (char_length(title) between 1 and 300),
  subject_id         uuid references public.subjects (id) on delete set null,
  unit_id            uuid references public.units (id) on delete set null,
  academic_level     text check (char_length(academic_level) <= 100),
  brief_document_id  uuid,
  status             text not null default 'draft'
                     check (status in ('draft', 'analyzing', 'analyzed', 'failed')),
  scenario           text,
  analysis           jsonb,
  analysis_model     text,
  analysis_sources   jsonb not null default '[]'::jsonb,
  analyzed_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint assignments_id_owner_key unique (id, owner_id),
  constraint assignments_brief_fk foreign key (brief_document_id, owner_id)
    references public.documents (id, owner_id) on delete set null (brief_document_id)
);
create index assignments_owner_idx on public.assignments (owner_id, created_at desc);
create index assignments_unit_idx on public.assignments (unit_id);
create index assignments_brief_idx on public.assignments (brief_document_id);
create trigger assignments_updated_at before update on public.assignments
  for each row execute function public.set_updated_at();

-- Criteria are configurable per assignment and always carry provenance + verification state.
create table public.assessment_criteria (
  id                   uuid primary key default gen_random_uuid(),
  assignment_id        uuid not null,
  owner_id             uuid not null default auth.uid(),
  code                 text not null check (char_length(code) between 1 and 40),
  band                 public.criterion_band not null,
  learning_aim         text check (char_length(learning_aim) <= 20),
  description          text not null check (char_length(description) between 1 and 4000),
  sort_order           int not null default 0,
  origin               public.criterion_origin not null,
  verification         public.criterion_verification not null default 'unverified',
  source_document_id   uuid,
  source_location      text,
  explanation          jsonb,
  explanation_model    text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint assessment_criteria_id_owner_key unique (id, owner_id),
  constraint assessment_criteria_code_key unique (assignment_id, code),
  constraint assessment_criteria_assignment_fk foreign key (assignment_id, owner_id)
    references public.assignments (id, owner_id) on delete cascade,
  constraint assessment_criteria_source_fk foreign key (source_document_id, owner_id)
    references public.documents (id, owner_id) on delete set null (source_document_id)
);
create index assessment_criteria_owner_idx on public.assessment_criteria (owner_id);
create index assessment_criteria_source_idx on public.assessment_criteria (source_document_id);
create trigger assessment_criteria_updated_at before update on public.assessment_criteria
  for each row execute function public.set_updated_at();

create table public.teaching_materials (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  assignment_id     uuid,
  criterion_id      uuid,
  kind              public.material_kind not null,
  title             text not null check (char_length(title) between 1 and 300),
  language          text not null default 'ar' check (language in ('ar', 'en')),
  content           jsonb not null,
  sources           jsonb not null default '[]'::jsonb,
  model             text,
  created_at        timestamptz not null default now(),
  constraint teaching_materials_assignment_fk foreign key (assignment_id, owner_id)
    references public.assignments (id, owner_id) on delete cascade,
  constraint teaching_materials_criterion_fk foreign key (criterion_id, owner_id)
    references public.assessment_criteria (id, owner_id) on delete set null (criterion_id)
);
create index teaching_materials_owner_idx on public.teaching_materials (owner_id, created_at desc);
create index teaching_materials_assignment_idx on public.teaching_materials (assignment_id);
create index teaching_materials_criterion_idx on public.teaching_materials (criterion_id);

-- Students are records owned by a teacher. user_id is reserved for future student accounts.
create table public.students (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  display_name  text not null check (char_length(display_name) between 1 and 200),
  student_ref   text check (char_length(student_ref) <= 60),
  class_group   text check (char_length(class_group) <= 60),
  user_id       uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint students_id_owner_key unique (id, owner_id),
  constraint students_ref_key unique (owner_id, student_ref)
);
create index students_owner_idx on public.students (owner_id, display_name);
create index students_user_idx on public.students (user_id);

create table public.submissions (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  assignment_id  uuid not null,
  student_id     uuid not null,
  document_id    uuid not null,
  attempt        int not null default 1 check (attempt between 1 and 3),
  submitted_on   date,
  created_at     timestamptz not null default now(),
  constraint submissions_id_owner_key unique (id, owner_id),
  constraint submissions_assignment_fk foreign key (assignment_id, owner_id)
    references public.assignments (id, owner_id) on delete cascade,
  constraint submissions_student_fk foreign key (student_id, owner_id)
    references public.students (id, owner_id) on delete cascade,
  constraint submissions_document_fk foreign key (document_id, owner_id)
    references public.documents (id, owner_id) on delete cascade
);
create index submissions_owner_idx on public.submissions (owner_id, created_at desc);
create index submissions_assignment_idx on public.submissions (assignment_id);
create index submissions_student_idx on public.submissions (student_id);
create index submissions_document_idx on public.submissions (document_id);

create table public.assessments (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  submission_id      uuid not null,
  status             public.assessment_status not null default 'draft',
  summary            text,
  ai_model           text,
  report_strategy    text check (report_strategy in ('full_context', 'retrieval')),
  criteria_snapshot  jsonb not null default '[]'::jsonb,
  limitations        jsonb not null default '[]'::jsonb,
  final_grade        text check (final_grade in ('U', 'P', 'M', 'D', 'N/S')),
  teacher_feedback   text check (char_length(teacher_feedback) <= 8000),
  approved_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint assessments_id_owner_key unique (id, owner_id),
  constraint assessments_submission_key unique (submission_id),
  constraint assessments_submission_fk foreign key (submission_id, owner_id)
    references public.submissions (id, owner_id) on delete cascade,
  constraint assessments_approval_consistent check ((status = 'approved') = (approved_at is not null))
);
create index assessments_owner_status_idx on public.assessments (owner_id, status, updated_at desc);
create trigger assessments_updated_at before update on public.assessments
  for each row execute function public.set_updated_at();

create table public.criterion_results (
  id                     uuid primary key default gen_random_uuid(),
  assessment_id          uuid not null,
  criterion_id           uuid not null,
  owner_id               uuid not null default auth.uid(),
  ai_status              public.criterion_status not null,
  ai_confidence          text check (ai_confidence in ('high', 'medium', 'low')),
  requirement            text,
  reasoning              text,
  requirement_breakdown  jsonb not null default '[]'::jsonb,
  missing_elements       jsonb not null default '[]'::jsonb,
  suggested_action       text,
  teacher_status         public.criterion_status,
  teacher_note           text check (char_length(teacher_note) <= 4000),
  final_status           public.criterion_status generated always as (coalesce(teacher_status, ai_status)) stored,
  revision               int not null default 1,
  last_changed_by        text not null default 'ai' check (last_changed_by in ('ai', 'teacher')),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint criterion_results_id_owner_key unique (id, owner_id),
  constraint criterion_results_unique unique (assessment_id, criterion_id),
  constraint criterion_results_assessment_fk foreign key (assessment_id, owner_id)
    references public.assessments (id, owner_id) on delete cascade,
  constraint criterion_results_criterion_fk foreign key (criterion_id, owner_id)
    references public.assessment_criteria (id, owner_id) on delete cascade
);
create index criterion_results_owner_idx on public.criterion_results (owner_id);
create index criterion_results_criterion_idx on public.criterion_results (criterion_id);
create trigger criterion_results_updated_at before update on public.criterion_results
  for each row execute function public.set_updated_at();

-- Evidence always points to a stored segment; quote verification is done server-side.
create table public.evidence_items (
  id                   uuid primary key default gen_random_uuid(),
  criterion_result_id  uuid not null,
  owner_id             uuid not null default auth.uid(),
  segment_id           bigint,
  page_number          int,
  page_end             int,
  para_index           int,
  para_in_page         int,
  quote                text not null check (char_length(quote) <= 4000),
  stance               public.evidence_stance not null,
  explanation          text,
  verified             boolean not null default false,
  match_score          real,
  revision             int not null default 1,
  active               boolean not null default true,
  created_at           timestamptz not null default now(),
  constraint evidence_items_result_fk foreign key (criterion_result_id, owner_id)
    references public.criterion_results (id, owner_id) on delete cascade,
  constraint evidence_items_segment_fk foreign key (segment_id, owner_id)
    references public.document_segments (id, owner_id) on delete set null (segment_id)
);
create index evidence_items_result_idx on public.evidence_items (criterion_result_id) where active;
create index evidence_items_owner_idx on public.evidence_items (owner_id);
create index evidence_items_segment_idx on public.evidence_items (segment_id);

-- Append-only history of every assessment decision change (AI or teacher).
create table public.assessment_events (
  id                   bigint generated always as identity primary key,
  assessment_id        uuid not null,
  criterion_result_id  uuid,
  owner_id             uuid not null default auth.uid(),
  actor                text not null check (actor in ('ai', 'teacher', 'system')),
  event_type           text not null check (event_type in (
                         'ai_assessed', 'ai_revised', 'ai_upheld', 'teacher_override', 'teacher_cleared_override',
                         'teacher_note', 'approved', 'reopened', 'reassessed')),
  from_status          public.criterion_status,
  to_status            public.criterion_status,
  rationale            text,
  message_id           uuid,
  created_at           timestamptz not null default now(),
  constraint assessment_events_assessment_fk foreign key (assessment_id, owner_id)
    references public.assessments (id, owner_id) on delete cascade,
  constraint assessment_events_result_fk foreign key (criterion_result_id, owner_id)
    references public.criterion_results (id, owner_id) on delete cascade
);
create index assessment_events_assessment_idx on public.assessment_events (assessment_id, created_at);
create index assessment_events_owner_idx on public.assessment_events (owner_id);
create index assessment_events_result_idx on public.assessment_events (criterion_result_id);
