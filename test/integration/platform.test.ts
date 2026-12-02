import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';

const env = (k: string) => process.env[k] ?? '';
const BASE = env('IT_BASE_URL');
const enabled = Boolean(BASE && env('IT_SUPABASE_URL') && env('IT_EMAIL_A') && env('IT_EMAIL_B'));
const d = enabled ? describe : describe.skip;

async function signIn(email: string) {
  const res = await fetch(`${env('IT_SUPABASE_URL')}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: env('IT_SUPABASE_KEY'), 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: env('IT_PASSWORD') }),
  });
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new Error(`sign-in failed for ${email}`);
  return body.access_token;
}

function api(token: string) {
  return async (path: string, init: { method?: string; json?: unknown; form?: FormData } = {}) => {
    const res = await fetch(`${BASE}/api${path}`, {
      method: init.method ?? (init.json || init.form ? 'POST' : 'GET'),
      headers: { authorization: `Bearer ${token}`, ...(init.json ? { 'content-type': 'application/json' } : {}) },
      body: init.form ?? (init.json ? JSON.stringify(init.json) : undefined),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

/** Synthetic brief (no copyrighted fixtures in the repo): scenario + a criteria table. */
function briefDocx() {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const p = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
  const row = (a: string, b: string) => `<w:tr><w:tc>${p(a)}</w:tc><w:tc>${p(b)}</w:tc></w:tr>`;
  const body = p('موجز واجب BTEC') + p('السيناريو: تعمل فني دعم في شركة صغيرة وطُلب منك تقرير عن احتياجات الدعم.') +
    `<w:tbl>${row('12/A.P1', 'شرح الغرض وطبيعة ممارسات العمل الآمنة المطلوبة في إطار دعم وإدارة أنظمة تكنولوجيا المعلومات المختلفة.')}${row('12/A.M1', 'المقارنة بين احتياجات وخصائص الدعم والإدارة لأنظمة تكنولوجيا المعلومات المختلفة.')}${row('12/A.D1', 'تقييم احتياجات وخصائص الدعم لأنظمة تكنولوجيا المعلومات المختلفة.')}</w:tbl>`;
  return zipSync({ 'word/document.xml': strToU8(`<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`) });
}
function reportDocx() {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const paras = ['مقدمة التقرير', 'ممارسات العمل الآمنة تحمي الموظفين والبيانات، مثل فصل الكهرباء قبل فتح الحاسوب واستخدام سوار مضاد للكهرباء الساكنة.', 'تختلف احتياجات الدعم بين شركة صغيرة وشركة كبيرة من حيث عدد المستخدمين ومستوى مهاراتهم.']
    .map((t) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`).join('');
  return zipSync({ 'word/document.xml': strToU8(`<?xml version="1.0"?><w:document ${W}><w:body>${paras}</w:body></w:document>`) });
}
const file = (bytes: Uint8Array, _name: string) => new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }) as Blob & { name?: string };

async function waitJob(call: ReturnType<typeof api>, jobId: string, timeoutMs = 240_000) {
  const t0 = Date.now();
  for (;;) {
    const r = await call(`/jobs/${jobId}`);
    if (['succeeded', 'failed', 'interrupted'].includes(r.body.status)) return r.body;
    if (Date.now() - t0 > timeoutMs) throw new Error('job timeout');
    await new Promise((res) => setTimeout(res, 1500));
  }
}

d('live platform (two teachers)', () => {
  let A: ReturnType<typeof api>;
  let B: ReturnType<typeof api>;
  let assignmentId = '';
  let assessmentId = '';
  let submissionId = '';

  beforeAll(async () => {
    A = api(await signIn(env('IT_EMAIL_A')));
    B = api(await signIn(env('IT_EMAIL_B')));
  });

  afterAll(async () => {
    if (submissionId) await A(`/submissions/${submissionId}`, { method: 'DELETE' });
    if (assignmentId) await A(`/assignments/${assignmentId}`, { method: 'DELETE' });
  });

  it('rejects unauthenticated API access', async () => {
    const r = await fetch(`${BASE}/api/meta`);
    expect(r.status).toBe(401);
  });

  it('creates an assignment from a brief and processes the brief', async () => {
    const fd = new FormData();
    fd.append('title', 'IT: Unit 12 support (integration test)');
    fd.append('brief', file(briefDocx(), 'brief.docx'), 'brief.docx');
    const r = await A('/assignments', { form: fd });
    expect(r.status).toBe(201);
    assignmentId = r.body.assignment.id;
    const job = await waitJob(A, r.body.briefJobId);
    expect(job.status).toBe('succeeded');
  });

  it('extracts criteria deterministically from the brief table (with source locations)', async () => {
    const run = await A(`/assignments/${assignmentId}/analyze`, { method: 'POST' });
    expect(run.status).toBe(202);
    const job = await waitJob(A, run.body.jobId);
    const detail = await A(`/assignments/${assignmentId}`);
    const codes = detail.body.criteria.map((c: { code: string }) => c.code);
    expect(codes).toEqual(['12/A.P1', '12/A.M1', '12/A.D1']);
    expect(detail.body.criteria.every((c: { origin: string; verification: string; source_location: string }) => c.origin === 'brief_extracted' && c.verification === 'unverified' && c.source_location)).toBe(true);
    // The AI step either succeeded, or failed with an explicit AI error code (never a fake success).
    if (job.status === 'failed') expect(job.error.code).toMatch(/^ai_/);
    else expect(detail.body.status).toBe('analyzed');
  });

  it('isolates teachers: B cannot read, list or modify A’s assignment', async () => {
    expect((await B(`/assignments/${assignmentId}`)).status).toBe(404);
    expect((await B('/assignments')).body.some((a: { id: string }) => a.id === assignmentId)).toBe(false);
    const inject = await B(`/assignments/${assignmentId}/criteria`, { json: { code: '12/A.P9', description: 'Injected by another teacher' } });
    expect([400, 403, 404]).toContain(inject.status);
    const after = await A(`/assignments/${assignmentId}`);
    expect(after.body.criteria.some((c: { code: string }) => c.code === '12/A.P9')).toBe(false);
  });

  it('accepts a student report privately and creates a draft assessment', async () => {
    const fd = new FormData();
    fd.append('assignmentId', assignmentId);
    fd.append('newStudentName', 'Integration Student');
    fd.append('file', file(reportDocx(), 'report.docx'), 'report.docx');
    const r = await A('/submissions', { form: fd });
    expect(r.status).toBe(201);
    assessmentId = r.body.assessmentId;
    submissionId = r.body.submissionId;
    expect((await waitJob(A, r.body.jobId)).status).toBe('succeeded');
    const doc = await A(`/documents/${r.body.documentId}`);
    expect(doc.body.purpose).toBe('submission');
    expect(doc.body.in_knowledge_base).toBe(false);
    expect((await B(`/assessments/${assessmentId}`)).status).toBe(404);
    expect((await B(`/documents/${r.body.documentId}/segments`)).body).toEqual([]);
  });

  it('runs the assessment, or reports AI unavailability honestly', async () => {
    const run = await A(`/assessments/${assessmentId}/run`, { method: 'POST' });
    expect(run.status).toBe(202);
    const job = await waitJob(A, run.body.jobId);
    const detail = await A(`/assessments/${assessmentId}`);
    if (job.status === 'failed') {
      expect(job.error.code).toMatch(/^ai_/);
      expect(detail.body.criteria.every((c: { result: unknown }) => c.result === null)).toBe(true);
    } else {
      expect(detail.body.status).toBe('ready_for_review');
      for (const c of detail.body.criteria) {
        expect(['achieved', 'not_achieved', 'needs_review']).toContain(c.result.ai_status);
        // Evidence rule: "achieved" always has at least one verified quote.
        if (c.result.ai_status === 'achieved') expect(c.result.evidence.some((e: { verified: boolean }) => e.verified)).toBe(true);
      }
    }
  });
});
