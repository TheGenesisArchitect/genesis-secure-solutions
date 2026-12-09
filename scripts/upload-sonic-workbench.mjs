// Upload Sonic Mastery workbench snapshots (built outside this public repo by mission-control sonic_workbench.py) to
// private Blob: missioncontrol/sonicworkbench/<slug>.json + index.json. Shape-checked; skips nothing silently.
// usage: node --env-file=<platform>/.env.local scripts/upload-sonic-workbench.mjs <dir with index.json and <slug>.json>
import fs from 'node:fs';
import path from 'node:path';
import { put } from '@vercel/blob';

const [dir] = process.argv.slice(2);
if (!dir || !process.env.BLOB_READ_WRITE_TOKEN) { console.error('usage: upload-sonic-workbench.mjs <dir> (needs BLOB_READ_WRITE_TOKEN)'); process.exit(1); }
const SLUG = /^[a-z0-9][a-z0-9-]{2,39}$/;
const opts = { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 };
const idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
if (idx.schema !== 'sonic.workbench.index/1' || !Array.isArray(idx.productions)) { console.error('not a workbench index'); process.exit(1); }
for (const p of idx.productions) {
  if (!SLUG.test(p.slug)) { console.error(`bad slug ${p.slug}`); process.exit(1); }
  const f = path.join(dir, `${p.slug}.json`); const body = fs.readFileSync(f); const doc = JSON.parse(body.toString('utf8'));
  if (doc.schema !== 'sonic.workbench/1' || doc.project_id !== p.slug || doc.tenant_id !== 'genovus' || !Array.isArray(doc.versions)) { console.error(`${f}: not a workbench for ${p.slug}`); process.exit(1); }
  if (doc.versions.some((v) => v.csi !== null)) { console.error(`${f}: CSI must stay null until a human scores`); process.exit(1); }
  await put(`missioncontrol/sonicworkbench/${p.slug}.json`, body, opts);
  console.log(`missioncontrol/sonicworkbench/${p.slug}.json <- ${doc.generated_at} | ${doc.versions.length} versions, ${doc.events.length} events, ${Math.round(body.length / 1024)} KB`);
}
await put('missioncontrol/sonicworkbench/index.json', JSON.stringify(idx), opts);
console.log(`missioncontrol/sonicworkbench/index.json <- ${idx.productions.length} production(s)`);
