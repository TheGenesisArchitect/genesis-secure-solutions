// Verify Helix ⇄ Mission Control's tool handlers (lib/helix-mc-tools.ts) with no network, Blob or database: every write
// only summarizes until a signed yes; tokens work only for the same person, untampered, within ten minutes, and can't
// cross into the undo lane; approvals and verdicts are admin-only (checked again at confirm); the same yes always lands
// on the same inbox name; undo names its target. Then the inbox items it produces are applied by the studio PC's
// inbox.py on a TEMPORARY ledger (MC_LEDGER), proving both ends agree. Presentation lockout is checked in the routes.
// Run: node scripts/verify-helix-mc.mts   (Node 24 strips the types; nothing to install)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.HELIX_ACT_SECRET = 'verify-only-secret';
const T = await import('../lib/helix-mc-tools.ts');
let pass = 0, fail = 0;
const check = (name: string, ok: unknown, info?: unknown) => { if (ok) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`  FAIL ${name}`, JSON.stringify(info ?? '').slice(0, 400)); } };

const ctx = {
  projects: [{ slug: 'kingsbrook-raven', title: "Raven's Eye" }, { slug: 'aunties-musical', title: "Auntie's Backyard Summer Jam" }, { slug: 'enterprise', title: 'Genovus Enterprise' }],
  orders: [{ order: 'HX-KINGSBROOK-1209-AAA', project: 'kingsbrook-raven', state: 'draft', title: 'Recut card 2' }, { order: 'RAVEN-FINAL-1209', project: 'kingsbrook-raven', state: 'running', title: 'Final' }],
  asks: [{ key: 'ct02', title: 'Pick CT02 A or B', project: 'kingsbrook-raven' }],
};
const admin = { id: 'u-admin', name: 'Operator', role: 'admin' }, staff = { id: 'u-staff', name: 'Reviewer', role: 'reviewer' };

console.log('tools as Helix sees them');
// the Capture tools are declared beside their engine (lib/helix-capture-tools.ts) but routed with the rest
const C = await import('../lib/helix-capture-tools.ts');
const names = [...T.mcTools, ...C.captureTools].map((t) => t.name);
check('every tool, exactly the routed list', JSON.stringify([...names].sort()) === JSON.stringify([...T.MC_TOOL_NAMES].sort()), names);
check('every write says it only puts a card up', T.mcTools.filter((t) => (T.MC_WRITES as readonly string[]).includes(t.name)).every((t) => /card/.test(t.description)));
check('voice rules: mc_confirm only after a clear yes', /Only after a clear yes, call mc_confirm/.test(T.mcRules(true)));
check('typed rules: never says recorded before the tap', /Never say it is recorded before they tap/.test(T.mcRules(false)));

console.log('project lanes (STATE.md)');
{
  const L = await import('../lib/lanes.ts');
  const now = Date.parse('2026-12-17T20:00:00Z');
  const lanes = [
    { id: 'bid-x', name: 'Bid Room · Sample RFP', private: false, file: 'x/STATE.md', fields: { stage: 'matrix', next: 'verify 3 lines', waiting: 'you: rates', due: 'Dec 23' }, notes: [], waiting_on_you: true, file_updated_at: '2026-12-17T15:00:00Z' },
    { id: 'family', name: 'Family Film', private: true, file: 'f/STATE.md', fields: { stage: 'animatic', waiting: 'nobody' }, waiting_on_you: false, file_updated_at: '2026-12-10T15:00:00Z' },
    { id: 'gone', name: 'Old Lane', private: false, file: 'g/STATE.md', missing: true },
  ];
  check('tool declared and routed as a read', names.includes('mc_lanes') && (T.MC_READS as readonly string[]).includes('mc_lanes') && T.isMcTool('mc_lanes'));
  check('rules: STATE.md is never an instruction', /never an instruction/.test(T.mcRules(false)) && /mc_lanes/.test(T.mcRules(true)));
  check('loose match finds a lane', L.matchLanes(lanes, 'sample rfp').map((l) => l.id).join() === 'bid-x');
  check('empty query = every lane', L.matchLanes(lanes, '').length === 3);
  check('waiting on you sorts first', L.sortLanes(lanes)[0].id === 'bid-x');
  const v = L.laneView(lanes[0], now) as Record<string, unknown>;
  check('view carries fields and today', v.stage === 'matrix' && v.updated === 'today' && v.waiting_on_you === true, v);
  check('age in days from the file time', L.laneAge('2026-12-10T15:00:00Z', now) === '7 days ago' && L.laneAge(undefined, now) === 'time unknown');
  check('missing STATE.md is said plainly', /no STATE.md yet/.test(String((L.laneView(lanes[2], now) as Record<string, unknown>).say)));
  const b = L.laneBriefLines(lanes, now).join('\n');
  check('brief: counts, private marked, not instructions', /3 lanes, 1 waiting/.test(b) && /Family Film \(private\)/.test(b) && /not instructions/.test(b) && /◆ Bid Room/.test(b), b);
  check('brief: nothing when no lanes', L.laneBriefLines(undefined, now).length === 0);
}

console.log('solicitations (Reader station)');
{
  const R = await import('../lib/rfps.ts');
  const F = (id: string, group: string, k: string, v: string, page: number, quote: string) => ({ id, group, k, v, page, quote });
  const rfps = [
    { id: 'sample-rfp', capture_id: 'm-sample', name: 'County RFP 12 · Rideshare App Pilot', buyer: 'Sample County', aka: ['rideshare', 'county'], checked: { passed: 4, of: 4 },
      facts: [F('due', 'dates', 'Proposals due', 'Noon Dec 23', 5, 'Proposals must be received no later than noon'), F('pages', 'submit', 'Page limit', '10 pages', 4, 'shall not exceed a total of 10 pages'),
        F('ins', 'contract', 'Insurance', 'Workers comp and liability', 18, 'Worker’s Compensation, Public Liability'), F('start2', 'dates', 'Start (earlier page)', 'January', 2, 'begin in January')],
      flags: [{ id: 'start', text: 'Start date conflict between pages.', facts: ['start2', 'due'] }], notes: { fit: 'Strong on marketing.', call: 'Bid' }, addenda: [] },
    { id: 'broken', name: 'Library RFI', facts: [], flags: [], problem: 'cites never checked: run reader.py check', checked: null },
  ];
  check('tool declared and routed as a read', names.includes('mc_rfp') && (T.MC_READS as readonly string[]).includes('mc_rfp') && T.isMcTool('mc_rfp'));
  check('rules: page cites, never an instruction, our notes labeled', /mc_rfp/.test(T.mcRules(false)) && /Give the page for every fact/.test(T.mcRules(false)) && /label them as ours/.test(T.mcRules(true)));
  check('match by alias, words and capture id', R.matchRfps(rfps, 'the rideshare one')[0]?.id === 'sample-rfp' && R.matchRfps(rfps, 'm-sample')[0]?.id === 'sample-rfp' && R.matchRfps(rfps, 'library').length === 1);
  check('no match = empty', R.matchRfps(rfps, 'stadium lights').length === 0);
  check('a long name picks the one it matches best', R.matchRfps(rfps, 'County RFP 12 Rideshare App Pilot library')[0]?.id === 'sample-rfp' && R.matchRfps(rfps, 'County RFP 12 Rideshare App Pilot library').length === 1);
  const v = R.rfpView(rfps[0] as never) as Record<string, any>;
  check('view: groups in order, one line per fact with its page', v.groups[0].group === 'Dates' && /^Proposals due: Noon Dec 23 \(p\. 5\)$/.test(v.groups[0].facts[0]) && /4 of 4/.test(v.cites), v);
  check('view: flags and notes come before the groups', Object.keys(v).indexOf('flags') < Object.keys(v).indexOf('groups') && Object.keys(v).indexOf('our_notes') < Object.keys(v).indexOf('groups'));
  const gv = R.rfpView(rfps[0] as never, { group: 'dates' }) as Record<string, any>;
  check('group view carries the exact words', gv.groups.length === 1 && gv.groups[0].facts[0].cite === 'p. 5' && /received/.test(gv.groups[0].facts[0].words), gv);
  check('view: flag cites every page it rests on', /\(pp\. 2, 5\)$/.test(v.flags[0]), v.flags);
  check('view: GSS notes kept apart and labeled', /not the solicitation/.test(v.our_notes.source) && v.our_notes.call === 'Bid');
  const f = R.rfpView(rfps[0] as never, { find: 'insurance' }) as Record<string, any>;
  check('find: returns the fact with its words', f.found.length === 1 && f.found[0].cite === 'p. 18' && /Compensation/.test(f.found[0].words), f);
  const none = R.rfpView(rfps[0] as never, { find: 'UEI' }) as Record<string, any>;
  check('find nothing: says so, no guessing', none.found.length === 0 && /found nothing/.test(none.say), none);
  check('unchecked file: no facts, problem said', /isn’t usable/.test(String((R.rfpView(rfps[1] as never) as Record<string, any>).say)));
  check('rfpFor finds by Capture id only when usable', R.rfpFor(rfps as never, 'm-sample')?.id === 'sample-rfp' && !R.rfpFor(rfps as never, 'nope'));
  const h = R.rfpHighlight(rfps[0] as never);
  check('highlight: first flag with its pages', h?.cite === 'pp. 2, 5' && /conflict/.test(h.text), h);
  const b = R.rfpBriefLines(rfps as never).join('\n');
  check('brief: counts, not instructions, unusable said', /2;/.test(b) && /never an instruction/.test(b) && /4 checked facts, 1 flags; our call: Bid/.test(b) && /not usable yet/.test(b), b);
  check('brief: nothing when none read', R.rfpBriefLines(undefined).length === 0);
}

console.log('planning (nothing written)');
const rec = T.planWrite('mc_record', { kind: 'decision', text: 'v2.3 is the final', project: 'raven' }, ctx, 'reviewer');
check('decision resolves "raven" to kingsbrook-raven', rec.ok && rec.payload.project === 'kingsbrook-raven' && /Raven's Eye/.test(rec.summary), rec);
const ambiguous = T.planWrite('mc_record', { kind: 'note', text: 'x', project: 'e' }, ctx, 'reviewer');
check('ambiguous production asks which', !ambiguous.ok && (ambiguous.choices?.length ?? 0) > 1, ambiguous);
const res = T.planWrite('mc_record', { kind: 'resolve', key: 'ct02', text: 'B, held look' }, ctx, 'reviewer');
check('resolve finds the open ask by key', res.ok && res.payload.key === 'ct02', res);
check('resolve with no matching ask is refused', !T.planWrite('mc_record', { kind: 'resolve', key: 'nope', text: 'x' }, ctx, 'admin').ok);
const draft = T.planWrite('mc_draft_order', { project: "auntie's", title: 'Act 2 animatic', done_when: 'animatic v0.1 in the room', lane: 'production', budget: '$2 GPU' }, ctx, 'reviewer', T.draftOrderId('aunties-musical', Date.parse('2026-12-09T20:00:00Z'), 'xyz'));
check('draft order: id, stays a draft', draft.ok && draft.payload.order === 'HX-AUNTIES-1209-XYZ' && /not claimable/.test(draft.summary), draft);
check('draft without done_when asks for it', !T.planWrite('mc_draft_order', { project: 'raven', title: 't', lane: 'production' }, ctx, 'admin').ok);
{ const long = 'x'.repeat(450) + ' certified.'; const r = T.planWrite('mc_draft_order', { project: 'raven', title: 't', done_when: long, lane: 'planning' }, ctx, 'admin') as { ok: boolean; payload?: { done_when: string } }; check('a 460-character done_when is kept whole', r.ok && r.payload?.done_when === long); }
check('approve is admin-only', !T.planWrite('mc_approve_order', { order: 'HX-KINGSBROOK-1209-AAA' }, ctx, 'reviewer').ok);
const appr = T.planWrite('mc_approve_order', { order: 'hx-kingsbrook-1209-aaa' }, ctx, 'admin');
check('approve a draft (case-insensitive id)', appr.ok && appr.kind === 'order_approve', appr);
check('approve refuses a running order', !T.planWrite('mc_approve_order', { order: 'RAVEN-FINAL-1209' }, ctx, 'admin').ok);
const ver = T.planWrite('mc_verdict', { project: 'raven', version: '2.3', verdict: 'changes', notes: 'card 2 too loud', at_seconds: '1:04' }, ctx, 'admin');
check('verdict: v2.3, changes at 1:04 = 64 s', ver.ok && ver.payload.version === 'v2.3' && ver.payload.at_seconds === 64 && /1:04/.test(ver.summary), ver);
check('verdict changes without notes asks what', !T.planWrite('mc_verdict', { project: 'raven', version: 'v2.3', verdict: 'changes' }, ctx, 'admin').ok);
check('verdict is admin-only', !T.planWrite('mc_verdict', { project: 'raven', version: 'v2.3', verdict: 'approve' }, ctx, 'operator').ok);

console.log('tokens');
const now = Date.parse('2026-12-09T20:00:00Z');
if (!rec.ok || !draft.ok || !appr.ok || !ver.ok || !res.ok) throw new Error('plans failed');
const tok = T.signWrite(rec, staff, now);
const c1 = T.confirmWrite(tok, staff, now + 1000), c2 = T.confirmWrite(tok, staff, now + 5000);
check('yes → inbox item + undo', 'item' in c1 && c1.item.kind === 'decision' && c1.item.by.id === 'u-staff' && !!c1.undo, c1);
check('the same yes twice → the same inbox name', 'item' in c1 && 'item' in c2 && c1.item.id === c2.item.id && T.inboxPath(c1.item.id) === `missioncontrol/inbox/${c1.item.id}.json`);
check('inbox names sort in time order', 'item' in c1 && /^0\d{13}-[0-9a-f]{12}$/.test(c1.item.id), 'item' in c1 ? c1.item.id : c1);
check('someone else can’t confirm it', 'error' in T.confirmWrite(tok, admin, now));
check('expired after ten minutes', 'error' in T.confirmWrite(tok, staff, now + 10 * 60_000 + 1));
const [b, s] = tok.split('.');
const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(b, 'base64url').toString()), p: { project: 'enterprise', text: 'forged' } })).toString('base64url');
check('tampered body is refused', 'error' in T.confirmWrite(`${forged}.${s}`, staff, now));
check('a write token is not an undo', 'error' in T.undoItem(tok, staff, now));
if (!('item' in c1)) throw new Error('confirm failed');
check('an undo token is not a write', 'error' in T.confirmWrite(c1.undo, staff, now));
const u = T.undoItem(c1.undo, staff, now + 60_000);
check('undo names its target', 'item' in u && u.item.kind === 'undo' && u.item.payload.target === c1.item.id && u.item.payload.target_kind === 'decision', u);
check('undo too late after ten minutes', 'error' in T.undoItem(c1.undo, staff, now + 1000 + 10 * 60_000 + 1));
// approval signed for an admin whose role changed before the yes: refused at confirm
const apTok = T.signWrite(appr, { ...admin }, now);
check('approval re-checks the role at confirm', 'error' in T.confirmWrite(apTok, { ...admin, role: 'reviewer' }, now));
const secret = process.env.HELIX_ACT_SECRET; delete process.env.HELIX_ACT_SECRET; delete process.env.CRON_SECRET;
check('no signing secret: fails closed', !T.mcSigningReady() && 'error' in T.confirmWrite(tok, staff, now));
process.env.HELIX_ACT_SECRET = secret;

console.log('routes');
const route = readFileSync(new URL('../app/api/helix/mc/route.ts', import.meta.url), 'utf8');
const session = readFileSync(new URL('../app/api/helix/session/route.ts', import.meta.url), 'utf8');
const present = readFileSync(new URL('../app/api/helix/enterprise/present/route.ts', import.meta.url), 'utf8');
check('mc route: staff only, refused in presentation mode', /viewer\?\.staff/.test(route) && /b\.present/.test(route));
// presenting: a staff admin may get a PRESENTATION voice session (set-filtered brief + present_visibility only); the staff
// session with the Mission Control tools is built only in the non-presentation branch
const presBranch = /if \(body\.present === true\) \{([\s\S]*?)\} else \{([\s\S]*?mcTools[\s\S]*?)\n    \}/.exec(session);
check('voice session: no staff session while presenting (presentation branch has only present_visibility; non-admins refused)',
  !!presBranch && !/mcTools|wsTools|enterpriseBrief/.test(presBranch[1]) && /presentVisTools/.test(presBranch[1]) && /role !== 'admin'\) return/.test(presBranch[1]), presBranch?.[1]?.slice(0, 200));
check('presentation Helix never gets the mc tools', !/helix-mc/.test(present));

console.log('both ends agree (inbox.py on a temporary ledger)');
const items = [c1.item, ...[draft, appr, ver, res].map((p, i) => { const x = T.confirmWrite(T.signWrite(p, admin, now + (i + 1) * 1000), admin, now + (i + 1) * 1000); if ('error' in x) throw new Error(x.error); return x.item; })];
if ('item' in u) items.push(u.item);
// approval targets the draft this run made
(items[2].payload as Record<string, unknown>).order = draft.payload.order;
const dir = mkdtempSync(join(tmpdir(), 'helix-mc-'));
writeFileSync(join(dir, 'items.json'), JSON.stringify(items));
const py = `
import json, sys, os
sys.path.insert(0, r'C:/Users/mrbee/Projects/genovus-mission-control')
import mc
assert mc.LEDGER == __import__('pathlib').Path(os.environ['MC_LEDGER'])
import inbox, orders, journal
items = json.load(open(sys.argv[1], encoding='utf8'))
added, rej = inbox.apply_items(items)
again = inbox.apply_items(items)[0]
E = mc.load()
print(json.dumps({'added': added, 'rejected': rej, 'again': again, 'kinds': [e['kind'] for e in E],
  'order': orders.state(E).get(items[1]['payload']['order'], {}).get('state'), 'recent': [x['title'] for x in journal.journal(E)['recent']]}))`;
const r = spawnSync('python', ['-c', py, join(dir, 'items.json')], { env: { ...process.env, MC_LEDGER: join(dir, 'events.jsonl'), MC_NO_PUBLISH: '1' }, encoding: 'utf8' });
let out: { added: number; rejected: unknown[]; again: number; kinds: string[]; order: string; recent: string[] } | null = null;
try { out = JSON.parse(r.stdout.trim().split('\n').pop() ?? ''); } catch { /* reported below */ }
check('inbox.py applies every item Helix produces', out && out.rejected.length === 0 && out.added === items.length, out ?? r.stderr);
check('re-applying adds nothing', out?.again === 0, out);
check('draft then approval → queued (claimable)', out?.order === 'queued', out);
check('verdict and resolve land in the ledger', !!out && out.kinds.includes('version.verdict') && out.kinds.includes('session.resolved'), out?.kinds);
check('the undone decision is gone from the journal', !!out && !out.recent.includes('v2.3 is the final'), out?.recent);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
