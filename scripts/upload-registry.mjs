// Upload the per-production asset + tool registry (genovus.registry/1) to PRIVATE Blob missioncontrol/registry.json.
// The registry is produced privately (Mission Control registry_publish.py -> out/registry.json); this repo never holds it.
//   node --env-file=.env.local scripts/upload-registry.mjs <path/to/out/registry.json>
import fs from 'node:fs';
import { put } from '@vercel/blob';

const f = process.argv[2];
if (!f) throw new Error('usage: upload-registry.mjs <registry.json>');
const body = fs.readFileSync(f, 'utf8');
const doc = JSON.parse(body);
if (doc.schema !== 'genovus.registry/1' || typeof doc.productions !== 'object') throw new Error('not a genovus.registry/1 document');
if (/vercel\.app/.test(body)) throw new Error('registry links must use the motion.genovus.io domain');
const r = await put('missioncontrol/registry.json', body, { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 });
console.log(`registry -> ${r.pathname} (${Object.keys(doc.productions).length} productions, generated ${doc.generated_at})`);
