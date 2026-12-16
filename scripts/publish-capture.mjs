// Publish the Capture room's curated record (readiness, milestones, curated re-competes, log) to private Blob.
// The record lives outside this public repository (Projects/gss-govcon/capture); this script only uploads it.
//   node --env-file=.env.local scripts/publish-capture.mjs <path-to-govcon.json>
// Optional: --feed=<feed.json> also stores a USAspending feed built offline (the daily cron normally writes it).
// The room and Helix edit the live record (each edit bumps "rev"), so publishing a local copy that is older than the
// live one would erase those edits: it is refused unless the local rev is at least the live rev (pull first with
// scripts/pull-capture.mjs), or --force is given. Published with ifMatch, so an edit landing mid-publish is not lost.
import fs from 'node:fs';
import { get, put } from '@vercel/blob';

const file = process.argv.find((a, i) => i > 1 && !a.startsWith('--'));
const feedFile = process.argv.find((a) => a.startsWith('--feed='))?.slice(7);
if (!file) throw new Error('usage: publish-capture.mjs <govcon.json> [--feed=<feed.json>]');
const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const k of ['updated', 'entity', 'readiness', 'milestones', 'lanes', 'opportunities', 'log', 'feed']) if (!(k in rec)) throw new Error(`record is missing "${k}"`);
const force = process.argv.includes('--force');
const cur = await get('capture/govcon.json', { access: 'private', useCache: false }).catch(() => null);
let etag;
if (cur && cur.statusCode === 200 && cur.stream) {
  const live = JSON.parse(await new Response(cur.stream).text());
  etag = cur.blob.etag.replace(/^W\//, "");   // get() gives a weak ETag; ifMatch needs the strong one
  const liveRev = live.rev ?? 0, localRev = rec.rev ?? 0;
  if (localRev < liveRev && !force) {
    console.error(`refused: the live record is at rev ${liveRev} (edited in the room or by Helix; latest: ${live.history?.[0]?.summary ?? 'n/a'}), this file is at rev ${localRev}.`);
    console.error('Pull first: node --env-file=.env.local scripts/pull-capture.mjs <govcon.json>, make your edits there, then publish. Or pass --force to overwrite.');
    process.exit(2);
  }
  // keep the edit history the live record carries, and move rev forward so the room sees a new version
  rec.history = rec.history ?? live.history;
  rec.rev = Math.max(localRev, liveRev) + 1;
}
const r = await put('capture/govcon.json', JSON.stringify(rec), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0, ...(etag && !force ? { ifMatch: etag } : {}) });
fs.writeFileSync(file, JSON.stringify(rec, null, 2));   // the local copy now matches what is live (rev included)
console.log(`published capture/govcon.json (${rec.readiness.length} readiness, ${rec.opportunities.length} curated re-competes, updated ${rec.updated}) -> ${r.pathname}`);
if (feedFile) {
  const feed = JSON.parse(fs.readFileSync(feedFile, 'utf8'));
  if (feed.source !== 'usaspending' || !Array.isArray(feed.rows)) throw new Error('not a USAspending feed');
  await put('capture/usaspending.json', JSON.stringify(feed), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 });
  console.log(`published capture/usaspending.json (${feed.kept} rows, ${feed.generated_at})`);
}
