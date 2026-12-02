-- BTEC AI — extensions and enumerated types
create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create type public.doc_purpose as enum ('knowledge', 'assignment_brief', 'submission', 'detection');

create type public.doc_type as enum (
  'specification',          -- official qualification / unit specification
  'assessment_criteria',    -- official assessment criteria / grading guidance
  'textbook',               -- published student / teacher book
  'assignment_brief',
  'teaching_material',      -- teacher-provided learning material
  'assessment_example',     -- previously assessed work (historical, never ground truth)
  'assessment_template',    -- observation records, feedback forms, trackers
  'guidance',               -- institutional guidance (e.g. ministry / centre instructions)
  'student_report',
  'other'
);

-- Who stands behind the content. Drives how the AI labels retrieved information.
create type public.doc_authority as enum ('official', 'published', 'institutional', 'teacher', 'historical', 'student');

create type public.doc_status as enum ('pending', 'extracting', 'embedding', 'ready', 'failed');

-- Where page numbers come from: exact PDF pages, Word's last rendered page breaks (approximate), or none.
create type public.page_source as enum ('pdf', 'word_rendered', 'none');

create type public.criterion_band as enum ('pass', 'merit', 'distinction');
create type public.criterion_origin as enum ('brief_extracted', 'teacher_entered', 'specification');
create type public.criterion_verification as enum ('unverified', 'teacher_confirmed', 'official_verified');
create type public.criterion_status as enum ('achieved', 'not_achieved', 'needs_review');
create type public.evidence_stance as enum ('supports', 'partially_supports', 'contradicts');

create type public.assessment_status as enum ('draft', 'analyzing', 'ready_for_review', 'approved', 'failed');

create type public.job_kind as enum (
  'document_ingest', 'assignment_analysis', 'teaching_material', 'assessment', 'detection'
);
create type public.job_status as enum ('queued', 'running', 'succeeded', 'failed', 'cancelled');

create type public.conversation_kind as enum ('assessment_discussion', 'teaching_assistant');
create type public.message_role as enum ('user', 'assistant', 'system_note');

create type public.material_kind as enum (
  'lesson_plan', 'explanation', 'practical_examples', 'mind_map', 'classroom_activity',
  'discussion_questions', 'quiz', 'revision', 'presentation_outline', 'criterion_guidance'
);

create type public.detection_class as enum ('ai_associated', 'human_associated', 'mixed', 'inconclusive');
create type public.detection_status as enum ('queued', 'running', 'completed', 'failed');
