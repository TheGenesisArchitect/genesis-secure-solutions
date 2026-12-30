// Tests for Writers Console v2.1: the review player's "Needs your ear" queue, the words-immutable cue guard, mark
// persistence (ETag), fix-plan generation + estimate, the release unlock, COSTS.json validation + rollup, and privacy.
// Synthetic rooms and jobs; no server, no network, no Blob.
//   node scripts/test-writers-ear.mts
import { readFileSync } from 'node:fs';
import type { ScriptLine } from '../lib/writers-core.ts';
import type { Viewer } from '../lib/session.ts';
import type { Job } from '../lib/writers-accounts.ts';
import { openFlags, releaseGuard, fixPlanKey } from '../lib/writers-accounts.ts';
import { applyCue, buildEarQueue, earShown, buildFixPlan, emptyMarks, fixSeed, lineCredits, lineResolved, readEar, readMarks, releaseLines, setMark, staffName, stampFix, validateMark, wordsOf, CUE_TAGS, type MarkDoc } from '../lib/writers-ear.ts';
import { earPOST, type EarDeps } from '../lib/writers-ear-handlers.ts';
import { validateCosts, rollup, costsKey, parseCostsKey, dedupeAttempts, type CostsDoc } from '../lib/writers-costs.ts';
import type { RoomKpis } from '../lib/writers-kpis-core.ts';

let ok = true, n = 0;
const check = (c: boolean, what: string) => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); ok &&= c; };
const NOW = Date.parse('2026-12-15T03:00:00Z');
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;

const L = (i: number, text: string, scene = 1, who = ['ava'], kind = 'line'): ScriptLine => ({ i, scene, kind, who, text, start: i * 3, end: i * 3 + 2.5 });
const lines: ScriptLine[] = [L(1, 'We are climbing out of debt as we speak.'), L(2, 'Hand me the keys, Leah.'), L(3, 'INT. KITCHEN - NIGHT', 2, [], 'heading'), L(4, 'No. Not tonight.', 2, ['leah']), L(5, 'Fine.', 2)];

// ---------------------------------------------------------------- words-immutable guard
check(applyCue('Hand me the keys, Leah.', { lead: ['whispers'], inserts: [] }) === '[whispers] Hand me the keys, Leah.', 'cue: a lead tag goes before the writer\'s words');
check(applyCue('Hand me the keys, Leah.', { lead: [], inserts: [{ after: 'keys,', tag: 'pause' }] }) === 'Hand me the keys, [pause] Leah.', 'cue: an insert anchors after the writer\'s exact words');
check(applyCue('Hand me the keys.', { lead: ['beat'], inserts: [] }) === null && !CUE_TAGS.has('beat'), 'cue: "beat" is never sent (spoken aloud by the engine)');
check(applyCue('Hand me the keys.', { lead: ['please say yes'], inserts: [] }) === null, 'cue: free words as a "tag" are refused');
check(wordsOf('[sighs] Hand me [pause] the keys.') === 'Hand me the keys.', 'wordsOf strips tags only');
const V = (b: Record<string, unknown>, i = 2) => validateMark(b, lines.find((x) => x.i === i) ?? null);
for (const k of ['text', 'spoken', 'words', 'read_as', 'script']) check(typeof V({ mark: 'redo', [k]: 'Give me the keys.' }) === 'string', `WORDS IMMUTABLE: a mark carrying "${k}" is refused`);
check(typeof V({ mark: 'cue', cue: { lead: ['sarcastically yelling'] } }) === 'string', 'WORDS IMMUTABLE: an unknown tag is refused');
check(typeof V({ mark: 'cue', cue: { lead: ['whispers'], text: 'x' } }) === 'string', 'WORDS IMMUTABLE: extra cue fields are refused');
check(typeof V({ mark: 'cue', cue: { inserts: [{ after: 'car keys', tag: 'pause' }] } }) === 'string', 'WORDS IMMUTABLE: an insert anchor that is not the writer\'s exact words is refused');
check(typeof V({ mark: 'cue', cue: { inserts: [{ after: 'keys', tag: 'pause', say: 'now' }] } }) === 'string', 'WORDS IMMUTABLE: extra insert fields are refused');
check(typeof V({ mark: 'cue', cue: { lead: ['whispers', 'sad', 'tense'] } }) === 'string', 'cue: at most 2 lead tags');
check(typeof V({ mark: 'keep' }, 3) === 'string' && typeof V({ mark: 'keep' }, 99) === 'string', 'marks only on spoken lines that exist');
const okCue = V({ mark: 'cue', cue: { lead: ['Whispers'], inserts: [{ after: 'keys,', tag: 'pause' }] } });
check(typeof okCue === 'object' && okCue.mark === 'cue' && okCue.cue!.lead[0] === 'whispers', 'cue: a valid cue is accepted (tags normalized)');
check(typeof V({ mark: 'redo', cue: { lead: ['sad'] } }) === 'string', 'a cue is only sent with mark "cue"');

// ---------------------------------------------------------------- fix plan + estimate
check(lineCredits('') === 1 && lineCredits('x'.repeat(200)) === 1 && lineCredits('x'.repeat(201)) === 2 && lineCredits('x'.repeat(1000)) === 5, 'estimate: line_credits parity with engine/worker.py (per line, rounded up, 1 minimum)');
check(fixSeed(146, 1) !== 11 && fixSeed(146, 1) !== 1011 && fixSeed(146, 1) !== fixSeed(146, 2), 'fix seeds: never the worker default (11) or its ASR retry (1011); new per round');
let marks: MarkDoc = emptyMarks();
marks = setMark(marks, 1, { mark: 'keep' }, 'staff:a@b.test', NOW);
marks = setMark(marks, 2, okCue as never, 'staff:a@b.test', NOW);
marks = setMark(marks, 4, { mark: 'redo' }, 'staff:a@b.test', NOW);
const fp = buildFixPlan(marks, lines, { fixId: 'fxaaaaaaaaaa', jobId: 'jobaaaaaaaaaaaaa', roomId: 'roomaaaaaa01', round: 1 });
check(typeof fp === 'object' && JSON.stringify(fp.plan.rows) === '[2,4]' && JSON.stringify(fp.plan.asr_check) === '[2,4]' && !!fp.plan.cues['2'] && !fp.plan.cues['4'] && !('overrides' in fp.plan) && !('text' in JSON.parse(JSON.stringify(fp.plan.cues['2']))),
  'fix plan: Redo + Change cue rows re-taken with new seeds, the cue as tags only, ASR check on each; Keep is not re-taken; never "overrides" or text');
check(typeof fp === 'object' && fp.estimate.credits === lineCredits('[whispers] Hand me the keys, [pause] Leah.') + lineCredits('No. Not tonight.') && fp.estimate.credits_worst === fp.estimate.credits * 2 && fp.estimate.generations_worst === 4,
  'estimate: credits per line (cue tags included), worst case x2 for the one ASR retry');
check(typeof buildFixPlan(setMark(emptyMarks(), 1, { mark: 'keep' }, 's', NOW), lines, { fixId: 'fxaaaaaaaaab', jobId: null, roomId: 'roomaaaaaa01', round: 1 }) === 'string', 'fix plan: nothing to fix when every mark is Keep');
const stamped = typeof fp === 'object' ? stampFix(marks, fp.plan) : marks;
check(stamped.marks['2'].fixId === 'fxaaaaaaaaaa' && stamped.marks['1'].fixId == null && typeof buildFixPlan(stamped, lines, { fixId: 'fxaaaaaaaaac', jobId: null, roomId: 'r', round: 2 }) === 'string', 'fix plan: queued marks carry the fix id and are not queued twice');

// ---------------------------------------------------------------- queue + release unlock
const review = { checks: [{ id: 'asr', evidence: [{ status: 'fail', what: 'extra words heard', line: 2 }, { status: 'pass', what: 'ok', line: 1 }, { status: 'warn', what: 'tail cut', line: 4 }, { status: 'fail', what: 'no line', line: null }] }] };
const earDoc = readEar({ schema: 'writers.ear/1', jobId: 'jobaaaaaaaaaaaaa', fixId: 'fxaaaaaaaaaa', at: '2026-12-15T02:00:00Z', open_engine: [5, 'x', -1], fix_check: [{ line: 2, ok: true, wer: 0.04 }, { line: 4, ok: false, wer: 0.3 }] });
check(!!earDoc && JSON.stringify(earDoc.open_engine) === '[5]', 'ear report: bad rows dropped');
const q0 = buildEarQueue({ lines, review, ear: null, marks: emptyMarks(), preview: null, scenes: [] });
check(q0.items.length === 2 && q0.items.every((x) => !x.resolved) && q0.items[0].text === 'Hand me the keys, Leah.', 'queue: reviewer fail/warn lines with the writer\'s exact text; pass rows and line-less evidence skipped');
const f0 = { verdict: 'release' as string | null, reasons: [], preview: null, lines: releaseLines(q0.items) };
check(JSON.stringify(openFlags(f0)) === '["line 2: reviewer flag","line 4: reviewer flag"]', 'release: each unsettled flagged line is an open flag even on a release verdict');
check(!releaseGuard(f0, [], 'staff:x', NOW).ok, 'release: locked while flagged lines are unsettled');
const q1 = buildEarQueue({ lines, review, ear: earDoc, marks: stamped, preview: null, scenes: [] });
const it = (i: number) => q1.items.find((x) => x.line === i)!;
check(it(2).resolved && it(2).sources.includes('retake') && it(2).retake?.ok === true, 'release: Change cue + retake re-checked ok by the same fix = settled');
check(!it(4).resolved && it(4).retake?.ok === false, 'release: Redo whose retake still fails ASR stays open');
check(!it(5).resolved && it(5).sources[0] === 'open_engine', 'queue: open-engine exception lines need an ear');
check(lineResolved({ mark: 'redo', by: 's', at: '', fixId: 'fxother' }, { ok: true, wer: 0, fixId: 'fxaaaaaaaaaa' }) === false, 'release: a retake from a different fix does not settle the mark');
check(lineResolved({ mark: 'redo', by: 's', at: '', fixId: null }, null) === false, 'release: Redo with no re-check yet stays open');
const f1 = { verdict: 'release' as string | null, reasons: [], preview: null, lines: releaseLines(q1.items) };
const open1 = openFlags(f1);
check(JSON.stringify(open1) === '["line 4: reviewer flag","line 5: open-engine line"]', 'release: open flags = the unsettled lines only');
const g1 = releaseGuard(f1, open1.map((flag) => ({ flag, note: 'heard it, the writer wants it' })), 'staff:x', NOW);
check(g1.ok && g1.waivers.length === 2, 'release: unlocks when every remaining line is waived with a note');
const kept = setMark(setMark(stamped, 4, { mark: 'keep' }, 's', NOW), 5, { mark: 'keep' }, 's', NOW);
const q2 = buildEarQueue({ lines, review, ear: earDoc, marks: kept, preview: null, scenes: [] });
check(releaseGuard({ verdict: 'release', reasons: [], preview: null, lines: releaseLines(q2.items) }, [], 'staff:x', NOW).ok, 'release: unlocks with no waiver once every line is Keep or fixed');
{ // a long script: 150 flagged lines can all be waived, and leaving one out still blocks
  const fl = { verdict: 'fix_needed', reasons: ['r'], preview: null, lines: Array.from({ length: 150 }, (_, line) => ({ line, why: 'reviewer flag', resolved: false })) };
  const ws = openFlags(fl).map((flag) => ({ flag, note: 'heard' }));
  check(releaseGuard(fl, ws, 'staff:x', NOW).ok && !releaseGuard(fl, ws.slice(1), 'staff:x', NOW).ok, 'release: more than 100 flags can be waived; one missing still blocks');
}
check(!releaseGuard({ verdict: 'hold', reasons: [], preview: null, lines: releaseLines(q2.items) }, [], 'staff:x', NOW).ok, 'release: a hold verdict still blocks even with every line settled');
const qd = buildEarQueue({ lines, review: null, ear: null, marks: emptyMarks(), preview: { scenes_ready: 2, scenes_total: 9 }, scenes: [{ n: 1, title: 'A', start_s: 0, end_s: 9, lines: 3 }, { n: 2, title: 'B', start_s: 9, end_s: 20, lines: 2 }] });
check(qd.drops.length === 2 && qd.drops[0].scene === 2, 'queue: newest scene drops first while the room is partial');

// ---------------------------------------------------------------- the handler: persistence, ETag, staff, privacy
const staff: Viewer = { userId: 'u1', email: 'anthony@genovus.test', staff: { role: 'admin' as never, name: 'Anthony' }, memberships: [], networks: [] };
const writer: Viewer = { ...staff, userId: 'u2', email: 'w@example.test', staff: null };
const store = new Map<string, { v: unknown; etag: string }>();
let etagN = 0, conflictOnce = false;
const job: Job = { schema: 'writers.job/1', jobId: 'jobaaaaaaaaaaaaa', accountId: 'a'.repeat(20), projectId: 'p'.repeat(16), status: 'review', title: 'T', format: 'feature' as never,
  source: { pathname: 'x', name: 'x.pdf', bytes: 1, sha256: 'x', contentType: 'application/pdf' }, createdAt: '2026-12-14T00:00:00Z', roomId: 'roomaaaaaa01', attempt: 1, history: [] } as Job;
const plans = new Map<string, unknown>();
const deps = (v: Viewer | null): EarDeps => ({
  viewer: async () => v,
  lines: async (r) => (r === 'roomaaaaaa01' ? lines : null),
  readMarks: async (r) => { const x = store.get(`m:${r}`); return x ? { value: x.v, etag: x.etag } : null; },
  writeMarks: async (r, doc, etag) => {
    if (conflictOnce) { conflictOnce = false; store.set(`m:${r}`, { v: setMark(readMarks(store.get(`m:${r}`)?.v ?? null), 1, { mark: 'keep' }, 'staff:other@genovus.test', NOW), etag: `e${++etagN}` }); return 'conflict'; }
    const cur = store.get(`m:${r}`);
    if ((cur?.etag ?? null) !== etag) return 'conflict';
    store.set(`m:${r}`, { v: JSON.parse(JSON.stringify(doc)), etag: `e${++etagN}` }); return 'ok';
  },
  readJob: async (id) => { const x = store.get(`j:${id}`); return x ? { value: x.v as Job, etag: x.etag } : null; },
  writeJob: async (j, etag) => { const cur = store.get(`j:${j.jobId}`); if (cur?.etag !== etag) return 'conflict'; store.set(`j:${j.jobId}`, { v: j, etag: `e${++etagN}` }); return 'ok'; },
  putFixPlan: async (key, plan) => { if (plans.has(key)) return 'conflict'; plans.set(key, plan); return 'ok'; },
  now: () => NOW,
  randomBytes: (k) => new Uint8Array(k).map((_, i) => (i * 7 + 3) % 252),
});
store.set('j:jobaaaaaaaaaaaaa', { v: job, etag: 'e0' });
const post = (body: unknown, v: Viewer | null = staff, origin = 'https://genovus.io') => earPOST(new Request('https://genovus.io/api/console/writers/ear', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }), deps(v));
check((await post({ action: 'mark', roomId: 'roomaaaaaa01', line: 2, mark: 'keep' }, writer)).status === 401, 'handler: writers (non-staff) are refused (401)');
check((await post({ action: 'mark', roomId: 'roomaaaaaa01', line: 2, mark: 'keep' }, staff, 'https://evil.test')).status === 403, 'handler: cross-origin refused (403)');
check((await post({ action: 'mark', roomId: 'roomaaaaaa01', line: 2, mark: 'redo', text: 'Give me the keys.' })).status === 400, 'handler WORDS IMMUTABLE: a body with text is refused server-side (400)');
check((await post({ action: 'mark', roomId: 'roomaaaaaa01', line: 2, mark: 'cue', cue: { lead: ['angrily shout this'] } })).status === 400, 'handler WORDS IMMUTABLE: free words as a cue are refused (400)');
const m1 = await post({ action: 'mark', roomId: 'roomaaaaaa01', line: 2, mark: 'cue', cue: { lead: ['whispers'] } });
const m1j = await m1.json();
check(m1.status === 200 && m1j.mark.mark === 'cue' && readMarks(store.get('m:roomaaaaaa01')!.v).marks['2'].by === 'staff:anthony@genovus.test', 'MARKS PERSIST: saved in the room\'s private state with who and when');
conflictOnce = true;
await post({ action: 'mark', roomId: 'roomaaaaaa01', line: 4, mark: 'redo' });
const after = readMarks(store.get('m:roomaaaaaa01')!.v).marks;
check(after['1']?.mark === 'keep' && after['2']?.mark === 'cue' && after['4']?.mark === 'redo', 'MARKS PERSIST: a concurrent write by another staff member is not lost (ETag retry)');
check((await (await post({ action: 'clear', roomId: 'roomaaaaaa01', line: 1 })).json()).mark === null && !readMarks(store.get('m:roomaaaaaa01')!.v).marks['1'], 'marks: clear removes one mark');
const pl = await post({ action: 'plan', roomId: 'roomaaaaaa01', jobId: 'jobaaaaaaaaaaaaa' });
const plj = await pl.json();
check(pl.status === 200 && JSON.stringify(plj.plan.rows) === '[2,4]' && plj.queueable === true && store.get('j:jobaaaaaaaaaaaaa')!.etag === 'e0' && plans.size === 0, 'plan: shows the plan and estimate, writes nothing');
check((await post({ action: 'run_fixes', roomId: 'roomaaaaaa01', jobId: 'jobaaaaaaaaaaaaa', credits_worst: plj.estimate.credits_worst })).status === 400, 'run fixes: no spend without confirm: true');
check((await post({ action: 'run_fixes', roomId: 'roomaaaaaa01', jobId: 'jobaaaaaaaaaaaaa', confirm: true, credits_worst: 1 })).status === 409, 'run fixes: refused when the shown estimate does not match the marks');
check((await post({ action: 'run_fixes', roomId: 'roombbbbbb02', jobId: 'jobaaaaaaaaaaaaa', confirm: true, credits_worst: plj.estimate.credits_worst })).status === 400, 'run fixes: a job of another room is refused');
const rf = await post({ action: 'run_fixes', roomId: 'roomaaaaaa01', jobId: 'jobaaaaaaaaaaaaa', confirm: true, credits_worst: plj.estimate.credits_worst });
const rfj = await rf.json();
const jq = store.get('j:jobaaaaaaaaaaaaa')!.v as Job;
check(rf.status === 200 && jq.fixRequest?.status === 'queued' && jq.fixRequest.fixId === rfj.fixId && plans.has(fixPlanKey('jobaaaaaaaaaaaaa', rfj.fixId)), 'run fixes: plan stored privately, job carries the queued fix request');
check(readMarks(store.get('m:roomaaaaaa01')!.v).marks['2'].fixId === rfj.fixId, 'run fixes: the queued marks carry the fix id');
check((await post({ action: 'run_fixes', roomId: 'roomaaaaaa01', jobId: 'jobaaaaaaaaaaaaa', confirm: true, credits_worst: plj.estimate.credits_worst })).status === 409, 'run fixes: never queued twice');
check(!EMAIL.test(JSON.stringify(plans.get(fixPlanKey('jobaaaaaaaaaaaaa', rfj.fixId)))) && !JSON.stringify(plans.get(fixPlanKey('jobaaaaaaaaaaaaa', rfj.fixId))).includes('Hand me'), 'PRIVACY: the fix plan carries no email and no script text');
const lp = await post({ action: 'plan', roomId: 'roomaaaaaa01' });
check(lp.status === 409 || (await lp.json()).local, 'legacy rooms: no job, the plan is offered for a local run only');
check(staffName('staff:anthony.beedles@genovus.test') === 'Anthony' && !EMAIL.test(staffName('staff:x@y.io')) && staffName('agent:reviewer@1.4') === 'Reviewer Agent', 'PRIVACY: staff shown by first name, never the address');

// ---------------------------------------------------------------- COSTS.json + rollup
const doc = (over: Record<string, unknown> = {}) => ({
  schema: 'writers.costs/1', jobId: 'jobaaaaaaaaaaaaa', roomId: 'roomaaaaaa01', fixId: null, attempt: 1, started_at: '2026-12-15T02:10:00Z', updated_at: '2026-12-15T02:40:00Z', provider: 'runway', credit_usd: 0.01,
  estimate: { generations: 40, credits: 100, usd: 1 },
  stages: { plan: { llm_usd: 0.3, wall_s: 20 }, voice: { generations: 40, credits: 130, wall_s: 600, provider: 'runway' }, review: { gpu_s: 300, wall_s: 320 } },
  pods: [{ pod_id: 'ie1nbwq3xwoy8a', seconds: 1800, rate_usd_hr: 0.6, job_id: 'jobaaaaaaaaaaaaa' }], finished_minutes: 10, ...over,
});
const c1 = validateCosts(doc(), 'jobaaaaaaaaaaaaa') as CostsDoc;
check(typeof c1 === 'object' && c1.totals.credits === 130 && c1.totals.gpu_usd === 0.3 && c1.totals.usd === 1.9 && c1.pods[0].usd === 0.3, 'COSTS: totals recomputed server-side (credits x $0.01 + pod GPU + LLM)');
check(typeof validateCosts(doc({ schema: 'x' }), 'jobaaaaaaaaaaaaa') === 'string' && typeof validateCosts(doc(), 'jobbbbbbbbbbbbbb') === 'string' && typeof validateCosts(doc({ stages: { mystery: {} } }), 'jobaaaaaaaaaaaaa') === 'string', 'COSTS: wrong schema, another job, unknown stage refused');
const evil = validateCosts(doc({ note: 'writer@example.test', stages: { voice: { credits: 5, provider: 'w@example.test', who: 'Leah' } }, pods: [{ pod_id: 'a@b.c', seconds: 1 }] }), 'jobaaaaaaaaaaaaa');
check(typeof evil === 'object' && !EMAIL.test(JSON.stringify(evil)) && !JSON.stringify(evil).includes('Leah') && evil.pods.length === 0, 'PRIVACY: COSTS keeps whitelisted numbers and ids only (no emails, no names, no text)');
const noRate = validateCosts(doc({ pods: [{ pod_id: 'abcd1234', seconds: 3600 }] }), 'jobaaaaaaaaaaaaa') as CostsDoc;
check(noRate.pods[0].usd === null && noRate.pods[0].seconds === 3600, 'COSTS: an unknown GPU rate records seconds with $ null (no invented price)');
const K = { as_of: '', source: '', runway_credit_usd: 0.01, method: [], backfill_through: '2026-12-15T01:59:00Z',
  rooms: [{ roomId: 'roommatzo001', title: 'Pass the Matzo', writer: '', state: '', recorded_usd: 11.84, with_estimate_usd: 11.84, gpu_usd: 0, runway_credits: 1167, runway_not_recorded: [], llm_usd: null, rows: 0, minutes: 0, finished_minutes: 82.3, per_finished_min: null, per_finished_min_est: null, hours: {}, refused: {}, retakes: {}, reviewer: '', human_review_time: '', challenges: [], improve: [], actions: [], budget_credits: 450 },
    { roomId: 'roomaaaaaa01', title: 'IEW', writer: '', state: '', recorded_usd: 16.66, with_estimate_usd: 27.66, gpu_usd: 0, runway_credits: 1000, runway_not_recorded: [], llm_usd: null, rows: 0, minutes: 0, finished_minutes: 100, per_finished_min: null, per_finished_min_est: null, hours: {}, refused: {}, retakes: {}, reviewer: '', human_review_time: '', challenges: [], improve: [], actions: [], budget_credits: null }],
  shared_rnd: { usd: 5.12, gpu_usd: 0, runway_credits: 0, note: '' }, mvp: { recorded_usd: 71.35, with_estimate_usd: 82.35, excluded: [] }, projection: [], cross_cutting: [] } as unknown as RoomKpis;
const old = validateCosts(doc({ jobId: 'jobolddddddddddd', started_at: '2026-12-14T10:00:00Z' }), 'jobolddddddddddd') as CostsDoc;
const R = rollup(K, [c1, old]);
const mz = R.rooms.find((r) => r.roomId === 'roommatzo001')!, iew = R.rooms.find((r) => r.roomId === 'roomaaaaaa01')!;
check(mz.flagged && mz.overrun_pct === 159.3 && mz.label === 'backfilled', 'ROLLUP: Pass the Matzo 450 -> 1,167 credits is flagged (+159.3%, backfilled)');
check(iew.actual.usd === 16.66 + 1.9 && iew.actual.live_usd === 1.9 && iew.label === 'backfilled + live' && iew.jobs.find((j) => j.jobId === 'jobolddddddddddd')!.counted === false,
  'ROLLUP: a live fix job after the backfill adds on top; a job already in the backfill is shown but never double-counted');
check(iew.overrun_pct === 30 && iew.flagged && iew.budget.source === 'live estimate (live jobs only)', 'ROLLUP: budget vs actual like with like (live 100 -> 130 credits = +30%, flagged over 20%)');
check(iew.byStage!.voice!.credits === 130 && iew.per_finished_min === Math.round(((16.66 + 1.9) / 10) * 1000) / 1000, 'ROLLUP: cost by stage and the running cost per finished minute');
check(R.mvp.backfilled_usd === 71.35 && R.mvp.live_usd === 1.9 && R.mvp.total_usd === 73.25, 'ROLLUP: MVP = backfilled history + live');
check(!EMAIL.test(JSON.stringify(R)), 'PRIVACY: the rollup carries no email');


// ---------------------------------------------------------------- v2.2 (operator 2026-12-15): fold warnings, narrator marks, per-attempt costs
{
  const nar = L(7, 'Tori moves a few feet away - tone change.', 3, [], 'direction');
  check(typeof validateMark({ mark: 'keep' }, nar) === 'object' && typeof validateMark({ mark: 'redo' }, nar) === 'object', 'v2.2: narrator (direction) lines take Keep / Redo (521 and 225 are narration)');
  check(typeof validateMark({ mark: 'keep' }, lines.find((x) => x.i === 3)!) === 'string', 'v2.2: scene headings still take no marks');
  const ql = [L(1, 'A.'), L(2, 'B.'), L(4, 'C.', 2, ['leah']), L(5, 'D.', 2)];
  const qr = { checks: [{ id: 'spoken_fidelity', evidence: [{ status: 'fail', what: 'x', line: 1 }, { status: 'warn', what: 'y', line: 2 }] }, { id: 'completeness', evidence: [{ status: 'warn', what: 'z', line: 5 }] }] };
  const qe = readEar({ schema: 'writers.ear/1', jobId: 'jobaaaaaaaaaaaaa', fixId: null, at: '', open_engine: [4], fix_check: [] });
  const qq = buildEarQueue({ lines: ql, review: qr, ear: qe, marks: setMark(emptyMarks(), 5, { mark: 'keep' }, 'staff:a@b.io', NOW), preview: null, scenes: [] });
  const lev = Object.fromEntries(qq.items.map((x) => [x.line, x.level]));
  check(lev[1] === 'fail' && lev[2] === 'warn' && lev[4] === 'listen' && lev[5] === 'warn', 'v2.2: levels: a failed check = fail, open-engine = listen, warnings only = warn');
  check(qq.items.filter(earShown).map((x) => x.line).join(',') === '1,4,5', 'v2.2: the default view shows fails, must-listen lines and marked lines; unmarked warnings fold');
  const rls = releaseLines(qq.items);
  check(rls.length === 4 && rls.some((x) => x.line === 2 && x.level === 'warn' && !x.resolved), 'v2.2: folding changes the view only: a folded warning still counts for the release guard');
  check(costsKey('jobaaaaaaaaaaaaa', 12) === 'writers/costs/jobaaaaaaaaaaaaa-a12.json' && costsKey('jobaaaaaaaaaaaaa', 0) === 'writers/costs/jobaaaaaaaaaaaaa.json', 'v2.2: one costs doc per attempt (attempt 0 keeps the legacy key)');
  check(JSON.stringify(parseCostsKey('writers/costs/jobaaaaaaaaaaaaa-a3.json')) === '{"jobId":"jobaaaaaaaaaaaaa","attempt":3}' && parseCostsKey('writers/costs/jobaaaaaaaaaaaaa.json')!.attempt === null && parseCostsKey('writers/costs/../x.json') === null, 'v2.2: stored keys parse (per-attempt and legacy), nothing else');
  const at1 = validateCosts(doc({ attempt: 1 }), 'jobaaaaaaaaaaaaa') as CostsDoc, at2 = validateCosts(doc({ attempt: 2, started_at: '2026-12-15T03:10:00Z' }), 'jobaaaaaaaaaaaaa') as CostsDoc;
  const ded = dedupeAttempts([{ doc: at1, legacy: false }, { doc: at2, legacy: false }, { doc: at2, legacy: true }]);
  check(ded.length === 2, 'v2.2: a legacy doc of an attempt that also has its own doc is dropped (no double count)');
  const rw = rollup(K, ded).rooms.find((r) => r.roomId === 'roomaaaaaa01')!;
  check(rw.actual.live_usd === 3.8 && rw.jobs.length === 2 && rw.jobs.map((j) => j.attempt).join(',') === '1,2', 'v2.2: two attempts of one job are both counted (a re-run never erases the earlier spend)');
  const rerun = validateCosts(doc({ attempt: 3, estimate: null, stages: { retakes: { generations: 18, credits: 19 } } }), 'jobaaaaaaaaaaaaa') as CostsDoc;
  const rr = rollup(K, [rerun]).rooms.find((r) => r.roomId === 'roomaaaaaa01')!;
  check(rr.overrun_pct === null && rr.budget.credits === null && !rr.flagged, 'v2.2: a re-run with no estimate of its own claims no budget (no -99.5% against a full-room estimate)');
}

// ---------------------------------------------------------------- wiring (static)
const api = readFileSync(new URL('../app/api/console/writers/ear/route.ts', import.meta.url), 'utf8');
check(/earPOST/.test(api) && /export const dynamic = 'force-dynamic'/.test(api), 'API: the ear route is the staff handler');
const hs = readFileSync(new URL('../lib/writers-handlers.ts', import.meta.url), 'utf8');
check(!/staff_marks/.test(hs), 'PRIVACY: writer state routes never read or write staff_marks (fixed keys only)');

const rs = readFileSync(new URL('../lib/writers-registry-server.ts', import.meta.url), 'utf8');
check(/record: publicRecord\(/.test(rs) && /releasedBy: staffName\(/.test(rs) && /by: staffName\(w\.by\)/.test(rs) && /map\(\(x\) => \(\{ id: x\.id, text: x\.text, scene: x\.scene, at: x\.at \}\)\)/.test(rs),
  'PRIVACY: the cockpit API shows release/waiver authors by first name and drops note authors (no addresses)');
const es = readFileSync(new URL('../lib/writers-ear-server.ts', import.meta.url), 'utf8');
check(/by: staffName\(it\.mark\.by\)/.test(es) && /by: staffName\(job\.fixRequest\.by\)/.test(es), 'PRIVACY: marks and fix requests are shown by first name');
const ui = readFileSync(new URL('../components/enterprise/WritersEar.tsx', import.meta.url), 'utf8');
check(!/<(input|textarea)[^>]*value=\{it\.text/.test(ui) && ui.includes('className="wr-words">{it.text}') && ui.includes('wr_resume_${roomId}') && ui.includes('localStorage.setItem(key, String(it.line))') && (ui.match(/<audio\s+ref=/g) ?? []).length === 1 && !ui.includes('new Audio('),
  "player: the writer's words are read-only text (never an input); one audio element; resume is per room");
console.log(ok ? `\nALL ${n} PASS` : '\nFAILURES');
process.exit(ok ? 0 : 1);
