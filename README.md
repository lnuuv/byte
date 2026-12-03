# BTEC AI — Intelligent Teaching & Assessment Platform

An Arabic-first academic companion for **BTEC Information Technology teachers** (Pearson BTEC
International Level 3 IT). It helps teachers understand assignment briefs, prepare their teaching,
and assess student reports **criterion by criterion, on verifiable evidence** — while the teacher
always keeps the final decision.

> **The AI suggests. The teacher decides.** Every assessment conclusion is tied to quotes from the
> student's report whose existence is verified by the server; page and paragraph locations come from
> the database, never from the model.

## Features

| Module | What it does |
|---|---|
| **Knowledge base** | Upload specifications, textbooks, briefs, guidance and materials (PDF, DOCX, TXT, MD). Text is extracted page by page (with an exact fix for Arabic PDF ligatures), chunked, embedded and searchable (semantic + keyword). Every source carries an authority label (official / published / institutional / teacher / historical). |
| **Assignment intelligence** | Criteria are extracted **deterministically** from the brief's criteria table (codes like `12/A.P1`), with their exact location; the AI explains each criterion in practical language, links it to textbook passages, and produces a full analysis (scenario, tasks, P/M/D requirements, concepts, misunderstandings, dependencies, information gaps). Criteria stay marked *unverified* until the teacher confirms them against the official specification. |
| **Teaching preparation** | Lesson plans, explanations, practical examples, mind maps, activities, discussion questions, quizzes, revision material, presentation outlines and criterion guidance — structured, printable, with sources. |
| **Smart assessment** | Each criterion is evaluated independently against the full report (or retrieved passages for very long reports). Results: *Achieved / Not achieved / Needs teacher review*, with requirement breakdown, quoted evidence (verified or flagged), missing elements and suggested action. An "achieved" verdict without a verified quote is automatically downgraded to *needs review*. Teacher overrides, comments, approval (locked in the database) and reopening are all audited. Printable assessment record. |
| **Assessment discussion agent** | Chat about one assessment. The agent re-reads the page/paragraph the teacher points to, searches the report, consults the knowledge base, and revises a decision only with verified evidence — recording every revision or re-check in the history. |
| **AI teaching assistant** | General academic assistant with knowledge-base retrieval and citations, rich mind-map and quiz rendering. Deliberately separate: it cannot see student reports. |
| **AI content detector** | Independent detection service (Sapling and GPTZero adapters; self-hosted detector adapter), sentence- and paragraph-level results, raw provider response stored for audit, history, export, and an optional explanation by the AI that only reads stored results. Never presented as proof. |
| **Reports & history** | Every AI/teacher decision change with rationale, generated materials, detections, AI usage per feature. |

The interface is Arabic (RTL) by default with an English toggle, light/dark themes, responsive
layouts, keyboard-accessible components and reduced-motion support.

## Architecture

```
Browser (React SPA, Arabic/English)
   │  Supabase Auth (session in browser) ── access token ──┐
   ▼                                                         ▼
Node/Express API (Render web service)  ──as the signed-in teacher──►  Supabase
   ├─ documents/   extraction (PDF.js + pdf-lib ligature repair, DOCX parser), chunking      Postgres + pgvector (RLS on every table)
   ├─ retrieval/   hybrid search (HNSW cosine + tsvector, RRF fusion in SQL)                Storage (private bucket, owner-scoped policies)
   ├─ ai/          provider-neutral interface → Gemini adapter (Claude slot), embeddings     Auth (email/password)
   ├─ modules/     assignments · assessment · discussion · assistant · detection
   └─ jobs.ts      in-process background jobs with progress + heartbeat (ai_jobs table)
```

Key decisions (details in [`docs/architecture.md`](docs/architecture.md)):

* **No service-role key on the server.** Every query and storage call carries the teacher's own
  access token, so Postgres **Row Level Security is the authorization boundary**. Composite foreign
  keys `(parent_id, owner_id)` make cross-teacher references impossible at the database level.
* **Provider-independent AI.** Features call `ai/service.ts`; adapters live in `ai/providers/`.
  Structured outputs are defined once as zod schemas, converted per provider. See
  [`docs/ai-providers.md`](docs/ai-providers.md).
* **Evidence-first assessment.** Quotes are verified against stored paragraphs (Arabic-aware
  normalisation, ellipsis support, relocation to the true paragraph if mis-cited).
* **Honest degradation.** Without an AI key, documents are still processed and keyword-searchable;
  AI features report "not configured" instead of producing anything.
* **Untrusted documents.** Uploaded text is wrapped as data in every prompt; embedded instructions
  are never followed. File types are detected from bytes, not names.

## Repository layout

```
src/server      Express API (config, auth, jobs, documents, retrieval, ai, modules, routes)
src/client      React app (design tokens in styles/, i18n/, components/, pages/, landing/)
supabase/migrations   Versioned SQL (schema, RLS, storage, functions, seed)
test/unit       Vitest unit tests (no network)
test/integration Live tests against a running API + Supabase (opt-in)
scripts/        build + local diagnostic utilities
docs/           architecture, AI providers, Arabic PDF extraction, detection, deployment
```

## Local development

Requirements: Node 22.12+, a Supabase project with the migrations applied.

```bash
cp .env.example .env      # fill SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and AI keys if available
npm install
npm run dev               # API on :8080, Vite on :5173 (proxying /api)
```

Other scripts:

```bash
npm run typecheck
npm test                         # unit tests
npm run test:integration         # live tests (see test/integration/README.md)
npm run build && npm start       # production build served by the API
npx tsx scripts/extract-sample.ts <file.pdf|docx> [n]      # inspect extraction output
npx tsx scripts/criteria-sample.ts <brief.docx|pdf>...    # inspect criteria extraction
```

## Database

Apply the files in `supabase/migrations/` in order (Supabase CLI `supabase db push`, or the SQL
editor). They create enums, tables, indexes, RLS policies, the private `documents` storage bucket
with owner-scoped policies, the `match_chunks` hybrid search and `dashboard_stats` functions, the
approved-assessment lock trigger, and the curriculum seed (Units 1, 6, 7, 8, 12).

## Configuration

All configuration is server-side environment variables (see [`.env.example`](.env.example)).
Only the Supabase URL and **publishable** key reach the browser (`/api/public-config`).

| Variable | Purpose |
|---|---|
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Supabase project (publishable key only — never a secret key) |
| `ACCESS_ALLOWLIST` | Comma-separated emails / `@domains` allowed to use the deployment (**recommended**) |
| `AI_PROVIDER` | `gemini` (default) or `claude` (adapter not implemented yet — reports as unavailable) |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_MODEL_LIGHT` | Gemini credentials and models (verified at startup; see logs) |
| `GEMINI_EMBEDDING_MODEL` | Embedding model (768-dim vectors) |
| `DETECTION_PROVIDER` | `gptzero` (default), `sapling` or `aidet` |
| `SAPLING_API_KEY`, `SAPLING_MODEL_VERSION` | Sapling detection (free tier: 50,000 characters/day) |
| `GPTZERO_API_KEY`, `GPTZERO_MODEL_VERSION` | GPTZero detection |
| `AIDET_URL` | Self-hosted ai-text-detector service (English only) |

## Deployment (Render)

`render.yaml` defines one Node web service (`npm ci --include=dev && npm run build`,
`npm start`, health check `/api/health`). See [`docs/deployment.md`](docs/deployment.md) for the
required manual steps (secrets, Supabase Auth URLs, access allowlist).

## Known limitations

* Scanned PDFs (images only) are not OCR'd; the document is reported as having no extractable text.
* Word documents carry reliable page numbers only when Word's own layout markers agree with Word's
  page count; otherwise locations use paragraph numbers (never guessed pages).
* Images inside reports are counted and located but not analysed by the AI; criteria that depend on
  visual/practical evidence are routed to *needs teacher review*.
* AI-content detection on Arabic is weaker: GPTZero does not document its Arabic accuracy, and
  Sapling documents lower recall for Arabic. Results are always presented as probabilistic signals
  with limitations, never as proof.
* Background jobs run inside the web process: a restart interrupts running jobs (they are reported
  as interrupted and can be restarted).
* The Claude adapter is intentionally not implemented yet (see `docs/ai-providers.md`).
