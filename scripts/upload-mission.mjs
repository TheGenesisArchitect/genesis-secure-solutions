// Upload the Mission Control snapshots (staff state + presentation projection) to private Blob storage.
// Both are built outside this public repository by genovus-mission-control/publish.py from the studio's real records
// (receipts, commits, room versions, GPU sessions, orders). The staff console reads them server-side; nothing is public.
// usage: node --env-file=.env.local scripts/upload-mission.mjs <state.json> <showcase.json>
import fs from 'node:fs';
import { put } from '@vercel/blob';

const [stateFile, showFile] = process.argv.slice(2);
if (!stateFile || !showFile) { console.error('usage: upload-mission.mjs <state.json> <showcase.json>'); process.exit(1); }
if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error('BLOB_READ_WRITE_TOKEN is not set'); process.exit(1); }
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const show = JSON.parse(fs.readFileSync(showFile, 'utf8'));
if (!Array.isArray(state.projects) || !Array.isArray(state.feed)) { console.error('not a Mission Control state'); process.exit(1); }
if (show.mode !== 'presentation') { console.error('showcase must be the presentation projection'); process.exit(1); }
const opts = { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 };
await Promise.all([
  put('missioncontrol/state.json', fs.readFileSync(stateFile), opts),
  put('missioncontrol/showcase.json', fs.readFileSync(showFile), opts),
]);
console.log(`missioncontrol/{state,showcase}.json <- ${state.generated_at} | ${state.ledger_events} events, ${state.orders.length} orders`);
