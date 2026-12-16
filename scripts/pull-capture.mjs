// Pull the live Capture record (with the room's and Helix's edits) from private Blob into a local file, so the next
// hand edit starts from what is live. The file lives outside this public repository (Projects/gss-govcon/capture).
//   node --env-file=.env.local scripts/pull-capture.mjs <path-to-govcon.json>
import fs from 'node:fs';
import { get } from '@vercel/blob';

const file = process.argv[2];
if (!file) throw new Error('usage: pull-capture.mjs <govcon.json>');
const cur = await get('capture/govcon.json', { access: 'private', useCache: false });
if (!cur || cur.statusCode !== 200 || !cur.stream) throw new Error('no live capture record');
const rec = JSON.parse(await new Response(cur.stream).text());
if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
fs.writeFileSync(file, JSON.stringify(rec, null, 2));
console.log(`pulled capture/govcon.json rev ${rec.rev ?? 0} (${rec.readiness.length} readiness, ${(rec.history ?? []).length} changes, updated ${rec.updated}) -> ${file}`);
