// Upload the Sonic Forge snapshot (Score Map + audition library) to private Blob. Built outside this public repo.
// usage: node --env-file=.env.local scripts/upload-sonicforge.mjs <sonicforge.json>
import fs from 'node:fs';
import { put } from '@vercel/blob';

const [file] = process.argv.slice(2);
if (!file || !process.env.BLOB_READ_WRITE_TOKEN) { console.error('usage: upload-sonicforge.mjs <sonicforge.json> (needs BLOB_READ_WRITE_TOKEN)'); process.exit(1); }
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
if (!doc.map?.sections || !Array.isArray(doc.auditions)) { console.error('not a Sonic Forge snapshot'); process.exit(1); }
await put('missioncontrol/sonicforge.json', fs.readFileSync(file), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 });
console.log(`missioncontrol/sonicforge.json <- ${doc.generated_at} | ${doc.map.sections.length} places, ${doc.auditions.length} auditions`);
