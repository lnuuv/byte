-- BTEC AI — profiles, curriculum, documents, segments, chunks

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Teacher profile (1:1 with auth.users). Role kept for future student/admin accounts.
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text check (char_length(display_name) <= 120),
  institution   text check (char_length(institution) <= 200),
  role          text not null default 'teacher' check (role in ('teacher', 'admin')),
  ui_language   text not null default 'ar' check (ui_language in ('ar', 'en')),
  ai_language   text not null default 'auto' check (ai_language in ('auto', 'ar', 'en')),
  preferences   jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Curriculum structure. Rows with owner_id NULL are shared seed data (read-only to teachers).
create table public.subjects (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name_en     text not null,
  name_ar     text not null,
  created_at  timestamptz not null default now()
);

create table public.units (
  id             uuid primary key default gen_random_uuid(),
  subject_id     uuid not null references public.subjects (id) on delete restrict,
  owner_id       uuid references auth.users (id) on delete cascade,
  unit_number    int not null check (unit_number between 1 and 999),
  title_en       text,
  title_ar       text,
  level          text not null default 'L3',
  qualification  text,
  source_note    text,
  created_at     timestamptz not null default now(),
  constraint units_unique_per_owner unique nulls not distinct (subject_id, unit_number, owner_id),
  constraint units_has_title check (coalesce(title_en, title_ar) is not null)
);
create index units_subject_idx on public.units (subject_id);
create index units_owner_idx on public.units (owner_id);

-- Every uploaded file. Domain tables (assignments, submissions, detections) reference it.
create table public.documents (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  purpose            public.doc_purpose not null,
  title              text not null check (char_length(title) between 1 and 300),
  description        text check (char_length(description) <= 2000),
  doc_type           public.doc_type not null,
  authority          public.doc_authority not null,
  subject_id         uuid references public.subjects (id) on delete set null,
  unit_id            uuid references public.units (id) on delete set null,
  academic_level     text check (char_length(academic_level) <= 100),
  language           text check (language in ('ar', 'en', 'mixed', 'unknown')),
  original_filename  text not null,
  storage_path       text not null unique,
  mime_type          text not null,
  file_size          bigint not null check (file_size > 0),
  sha256             text not null,
  page_count         int,
  page_source        public.page_source not null default 'none',
  segment_count      int not null default 0,
  chunk_count        int not null default 0,
  image_count        int not null default 0,
  status             public.doc_status not null default 'pending',
  status_detail      text,
  error_message      text,
  in_knowledge_base  boolean not null default false,
  extraction_notes   jsonb not null default '[]'::jsonb,
  metadata           jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint documents_id_owner_key unique (id, owner_id),
  -- Student work is never part of the general knowledge base.
  constraint documents_student_work_private check (
    not (in_knowledge_base and (purpose in ('submission', 'detection') or authority = 'student'))
  )
);
create index documents_owner_purpose_idx on public.documents (owner_id, purpose, created_at desc);
create index documents_owner_kb_idx on public.documents (owner_id) where in_knowledge_base;
create index documents_unit_idx on public.documents (unit_id);
create index documents_subject_idx on public.documents (subject_id);
create trigger documents_updated_at before update on public.documents
  for each row execute function public.set_updated_at();

-- Paragraph-level units with stable locations. Evidence references point here.
create table public.document_segments (
  id            bigint generated always as identity primary key,
  document_id   uuid not null,
  owner_id      uuid not null,
  seq           int not null,
  page_number   int,
  page_end      int,
  para_in_page  int,
  para_index    int not null,
  heading       text,
  kind          text not null default 'paragraph'
                check (kind in ('heading', 'paragraph', 'list_item', 'table_row', 'caption', 'image')),
  text          text not null,
  char_count    int not null,
  constraint document_segments_doc_fk foreign key (document_id, owner_id)
    references public.documents (id, owner_id) on delete cascade,
  constraint document_segments_id_owner_key unique (id, owner_id),
  constraint document_segments_seq_key unique (document_id, seq)
);
create index document_segments_page_idx on public.document_segments (document_id, page_number);
create index document_segments_owner_idx on public.document_segments (owner_id);

-- Retrieval chunks (RAG). search_text holds Arabic/English-normalised text for keyword search.
create table public.document_chunks (
  id               bigint generated always as identity primary key,
  document_id      uuid not null,
  owner_id         uuid not null,
  seq              int not null,
  page_start       int,
  page_end         int,
  heading          text,
  segment_start    int not null,
  segment_end      int not null,
  content          text not null,
  search_text      text not null,
  fts              tsvector generated always as (to_tsvector('simple', search_text)) stored,
  embedding        extensions.vector(768),
  embedding_model  text,
  token_estimate   int not null default 0,
  created_at       timestamptz not null default now(),
  constraint document_chunks_doc_fk foreign key (document_id, owner_id)
    references public.documents (id, owner_id) on delete cascade,
  constraint document_chunks_seq_key unique (document_id, seq)
);
create index document_chunks_owner_idx on public.document_chunks (owner_id);
create index document_chunks_fts_idx on public.document_chunks using gin (fts);
create index document_chunks_embedding_idx on public.document_chunks
  using hnsw (embedding extensions.vector_cosine_ops) with (m = 16, ef_construction = 64);
