// Dev utility: run deterministic criteria extraction on a local brief.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
process.env.SUPABASE_URL ??= 'https://example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'sb_publishable_placeholder_for_local_cli';
const { detectFileKind, extractDocument, toStoredSegments } = await import('../src/server/documents/extract.js');
const { extractCriteriaFromSegments } = await import('../src/server/modules/assignments/criteria.js');
for (const file of process.argv.slice(2)) {
  const bytes = new Uint8Array(readFileSync(file));
  const res = await extractDocument(bytes, detectFileKind(bytes, basename(file)));
  const segs = toStoredSegments(res.segments).map((s) => ({ ...s, id: s.seq }));
  const crit = extractCriteriaFromSegments(segs as never);
  console.log(`== ${basename(file)}: ${crit.length} criteria`);
  for (const c of crit) console.log(`  ${c.code.padEnd(9)} ${c.band.padEnd(11)} ${c.sourceLocation.padEnd(18)} ${c.description.slice(0, 70)}`);
}
