// Upload the Sound Laboratory (GEN-SONIC-LAB-019 v1.1) to PRIVATE Vercel Blob: every file lab.json lists, the sealed
// blind keys, then lab.json itself (last, so the console never lists a file that is not there yet).
//   <dir>/lab.json                 sonic.lab/1 -> missioncontrol/media/sound-lab/lab.json
//   <dir>/<path>                   each drill file and blind letter -> missioncontrol/media/sound-lab/<path>
//   <dir>/_sealed/<set>/key.json   -> missioncontrol/blindkey/sound-lab/<set>/key.json (never listed; read after scoring)
// Every listed drill file's sha256 is verified against lab.json BEFORE upload (a mismatch stops the run). Idempotent: a
// blob already there with the same size is skipped. Prints blob paths and sizes only: never a token, never a key's contents.
// usage: node --env-file=C:/Users/mrbee/Projects/genesis-secure-solutions/.env.local scripts/upload-sound-lab.mjs <dir> [--force] [--dry-run]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { head, put } from '@vercel/blob';

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--'));
const force = args.includes('--force'), dry = args.includes('--dry-run');
if (!dir || (!dry && !process.env.BLOB_READ_WRITE_TOKEN)) { console.error('usage: upload-sound-lab.mjs <dir> [--force] [--dry-run] (needs BLOB_READ_WRITE_TOKEN)'); process.exit(1); }
const lab = JSON.parse(fs.readFileSync(path.join(dir, 'lab.json'), 'utf8'));
if (lab.schema !== 'sonic.lab/1' || lab.lab !== 'sound-lab' || lab.tenant_id !== 'genovus') { console.error('not a sonic.lab/1 manifest for sound-lab'); process.exit(1); }
const text = JSON.stringify(lab);
if (text.includes('blindkey')) { console.error('lab.json mentions the sealed prefix; refusing'); process.exit(1); }
if (/"(csi[a-z_]*|weights|index)"\s*:/i.test(text)) { console.error('lab.json carries CSI/weights/index; lab drills are competency-only; refusing'); process.exit(1); }
if ((lab.drills ?? []).some((d) => d.scores !== null)) { console.error('a drill carries scores; scores come only from human review; refusing'); process.exit(1); }
const FILE = /^(?:drills\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(?:m4a|mp4)|blind\/[a-z0-9][a-z0-9-]{1,39}\/[A-Z]\.m4a)$/;
const SET = /^[a-z0-9][a-z0-9-]{1,39}$/;

const files = [];
for (const d of lab.drills ?? []) for (const f of d.files ?? []) files.push({ rel: f.path, type: f.type, sha256: f.sha256 });
for (const b of lab.blind ?? []) for (const L of b.letters ?? []) files.push({ rel: b.files[L], type: 'audio/mp4', sha256: null });
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const mb = (n) => `${(n / 1e6).toFixed(2)} MB`;
let bad = 0;
for (const f of files) {
  if (!FILE.test(f.rel ?? '') || f.rel.includes('..')) { console.error(`refusing path ${f.rel}`); process.exit(1); }
  const local = path.join(dir, f.rel);
  if (!fs.existsSync(local)) { console.error(`missing local file ${f.rel}`); bad++; continue; }
  if (f.sha256 && sha(local) !== f.sha256) { console.error(`sha256 mismatch ${f.rel}`); bad++; }
}
const sealedDir = path.join(dir, '_sealed');
const keys = fs.existsSync(sealedDir) ? fs.readdirSync(sealedDir).filter((s) => fs.existsSync(path.join(sealedDir, s, 'key.json'))) : [];
for (const s of keys) if (!SET.test(s) || !(lab.blind ?? []).some((b) => b.set_id === s)) { console.error(`sealed key for unknown set ${s}`); bad++; }
for (const b of lab.blind ?? []) if (!keys.includes(b.set_id)) console.log(`! blind set ${b.set_id} has no sealed key in _sealed/${b.set_id}/key.json`);
if (bad) { console.error(`${bad} problem(s); nothing uploaded`); process.exit(1); }
if (dry) { console.log(`dry run OK: ${files.length} media file(s), ${keys.length} sealed key(s), lab.json`); process.exit(0); }

let up = 0, skipped = 0, bytes = 0;
for (const f of files) {
  const local = path.join(dir, f.rel), blob = `missioncontrol/media/sound-lab/${f.rel}`;
  const size = fs.statSync(local).size;
  const have = force ? null : await head(blob).catch(() => null);
  if (have && have.size === size) { skipped++; console.log(`= ${blob} (${mb(size)}, already there)`); continue; }
  await put(blob, fs.createReadStream(local), { access: 'private', contentType: f.type, addRandomSuffix: false, allowOverwrite: true, multipart: size > 8e6, cacheControlMaxAge: 0 });
  up++; bytes += size; console.log(`+ ${blob} (${mb(size)})`);
}
const json = { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 };
for (const s of keys) {
  await put(`missioncontrol/blindkey/sound-lab/${s}/key.json`, fs.readFileSync(path.join(sealedDir, s, 'key.json'), 'utf8'), json);
  console.log(`+ missioncontrol/blindkey/sound-lab/${s}/key.json (sealed)`);
}
await put('missioncontrol/media/sound-lab/lab.json', text, json);
console.log(`+ missioncontrol/media/sound-lab/lab.json (${lab.references?.length ?? 0} reference card(s), ${lab.drills?.length ?? 0} drill(s), ${lab.blind?.length ?? 0} blind set(s))`);
console.log(`done: ${up} uploaded (${mb(bytes)}), ${skipped} already there`);
