// Validate a local lab.json with the same rules the server uses (fails closed). usage: node scripts/check-lab-manifest.mts <dir>/lab.json
import fs from 'node:fs';
import { validateManifest } from '../lib/sound-lab.ts';
const p = process.argv[2];
const r = validateManifest(JSON.parse(fs.readFileSync(p, 'utf8')));
console.log(r.ok ? `OK ${p}: ${r.m.drills.length} drills, ${r.m.blind.length} blind sets, ${r.m.references.length} references` : `INVALID ${p}: ${r.error}`);
process.exit(r.ok ? 0 : 1);
