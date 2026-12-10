// Validate a local lab.json with the same rules the server uses (fails closed). usage: node scripts/check-lab-manifest.mts <dir>/lab.json
import fs from 'node:fs';
import { validateManifest } from '../lib/sound-lab.ts';
const p = process.argv[2];
const r = validateManifest(JSON.parse(fs.readFileSync(p, 'utf8')));
if (!r.ok) { console.log(`INVALID ${p}: ${r.error}`); process.exit(1); }
// cross-references the server does not need but the UI does: a paired or blind drill id that does not exist renders as
// a 'PENDING · not built yet' card, which would mislabel a built drill
const ids = new Set(r.m.drills.map((d) => d.id));
const missing = [...r.m.references.flatMap((x) => x.paired_drills.map((id) => `${x.id}.paired_drills:${id}`)), ...r.m.blind.flatMap((b) => b.drill_ids.map((id) => `${b.set_id}.drill_ids:${id}`))]
  .filter((s) => !ids.has(s.split(':')[1]));
if (missing.length) { console.log(`INVALID ${p}: unknown drill ids ${missing.join(', ')}`); process.exit(1); }
console.log(`OK ${p}: ${r.m.drills.length} drills, ${r.m.blind.length} blind sets, ${r.m.references.length} references, cross-references resolve`);
