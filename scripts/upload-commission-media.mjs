// Upload a commission's private media to Vercel Blob (private) under commissions/<slug>/, matching the allowlist in
// lib/commissions.ts. The media lives outside this repository (it is private studio IP).
// usage: node --env-file=.env.local scripts/upload-commission-media.mjs mesiah-zion "C:/Users/mrbee/Projects/mesiah-zion/deliverables/platform_media"
// The source folder holds: plates/<P*>.jpg, teaser/<MZ_Teaser_v1.mp4, poster.jpg, keys/T01..T10.jpg>, motion/<probe>.mp4
import fs from 'node:fs';
import path from 'node:path';
import { put } from '@vercel/blob';

const [slug, dir] = process.argv.slice(2);
if (!slug || !dir) { console.error('usage: upload-commission-media.mjs <slug> <folder>'); process.exit(1); }
if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error('BLOB_READ_WRITE_TOKEN is not set (pull it with: vercel env pull .env.local)'); process.exit(1); }
const TYPE = { jpg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4' };
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
let n = 0;
for (const f of walk(dir)) {
  const rel = path.relative(dir, f).split(path.sep).join('/');
  await put(`commissions/${slug}/${rel}`, fs.readFileSync(f), { access: 'private', contentType: TYPE[rel.split('.').pop()] ?? 'application/octet-stream', addRandomSuffix: false, allowOverwrite: true });
  n++; console.log('uploaded', rel);
}
console.log(`${n} files -> commissions/${slug}/ (private)`);
