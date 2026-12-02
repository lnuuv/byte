# Architecture

## Request path and authorization

1. The browser signs in with Supabase Auth (email/password, PKCE) and keeps the session.
2. Every API request carries the teacher's access token. `src/server/auth.ts` verifies it with
   `auth.getClaims()` (asymmetric JWT signing keys via JWKS), caches the result briefly, applies the
   optional `ACCESS_ALLOWLIST`, and creates a per-request Supabase client **bound to that token**.
3. All database and storage operations run as the teacher. Postgres RLS policies
   (`owner_id = auth.uid()`) on every table, plus owner-scoped storage policies, enforce isolation.
   The server holds no service-role key, so a server bug cannot bypass RLS.
4. Composite foreign keys `(parent_id, owner_id) → parent(id, owner_id)` guarantee that a row can
   only reference the same teacher's parent rows (verified by the integration tests).
5. Approved assessments are locked by a trigger; changes require an audited reopen.

## Background jobs

`src/server/jobs.ts` runs long work (document ingestion, assignment analysis, material
generation, assessment, detection) in the API process with bounded concurrency
(`JOB_CONCURRENCY`). Each job has a row in `ai_jobs` with stage, progress and a heartbeat every
15 s. The client polls `/api/jobs/:id`. If the process restarts, the stale heartbeat makes the
API report the job as `interrupted` so the teacher can restart it — nothing pretends to finish.
Jobs run with the teacher's token; the client refreshes the session before starting long work.

## Documents

| Format | Extraction | Locations |
|---|---|---|
| PDF | pdf-lib (image count, Arabic ligature repair) → PDF.js text items → lines → column detection → paragraphs/headings, running headers removed | Exact page + paragraph-on-page |
| DOCX | Own parser (fflate + fast-xml-parser): paragraphs, styles, lists, tables, text boxes, images, tracked changes | Word's `lastRenderedPageBreak` markers, accepted only if consistent with Word's page count; otherwise global paragraph numbers |
| TXT / MD | Blank-line paragraphs, Markdown headings | Paragraph numbers |

Segments (paragraph-level, with locations) are stored in `document_segments`; retrieval chunks
(~1,100 chars, heading-bounded, page ranges) in `document_chunks` with 768-dim embeddings and a
normalised Arabic/English `search_text` indexed by `tsvector`. See
[`arabic-pdf-extraction.md`](arabic-pdf-extraction.md).

## Retrieval

`match_chunks` (SQL, `SECURITY INVOKER`) fuses HNSW cosine similarity and `ts_rank_cd` keyword
ranking with Reciprocal Rank Fusion, filtered by document set, document types, unit, and
"knowledge base only". If query embedding fails, search silently degrades to keyword-only and the
response says so.

## Assessment engine

For each criterion (concurrency 3): system prompt with the fairness rules → the full report with
numbered, located segments first (shared prefix, cache-friendly) → assignment context → the focus
criterion and its explanation. Output is validated against a zod schema. Every quote is verified
against stored text (`modules/assessment/evidence.ts`); the server, not the model, attaches page and
paragraph. "Achieved" without a verified supporting quote becomes "needs review". Results, evidence
and an `assessment_events` entry are written per criterion; re-runs create new revisions.

## Agents

* **Discussion agent** (`modules/discussion/agent.ts`): tools to read the overview and criterion
  results, read the report by page/paragraph, search the report and knowledge base, revise or uphold
  a criterion (with verified evidence), and read/run AI-content detection. Revisions are audited
  with a link to the triggering message.
* **Teaching assistant** (`modules/assistant/agent.ts`): knowledge-base search with citations,
  assignment lookup, detection lookup/run on pasted text. No access to student reports.

Both stream over Server-Sent Events with tool-progress events.

## Detection module

Independent service (`modules/detection/`) with a provider interface. Results are normalised into a
provider-neutral shape that records which fields are provider-reported and which are derived; the
raw provider response is stored verbatim. The AI can only explain stored results. See
[`detection.md`](detection.md).
