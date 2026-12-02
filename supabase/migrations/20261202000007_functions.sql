-- BTEC AI — retrieval, dashboard and integrity functions (all SECURITY INVOKER so RLS applies).

-- Hybrid retrieval: semantic (HNSW cosine) + keyword (tsvector) fused with Reciprocal Rank Fusion.
create or replace function public.match_chunks(
  query_embedding      extensions.vector(768),
  query_text           text,
  match_count          int default 8,
  filter_document_ids  uuid[] default null,
  knowledge_only       boolean default true,
  filter_doc_types     public.doc_type[] default null,
  filter_unit_id       uuid default null,
  candidate_count      int default 40
)
returns table (
  chunk_id        bigint,
  document_id     uuid,
  document_title  text,
  doc_type        public.doc_type,
  authority       public.doc_authority,
  page_start      int,
  page_end        int,
  heading         text,
  content         text,
  similarity      double precision,
  keyword_rank    double precision,
  score           double precision
)
language sql stable security invoker
set search_path = public, extensions
as $$
  with eligible as (
    select d.id, d.title, d.doc_type, d.authority
    from public.documents d
    where d.status = 'ready'
      and (filter_document_ids is null or d.id = any (filter_document_ids))
      and (not knowledge_only or d.in_knowledge_base)
      and (filter_doc_types is null or d.doc_type = any (filter_doc_types))
      and (filter_unit_id is null or d.unit_id is null or d.unit_id = filter_unit_id)
  ),
  semantic as (
    select c.id, (c.embedding <=> query_embedding) as dist
    from public.document_chunks c
    where query_embedding is not null
      and c.embedding is not null
      and c.document_id in (select id from eligible)
    order by c.embedding <=> query_embedding
    limit greatest(candidate_count, match_count)
  ),
  semantic_ranked as (
    select id, 1 - dist as sim, row_number() over (order by dist) as rnk from semantic
  ),
  keyword as (
    select c.id, ts_rank_cd(c.fts, q) as kr
    from public.document_chunks c, websearch_to_tsquery('simple', coalesce(query_text, '')) q
    where coalesce(query_text, '') <> ''
      and c.fts @@ q
      and c.document_id in (select id from eligible)
    order by kr desc
    limit greatest(candidate_count, match_count)
  ),
  keyword_ranked as (
    select id, kr, row_number() over (order by kr desc) as rnk from keyword
  ),
  fused as (
    select coalesce(s.id, k.id) as id,
           s.sim, k.kr,
           coalesce(1.0 / (60 + s.rnk), 0) + coalesce(1.0 / (60 + k.rnk), 0) as score
    from semantic_ranked s
    full outer join keyword_ranked k on k.id = s.id
  )
  select c.id, c.document_id, e.title, e.doc_type, e.authority, c.page_start, c.page_end,
         c.heading, c.content, f.sim, f.kr, f.score
  from fused f
  join public.document_chunks c on c.id = f.id
  join eligible e on e.id = c.document_id
  order by f.score desc
  limit match_count;
$$;

-- Dashboard aggregates for the signed-in teacher (RLS restricts every count to own rows).
create or replace function public.dashboard_stats()
returns jsonb
language sql stable security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'knowledge_documents', (select count(*) from public.documents where purpose = 'knowledge'),
    'knowledge_ready',     (select count(*) from public.documents where purpose = 'knowledge' and status = 'ready'),
    'knowledge_processing',(select count(*) from public.documents where status in ('pending', 'extracting', 'embedding')),
    'knowledge_failed',    (select count(*) from public.documents where status = 'failed'),
    'knowledge_chunks',    (select coalesce(sum(chunk_count), 0) from public.documents where in_knowledge_base and status = 'ready'),
    'assignments',         (select count(*) from public.assignments),
    'assignments_analyzed',(select count(*) from public.assignments where status = 'analyzed'),
    'students',            (select count(*) from public.students),
    'submissions',         (select count(*) from public.submissions),
    'assessments_review',  (select count(*) from public.assessments where status = 'ready_for_review'),
    'assessments_running', (select count(*) from public.assessments where status = 'analyzing'),
    'assessments_approved',(select count(*) from public.assessments where status = 'approved'),
    'criteria_unverified', (select count(*) from public.assessment_criteria where verification = 'unverified'),
    'detections',          (select count(*) from public.detection_analyses where status = 'completed'),
    'tokens_30d',          (select coalesce(sum(total_tokens), 0) from public.ai_usage where created_at > now() - interval '30 days')
  );
$$;

-- Approved assessments are locked: results and evidence cannot change until the teacher reopens.
create or replace function public.guard_approved_assessment()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
declare
  v_assessment uuid;
  v_status public.assessment_status;
begin
  if tg_table_name = 'criterion_results' then
    v_assessment := coalesce(new.assessment_id, old.assessment_id);
  else
    select cr.assessment_id into v_assessment
    from public.criterion_results cr
    where cr.id = coalesce(new.criterion_result_id, old.criterion_result_id);
  end if;
  select a.status into v_status from public.assessments a where a.id = v_assessment;
  if v_status = 'approved' then
    raise exception 'assessment_locked: approved assessments must be reopened before changes'
      using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;

create trigger criterion_results_guard before insert or update or delete on public.criterion_results
  for each row execute function public.guard_approved_assessment();
create trigger evidence_items_guard before insert or update or delete on public.evidence_items
  for each row execute function public.guard_approved_assessment();

revoke execute on function public.match_chunks from anon;
revoke execute on function public.dashboard_stats from anon;
