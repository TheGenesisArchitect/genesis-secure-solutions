// Upload the Data Center intelligence summary (scorecards, CACS, recipes, projects) to private Blob storage.
// The summary is built outside this public repository by genovus-studio-intel/publish.py. It is private studio IP
// (client names, costs, recipes), so it never lands in the repo; the staff Data Center page reads it server-side.
// usage: node --env-file=.env.local scripts/upload-datacenter-intel.mjs "C:/Users/mrbee/Projects/genovus-studio-intel/intel_summary.json"
import fs from 'node:fs';
import { put } from '@vercel/blob';

const [file] = process.argv.slice(2);
if (!file) { console.error('usage: upload-datacenter-intel.mjs <intel_summary.json>'); process.exit(1); }
if (!process.env.BLOB_READ_WRITE_TOKEN) { console.error('BLOB_READ_WRITE_TOKEN is not set (pull it with: vercel env pull .env.local)'); process.exit(1); }
const body = fs.readFileSync(file);
const parsed = JSON.parse(body.toString('utf8'));
if (!parsed.global || !Array.isArray(parsed.projects)) { console.error('not a Data Center summary'); process.exit(1); }
await put('datacenter/intel.json', body, { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
console.log(`datacenter/intel.json (private) <- ${file} | generated ${parsed.generated_at} | ${parsed.projects.length} projects, ${parsed.recipes.length} recipes`);
