// Tests for Writers Console v2: the pure release guard and the multi-tenant room registry (Enterprise room "Writer's
// Room"). Synthetic accounts and rooms; no server, no network, no Blob.
//   node scripts/test-writers-registry.mts
import { readFileSync } from 'node:fs';
import { releaseGuard, openFlags, NO_VERDICT_FLAG, newAccount, type Account, type Project } from '../lib/writers-accounts.ts';
import { buildRegistry, needsYou, stageOf, findRoom, type RegistryInput, type JobFacts, type ManifestFacts } from '../lib/writers-registry.ts';

let ok = true, n = 0;
const check = (c: boolean, what: string) => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); ok &&= c; };
const NOW = Date.parse('2026-12-14T21:00:00Z');

// ---------------------------------------------------------------- release guard (pure)
const F = (over: Partial<Parameters<typeof openFlags>[0]> = {}) => ({ verdict: 'release' as string | null, reasons: [] as string[], preview: null as { scenes_ready: number; scenes_total: number } | null, ...over });
check(openFlags(F()).length === 0, 'guard: verdict release + no reasons = no open flags');
check(openFlags(F({ verdict: null }))[0] === NO_VERDICT_FLAG, 'guard: no verdict on record = one open flag');
check(JSON.stringify(openFlags(F({ verdict: 'fix_needed', reasons: ['a', 'a', ' b ', ''] }))) === JSON.stringify(['reviewer verdict: fix_needed', 'a', 'b']), 'guard: non-release verdict + reasons de-duplicated, trimmed, blanks dropped');
check(openFlags(F({ reasons: ['ignored when verdict is release'] })).length === 0, 'guard: reasons on a release verdict are not flags');
const g0 = releaseGuard(F(), undefined, 'staff:x', NOW);
check(g0.ok && g0.waivers.length === 0, 'guard: clean release passes with no waivers');
const gh = releaseGuard(F({ verdict: 'hold' }), [{ flag: 'reviewer verdict: hold', note: 'please' }], 'staff:x', NOW);
check(!gh.ok && /hold/.test(gh.error), 'guard: hold refuses even with a waiver');
check(!releaseGuard(F({ preview: { scenes_ready: 5, scenes_total: 9 } }), [], 'staff:x', NOW).ok, 'guard: partial preview refuses');
check(!releaseGuard(F({ preview: { scenes_ready: 0, scenes_total: 0 } }), [], 'staff:x', NOW).ok, 'guard: an empty preview (0 of 0) refuses');
check(releaseGuard(F({ preview: { scenes_ready: 9, scenes_total: 9 } }), [], 'staff:x', NOW).ok, 'guard: a complete preview marker (9 of 9) is the full room');
const gm = releaseGuard(F({ verdict: 'fix_needed', reasons: ['r1'] }), [{ flag: 'r1', note: 'fine' }, 'junk', null, { flag: 'reviewer verdict: fix_needed', note: '  ' }], 'staff:x', NOW);
check(!gm.ok && gm.open.length === 1 && gm.open[0] === 'reviewer verdict: fix_needed', 'guard: malformed and blank waivers ignored; the missing flag is named');
const ga = releaseGuard(F({ verdict: 'fix_needed', reasons: ['r1'] }), [{ flag: 'r1', note: 'fine   by   writer' }, { flag: 'reviewer verdict: fix_needed', note: 'x'.repeat(500) }, { flag: 'extra', note: 'not open' }], 'staff:x', NOW);
check(ga.ok && ga.waivers.length === 2 && ga.waivers.every((w) => w.by === 'staff:x' && w.at === new Date(NOW).toISOString()) && ga.waivers[1].note === 'fine by writer' && ga.waivers[0].note.length === 300 && !ga.waivers.some((w) => w.flag === 'extra'),
  'guard: all flags waived -> ok; notes collapsed and capped at 300; only open flags recorded, in flag order');

// ---------------------------------------------------------------- registry
const proj = (id: string, over: Partial<Project> = {}): Project => ({
  projectId: id.padEnd(16, '0'), title: `Script ${id}`, format: 'pdf', status: 'received', steps: [], roomId: null, releasedAt: null, release: null,
  version: 1, createdAt: '2026-12-10T10:00:00Z', updatedAt: '2026-12-10T10:00:00Z', source: null, jobId: null, ...over,
} as Project);
const acct = (id: string, projects: Project[]): Account => ({ ...newAccount(id.padEnd(20, 'x'), `${id}@example.test`, '2026-12-01T00:00:00Z'), projects });
const mf = (title: string, over: Partial<ManifestFacts> = {}): ManifestFacts => ({ title, kind: 'feature', pages: 100, generated_at: '2026-12-12T10:00:00Z', version: 'v1.0', scenes: 10, characters: 8, minutes: 90, toConfirm: 0, preview: null, ...over });
const jf = (status: string, verdict: string | null = null, over: Partial<JobFacts> = {}): JobFacts => ({ status, verdict, step: null, updatedAt: '2026-12-13T10:00:00Z', last: null, failed: null, ...over });

const a1 = acct('casacct', [
  proj('released1', { roomId: 'roomaaaaaaaa01', jobId: 'job1', status: 'room_ready', releasedAt: '2026-12-12T12:00:00Z', release: { releasedBy: 'staff:x', reviewRef: null, verdict: 'release', at: '2026-12-12T12:00:00Z', state: 'released', roomId: 'roomaaaaaaaa01', waivers: [{ flag: 'f', note: 'ok!', by: 'staff:x', at: '2026-12-12T12:00:00Z' }] } }),
  proj('review1', { roomId: 'roomaaaaaaaa02', jobId: 'job2', status: 'room_ready' }),
  proj('voicing1', { jobId: 'job3', status: 'casting' }),
  proj('uploading', { status: 'uploading' }),
]);
const a2 = acct('rainacct', [proj('held1', { roomId: 'roomaaaaaaaa03', jobId: 'job4', status: 'room_ready' }), proj('failed1', { jobId: 'job5', status: 'reading' })]);
const a3 = acct('nonameacct', [proj('fresh1')]);
const input: RegistryInput = {
  access: [{ roomId: 'roomlegacy0001', people: 2 }, { roomId: 'roomlegacy0002', people: 0 }, { roomId: 'roomaaaaaaaa01', people: 1 }],
  accounts: [a1, a2, a3],
  manifests: { roomaaaaaaaa01: mf('Bag Lady'), roomaaaaaaaa02: mf('Second Play', { preview: { scenes_ready: 4, scenes_total: 10 } }), roomaaaaaaaa03: mf('Held One'), roomlegacy0001: mf('Legacy Room'), roomlegacy0002: mf('Unlisted Room') },
  writerNames: { roomaaaaaaaa01: 'Cas Sigers', roomaaaaaaaa03: 'Rain Pryor', roomlegacy0001: 'Cas Sigers' },
  jobs: { job1: jf('review', 'release'), job2: jf('review', 'fix_needed'), job3: jf('running', null, { step: 'table_read' }), job4: jf('review', 'hold'), job5: jf('failed', null, { step: 'reading' }) },
  states: { roomaaaaaaaa01: { answers: 2, openToConfirm: 1, requests: 1, notes: 3, lastAt: '2026-12-14T09:00:00Z' } },
  shares: { roomaaaaaaaa01: 2 },
  nowMs: NOW,
};
const g = buildRegistry(input);
const cas = g.tenants.find((t) => t.name === 'Cas Sigers')!;
check(!!cas && cas.key === 'w:cas-sigers' && cas.rooms.length === 4, 'registry: account rooms + the access-list room with the same studio-set writer name fold into ONE tenant (multi-room writer)');
check(cas.plan === 'tier1' && cas.slots?.quota === a1.quota, 'registry: the account tenant carries plan and slots');
check(!g.tenants.flatMap((t) => t.rooms).some((r) => r.title === 'Script uploading'), 'registry: an upload still in progress is not a room');
check(g.tenants.flatMap((t) => t.rooms).filter((r) => r.roomId === 'roomaaaaaaaa01').length === 1, 'registry: a room both on the access list and in an account appears once (account wins)');
const rain = g.tenants.find((t) => t.name === 'Rain Pryor')!;
check(!!rain && rain.rooms.length === 2, 'registry: a second writer is a separate tenant (no "1 Room" collapse)');
check(!!g.tenants.find((t) => t.key.startsWith('a:') && t.rooms.length === 1), 'registry: an account with no named room is its own tenant');
check(!!g.tenants.find((t) => t.key === 'r:roomlegacy0002'), 'registry: an unnamed access-list room is its own tenant');
const R = (k: string) => findRoom(g, k)!;
check(R('roomaaaaaaaa01').stage === 'released' && R('roomaaaaaaaa01').released && R('roomaaaaaaaa01').waivers === 1 && R('roomaaaaaaaa01').people === 2, 'registry: released account room (waivers + shared count)');
check(R('roomaaaaaaaa02').stage === 'review' && !R('roomaaaaaaaa02').held && R('roomaaaaaaaa02').verdict === 'fix_needed', 'registry: built, unreleased room is in Review with its verdict');
check(R('p:voicing100000000').stage === 'voicing', 'registry: running job at table_read = Voicing; key is p:<projectId> before a room exists');
check(R('roomaaaaaaaa03').held && R('roomaaaaaaaa03').stage === 'review', 'registry: hold verdict = held in Review');
check(R('p:failed1000000000').held && R('p:failed1000000000').stage === 'parsing', 'registry: failed job = held at its step');
check(R('roomlegacy0001').released && R('roomlegacy0001').people === 2 && R('roomlegacy0001').source === 'access', 'registry: access-list room with people = released to its list');
check(R('roomlegacy0002').stage === 'review' && !R('roomlegacy0002').released, 'registry: access-list room with nobody listed = review');
check(g.counts.rooms === 8 && g.counts.writers === g.tenants.length && g.counts.held === 2, 'registry: counts');
check(g.needs[0].level === 'blocked' && g.needs.some((x) => x.roomKey === 'roomaaaaaaaa02' && x.what === 'Scene preview only' && x.detail === '4 of 10 scenes voiced'), 'needs: blocked first; a partial preview is listed with its scene count');
check(g.needs.some((x) => x.roomKey === 'roomaaaaaaaa01' && /answered/.test(x.what)) && g.needs.some((x) => x.roomKey === 'roomaaaaaaaa01' && x.what === 'Writer notes' && x.detail.startsWith('3 notes')), 'needs: writer answers and notes surface even on a released room');
check(needsYou([]).length === 0, 'needs: empty registry = nothing waiting');
check(!/@example\.test|emails/.test(JSON.stringify(g)), 'PRIVACY: the registry output carries no email address');
check(stageOf(proj('x', { releasedAt: '2026-12-12T00:00:00Z' }), jf('failed')).stage === 'released', 'stageOf: released wins over a later job state');

// ---------------------------------------------------------------- wiring (static checks)
const api = readFileSync(new URL('../app/api/console/writers/route.ts', import.meta.url), 'utf8');
check(/if \(!v\?\.staff\) return NextResponse\.json\(\{ error: 'staff only' \}, \{ status: 401/.test(api), 'API: staff only (401 otherwise)');
const kp = readFileSync(new URL('../lib/writers-kpis.ts', import.meta.url), 'utf8');
check(/^import 'server-only';/m.test(kp) && !/@[a-z0-9-]+\.[a-z]/i.test(kp.replace(/'server-only'/, '')), 'KPIs: server-only module, no email addresses in the data');
const room = readFileSync(new URL('../components/enterprise/WritersRoom.tsx', import.meta.url), 'utf8');
check(!/from '@\/lib\/writers-kpis'/.test(room) && !/writers-registry-server/.test(room), 'KPIs: the client room imports types only, never the server KPI data');
const world = readFileSync(new URL('../components/enterprise/EnterpriseWorld.tsx', import.meta.url), 'utf8');
check(/cur\.id === 'writers' \? \(present \?/.test(world), 'Enterprise: the Writer’s Room is never mounted while presenting');
const ent = readFileSync(new URL('../lib/enterprise.ts', import.meta.url), 'utf8');
check(/id: 'writers', name: "Writer's Room", group: 'Experience'.*kind: 'here'/.test(ent), 'Enterprise: Writer’s Room is a FORGED room in Experience');
const classic = readFileSync(new URL('../app/console/writers/page.tsx', import.meta.url), 'utf8');
check(/href="\/console\/enterprise\/writers"/.test(classic), 'classic /console/writers links to the Enterprise room');
let publicHit = false;
try { publicHit = /ROOM_KPIS|recorded_usd/.test(readFileSync(new URL('../public/writers-kpis.json', import.meta.url), 'utf8')); } catch { /* absent = good */ }
check(!publicHit, 'KPIs: nothing under public/');

console.log(ok ? `\nALL ${n} PASS` : '\nFAILURES');
process.exit(ok ? 0 : 1);
