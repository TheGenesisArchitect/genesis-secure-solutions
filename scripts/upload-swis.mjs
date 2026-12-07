// Upload the SWIS snapshots (staff + presentation) to private Blob. Built outside this public repo by
// genovus-mission-control/swis.py from real evidence (orders, commits, production gate checks).
// usage: node --env-file=.env.local scripts/upload-swis.mjs <swis.json> <swis_show.json>
import fs from 'node:fs';
import { put } from '@vercel/blob';

const [staffFile, showFile] = process.argv.slice(2);
if (!staffFile || !showFile) { console.error('usage: upload-swis.mjs <swis.json> <swis_show.json>'); process.exit(1); }
if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error('BLOB_READ_WRITE_TOKEN is not set'); process.exit(1); }
const staff = JSON.parse(fs.readFileSync(staffFile, 'utf8')), show = JSON.parse(fs.readFileSync(showFile, 'utf8'));
if (staff.contract !== 'swis/1' || !Array.isArray(staff.components)) { console.error('not a SWIS snapshot'); process.exit(1); }
if (show.mode !== 'presentation' || /https?:|\$\d/.test(JSON.stringify(show))) { console.error('presentation SWIS failed its leak check'); process.exit(1); }
const opts = { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 };
await Promise.all([put('missioncontrol/swis.json', fs.readFileSync(staffFile), opts), put('missioncontrol/swis_show.json', fs.readFileSync(showFile), opts)]);
console.log(`missioncontrol/swis{,_show}.json <- ${staff.generated_at} | ${staff.components.length} components`);
