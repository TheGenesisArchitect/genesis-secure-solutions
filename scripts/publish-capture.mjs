// Publish the Capture room's curated record (readiness, milestones, curated re-competes, log) to private Blob.
// The record lives outside this public repository (Projects/gss-govcon/capture); this script only uploads it.
//   node --env-file=.env.local scripts/publish-capture.mjs <path-to-govcon.json>
// Optional: --feed=<feed.json> also stores a USAspending feed built offline (the daily cron normally writes it).
import fs from 'node:fs';
import { put } from '@vercel/blob';

const file = process.argv.find((a, i) => i > 1 && !a.startsWith('--'));
const feedFile = process.argv.find((a) => a.startsWith('--feed='))?.slice(7);
if (!file) throw new Error('usage: publish-capture.mjs <govcon.json> [--feed=<feed.json>]');
const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const k of ['updated', 'entity', 'readiness', 'milestones', 'lanes', 'opportunities', 'log', 'feed']) if (!(k in rec)) throw new Error(`record is missing "${k}"`);
const r = await put('capture/govcon.json', JSON.stringify(rec), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 });
console.log(`published capture/govcon.json (${rec.readiness.length} readiness, ${rec.opportunities.length} curated re-competes, updated ${rec.updated}) -> ${r.pathname}`);
if (feedFile) {
  const feed = JSON.parse(fs.readFileSync(feedFile, 'utf8'));
  if (feed.source !== 'usaspending' || !Array.isArray(feed.rows)) throw new Error('not a USAspending feed');
  await put('capture/usaspending.json', JSON.stringify(feed), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 });
  console.log(`published capture/usaspending.json (${feed.kept} rows, ${feed.generated_at})`);
}
