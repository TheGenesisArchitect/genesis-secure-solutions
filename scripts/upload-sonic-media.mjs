// Upload the Sound Suite listening media (built outside this public repo by mission-control sonic_media.py) to PRIVATE
// Vercel Blob, then delete the local temporary encodes. One file at a time; idempotent (a blob that already exists with
// the same size is skipped). Prints blob paths and sizes only: never a token, never the contents of a sealed file.
//   <stage>/plan.json      [{blob, local, type, sha256, bytes, delete_after}]
//   <stage>/manifest.json  sonic.media/1 -> missioncontrol/media/<slug>/manifest.json (what the console's media route allows)
//   <stage>/sealed.json    blind file hashes per set -> missioncontrol/blindkey/<slug>/<set>/media.json (revealed after scoring)
// Allowed destinations: missioncontrol/media/<slug>/..., missioncontrol/blindkey/<slug>/<set>/..., missioncontrol/sonicforge/audio/<ID>.mp3
// usage: node --env-file=<platform>/.env.local scripts/upload-sonic-media.mjs <stage dir> [--force] [--keep]
import fs from 'node:fs';
import path from 'node:path';
import { head, put } from '@vercel/blob';

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--'));
const force = args.includes('--force'), keep = args.includes('--keep');
if (!dir || !process.env.BLOB_READ_WRITE_TOKEN) { console.error('usage: upload-sonic-media.mjs <stage dir> [--force] [--keep] (needs BLOB_READ_WRITE_TOKEN)'); process.exit(1); }
const SLUG = /^[a-z0-9][a-z0-9-]{2,39}$/;
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));
const slug = manifest.production;
if (manifest.schema !== 'sonic.media/1' || !SLUG.test(slug ?? '')) { console.error('not a sonic.media/1 manifest'); process.exit(1); }
const esc = slug.replace(/[-]/g, '\\-');
const OK = [new RegExp(`^missioncontrol/media/${esc}/[A-Za-z0-9._/-]+$`), new RegExp(`^missioncontrol/blindkey/${esc}/[a-z0-9-]+/[a-z_]+\\.json$`), /^missioncontrol\/sonicforge\/audio\/[A-Z0-9]{3,8}\.mp3$/];
// the manifest must never point into the sealed prefix
if (JSON.stringify(manifest).includes('blindkey')) { console.error('manifest mentions the sealed prefix; refusing'); process.exit(1); }

const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
let up = 0, skipped = 0, bytes = 0;
for (const f of plan) {
  if (!OK.some((r) => r.test(f.blob)) || f.blob.includes('..')) { console.error(`refusing destination ${f.blob}`); process.exit(1); }
  if (!fs.existsSync(f.local)) { console.error(`missing local file for ${f.blob}`); process.exitCode = 1; continue; }
  const size = fs.statSync(f.local).size;
  const have = force ? null : await head(f.blob).catch(() => null);
  if (have && have.size === size) { skipped++; console.log(`= ${f.blob} (${mb(size)}, already there)`); }
  else {
    await put(f.blob, fs.createReadStream(f.local), { access: 'private', contentType: f.type, addRandomSuffix: false, allowOverwrite: true, multipart: size > 8e6, cacheControlMaxAge: 0 });
    up++; bytes += size; console.log(`+ ${f.blob} (${mb(size)})`);
  }
}
const json = { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 };
const sealedPath = path.join(dir, 'sealed.json');
if (fs.existsSync(sealedPath)) {
  const sealed = JSON.parse(fs.readFileSync(sealedPath, 'utf8'));
  for (const [set, body] of Object.entries(sealed)) {
    if (!/^[a-z0-9-]{2,40}$/.test(set)) { console.error(`bad set id ${set}`); process.exit(1); }
    await put(`missioncontrol/blindkey/${slug}/${set}/media.json`, JSON.stringify(body), json);
    console.log(`+ missioncontrol/blindkey/${slug}/${set}/media.json (sealed)`);
  }
}
await put(`missioncontrol/media/${slug}/manifest.json`, JSON.stringify(manifest), json);
console.log(`+ missioncontrol/media/${slug}/manifest.json (${manifest.items.length} versions, ${manifest.takes.length} takes, ${manifest.blind.length} blind set(s))`);
if (!keep && !process.exitCode) {
  let freed = 0;
  for (const f of plan.filter((x) => x.delete_after && fs.existsSync(x.local))) { freed += fs.statSync(f.local).size; fs.unlinkSync(f.local); }
  console.log(`local temporary encodes deleted (${mb(freed)})`);
}
console.log(`done: ${up} uploaded (${mb(bytes)}), ${skipped} already there`);
