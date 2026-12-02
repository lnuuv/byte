// Dev utility: run the extraction pipeline on a local file and print a summary.
// Usage: npx tsx scripts/extract-sample.ts <file> [segmentsToShow]
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
process.env.SUPABASE_URL ??= 'https://example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'sb_publishable_placeholder_for_local_cli';
const { detectFileKind, extractDocument, toStoredSegments } = await import('../src/server/documents/extract.js');
const { chunkSegments } = await import('../src/server/documents/chunker.js');
const file = process.argv[2]!;
const show = Number(process.argv[3] ?? 12);
const bytes = new Uint8Array(readFileSync(file));
const t0 = Date.now();
const kind = detectFileKind(bytes, basename(file));
const res = await extractDocument(bytes, kind);
const segs = toStoredSegments(res.segments);
const chunks = chunkSegments(segs);
console.log(JSON.stringify({ kind, ms: Date.now() - t0, pages: res.pageCount, pageSource: res.pageSource, images: res.imageCount, segments: segs.length, chunks: chunks.length, notes: res.notes, rssMB: Math.round(process.memoryUsage().rss / 1e6) }));
const from = Number(process.argv[4] ?? 0);
for (const s of segs.slice(from, from + show)) console.log(`#${s.seq} p${s.page_number ?? '-'}¶${s.para_in_page ?? '-'} [${s.kind}] ${s.heading ? '{' + s.heading.slice(0, 30) + '} ' : ''}${s.text.slice(0, 160)}`);
