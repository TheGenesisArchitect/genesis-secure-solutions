// Export the Genovus Motion project registry to the studio brain (genovus-studio-intel/projects_registry.json), so
// GPU sessions, CACS, scopes and the Hall know every project created in the Data Center or Genovus Motion.
// Read-only. usage: node --env-file=.env.local scripts/export-motion-projects.mjs [outFile]
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const out = process.argv[2] || 'C:/Users/mrbee/Projects/genovus-studio-intel/projects_registry.json';
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data, error } = await db.from('motion_projects').select('slug, title, client, kind, logline, status, sort, runtime_s, deadline, budget_cap_usd, created_from, progress, frame, created_at, launched_at, archived_at').order('sort');
if (error) { console.error('registry read failed:', error.message); process.exit(1); }
const rows = data.map((p) => ({ ...p, frame: { stages: p.frame?.stages?.map((s) => s.key) ?? [], ledger_tag: p.frame?.ledger_tag, recipes: p.frame?.recipes ?? [] } }));
fs.writeFileSync(out, JSON.stringify({ exported_at: new Date().toISOString(), projects: rows }, null, 1));
console.log(`${rows.length} registry projects -> ${out}`);
