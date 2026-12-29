// Copy the Writer's Room records from private Blob into writers_records (migration 0124), then check parity.
// Only missing rows are inserted; a row already in the database is never overwritten (the database is the newer copy
// once WRITERS_STORE=dual is on). Room media, manifests and uploads are not records and stay in Blob.
//   node --env-file=.env.local scripts/writers-db-backfill.mjs            dry run: counts what it would copy
//   node --env-file=.env.local scripts/writers-db-backfill.mjs --apply    copy, then parity check
//   node --env-file=.env.local scripts/writers-db-backfill.mjs --check    parity only (every Blob record = its row)
import postgres from 'postgres';
import { get, list } from '@vercel/blob';

const ROUTES = [
  [/^writers\/accounts\/([a-z0-9]{20})\.json$/, 'account', 1, 0],
  [/^writers\/emails\/[a-f0-9]{64}\.json$/, 'email', 0, 0],
  [/^writers\/queue\/([a-z0-9]{16})\.direction\.json$/, 'direction', 0, 1],
  [/^writers\/queue\/([a-z0-9]{16})\.json$/, 'job', 0, 1],
  [/^writers\/shares\.json$/, 'shares', 0, 0],
  [/^writers\/fixes\/([a-z0-9]{16})\/fx[a-z0-9]{10}\.json$/, 'fix', 0, 1],
  [/^writers\/costs\/([a-z0-9]{16})(?:-a\d{1,3})?\.json$/, 'costs', 0, 1],
  [/^writers\/ear\/([a-z0-9]{16})\.json$/, 'ear', 0, 1],
];
const route = (k) => { for (const [re, kind, a, j] of ROUTES) { const m = re.exec(k); if (m) return { kind, account: a ? m[a] : null, job: j ? m[j] : null }; } return null; };
const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--check') ? 'check' : 'dry';
const url = process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL;
if (!url) throw new Error('no database url');
const sql = postgres(url, { ssl: 'require', max: 1, onnotice: () => {} });

async function keys(prefix) {
  const out = []; let cursor;
  do { const p = await list({ prefix, cursor, limit: 1000 }); out.push(...p.blobs.map((b) => b.pathname)); cursor = p.hasMore ? p.cursor : undefined; } while (cursor);
  return out;
}
async function read(k) {
  const r = await get(k, { access: 'private', useCache: false }).catch(() => null);
  return r && r.statusCode === 200 ? JSON.parse(await new Response(r.stream).text()) : null;
}
const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

try {
  const all = (await Promise.all(['writers/accounts/', 'writers/emails/', 'writers/queue/', 'writers/shares.json', 'writers/fixes/', 'writers/costs/', 'writers/ear/'].map(keys))).flat().filter((k) => route(k));
  const have = new Map((await sql`select key, doc from writers_records`).map((r) => [r.key, r.doc]));
  const byKind = {}; let copied = 0, same = 0, differ = [], missing = [];
  for (const k of all) {
    const r = route(k); byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
    const doc = await read(k);
    if (doc === null) continue;
    if (!have.has(k)) {
      if (mode === 'apply') {
        const account = r.account ?? (r.kind === 'job' && /^[a-z0-9]{20}$/.test(doc.accountId ?? '') ? doc.accountId : null);
        await sql`insert into writers_records (key, kind, account_id, job_id, doc) values (${k}, ${r.kind}, ${account}, ${r.job}, ${sql.json(doc)}) on conflict (key) do nothing`;
        copied++;
      } else missing.push(k);
    } else if (canon(have.get(k)) === canon(doc)) same++;
    else differ.push(k);
  }
  console.log(`records in Blob: ${all.length} (${Object.entries(byKind).map(([a, b]) => `${a} ${b}`).join(', ')})`);
  console.log(mode === 'apply' ? `copied ${copied}; already identical ${same}` : `not yet in the database ${missing.length}; identical ${same}`);
  // a differing row is normal once dual mode writes the database first; listed by kind only (no content printed)
  if (differ.length) console.log(`database newer than Blob for ${differ.length}: ${[...new Set(differ.map((k) => route(k).kind))].join(', ')}`);
  if (mode === 'apply') {
    const [{ n }] = await sql`select count(*)::int n from writers_records`;
    console.log(`writers_records now holds ${n} rows`);
  }
} finally { await sql.end(); }
