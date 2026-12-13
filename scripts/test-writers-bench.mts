// Tests for the staff-only Director bench (lib/writers-bench.ts). Fake deps: no server, no network, no Blob, no Claude.
//   node scripts/test-writers-bench.mts
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  BENCH_ADDENDUM, BENCH_CAP_USD, BENCH_SYSTEM, BENCH_WORST_USD, benchPOST, benchSchema, canonInput, committedUsd, emptyLedger,
  ledgerReserve, ledgerSettle, sha256Hex, type BenchDeps, type BenchResult, type Ledger,
} from '../lib/writers-bench.ts';
import { BENCH_FREEZE } from '../lib/writers-bench-freeze.ts';
import { DIRECT_SYSTEM, type DirectUsage } from '../lib/writers-direction.ts';

let ok = true, n = 0;
const check = (c: boolean, what: string) => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); ok &&= c; };
const sha = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;

// ---- parity with the frozen pilot harness (bench.py) ----
const S1text = readFileSync(new URL('./fixtures/bench-S1.input.json', import.meta.url), 'utf8');
const S1 = JSON.parse(S1text);
check(sha(BENCH_ADDENDUM) === BENCH_FREEZE.addendum_sha256, 'addendum is byte-identical to the frozen harness');
check(sha(BENCH_SYSTEM) === BENCH_FREEZE.system_sha256, 'production DIRECT_SYSTEM + addendum = frozen system prompt (TS and Python copies agree)');
check(BENCH_SYSTEM.startsWith(DIRECT_SYSTEM), 'bench system prompt starts with the production prompt');
check(sha(S1text) === BENCH_FREEZE.inputs.S1, 'fixture file hash = allowlist');
check(canonInput(S1)!.text === S1text && sha256Hex(canonInput(S1)!.text) === BENCH_FREEZE.inputs.S1, 'canonical TS form = Python canon() byte for byte');
const ids = (S1.roles as { id: string }[]).map((r) => r.id);
check(sha(JSON.stringify(sorted(benchSchema(ids)), null, 1)) === BENCH_FREEZE.schemas.S1, 'bench schema = frozen schema (production schema + test fields)');
check(Object.keys(BENCH_FREEZE.inputs).length === 12, 'allowlist holds exactly the 12 frozen fixtures');

// ---- ledger ----
let L: Ledger = emptyLedger();
const r1 = ledgerReserve(L, 'a', 'S1', 't');
check(r1.ok && committedUsd(r1.next) === BENCH_WORST_USD, 'reserve books the worst case');
check(!ledgerReserve(r1.next, 'a', 'S1', 't').ok, 'one paid call per runId');
const u = (usd: number): DirectUsage => ({ model: 'm', served_by: 'm', fallback: false, stop_reason: 'end_turn', input_tokens: 10, output_tokens: 20, usd_est: usd });
check(committedUsd(ledgerSettle(r1.next, 'a', u(0.3))) === 0.3, 'settle replaces the reservation with the actual');
check(committedUsd(ledgerSettle(r1.next, 'a', null)) === BENCH_WORST_USD, 'a failed call stays charged at the worst case');
L = { ...emptyLedger(), entries: { x: { at: 't', fixtureId: 'S1', reservedUsd: 0, actualUsd: BENCH_CAP_USD - BENCH_WORST_USD + 0.01, state: 'settled' } } };
check(!ledgerReserve(L, 'b', 'S1', 't').ok, 'refuses when the next worst case would pass $16');
L = { ...emptyLedger(), capUsd: 999 };
check(BENCH_CAP_USD === 16 && ledgerReserve(L, 'b', 'S1', 't').ok && committedUsd(ledgerReserve({ ...L, entries: { x: { at: 't', fixtureId: 'S1', reservedUsd: 0, actualUsd: 15.5, state: 'settled' } } }, 'b', 'S1', 't').next) === 15.5,
  'a stored cap above $16 is ignored (hard $16)');

// ---- handler ----
const TOKEN = 'x'.repeat(40);
function deps(over: Partial<BenchDeps> = {}) {
  const calls: unknown[] = [];
  let ledger = emptyLedger();
  const store = new Map<string, BenchResult>();
  const d: BenchDeps = {
    token: TOKEN, now: () => '2026-12-13T00:00:00Z',
    direct: async (x, opts) => { calls.push({ x, opts }); return { raw: { genre: 'drama', roles: [] }, usage: u(0.42) }; },
    updateLedger: async (f) => { const next = f(ledger); ledger = next; return next; },
    getResult: async (id) => store.get(id) ?? null,
    putResult: async (r) => { store.set(r.runId, r); },
    ...over,
  };
  return { d, calls, store, ledger: () => ledger };
}
const req = (body: unknown, auth = `Bearer ${TOKEN}`) => new Request('https://x/api/staff/bench/director', {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: auth }, body: JSON.stringify(body) });
const good = { runId: 'p1_S1_r1', fixtureId: 'S1', input: S1 };

{ const t = deps({ token: undefined }); check((await benchPOST(req(good), t.d)).status === 503 && !t.calls.length, 'no token configured: 503'); }
{ const t = deps({ token: 'short-token-under-32-chars' }); check((await benchPOST(req(good, 'Bearer short-token-under-32-chars'), t.d)).status === 503, 'token under 32 chars: 503'); }
{ const t = deps(); check((await benchPOST(req(good, 'Bearer ' + 'y'.repeat(40)), t.d)).status === 401 && !t.calls.length, 'wrong token: 401'); }
{ const t = deps(); check((await benchPOST(req({ ...good, fixtureId: 'Z9' }), t.d)).status === 400 && !t.calls.length, 'unknown fixture: 400, Claude never called'); }
{ const t = deps(); const tampered = { ...S1, body: S1.body.replace('a', 'b') };
  check((await benchPOST(req({ ...good, input: tampered }), t.d)).status === 400 && !t.calls.length, 'one changed character: 400, Claude never called'); }
{ const t = deps(); check((await benchPOST(req({ ...good, fixtureId: 'S2' }), t.d)).status === 400 && !t.calls.length, 'S1 text under the S2 id: 400'); }
{ const t = deps(); check((await benchPOST(req({ ...good, runId: '../x' }), t.d)).status === 400, 'runId path characters refused'); }
{ const t = deps(); const res = await benchPOST(req(good), t.d); const j = await res.json();
  const c = t.calls[0] as { opts: { system: string; schema: { required: string[] } } };
  check(res.status === 200 && j.ok && t.calls.length === 1, 'frozen input: one Claude call');
  check(c.opts.system === BENCH_SYSTEM && c.opts.schema.required.includes('evidence') && c.opts.schema.required.includes('states'), 'call carries the frozen prompt + test schema');
  check(t.store.get('p1_S1_r1')?.usage?.usd_est === 0.42 && committedUsd(t.ledger()) === 0.42 && j.ledger.committedUsd === 0.42, 'result stored, ledger settled at actual $');
  check(!JSON.stringify(t.ledger()).includes(S1.body.slice(0, 40)), 'no script text in the ledger');
  const again = await (await benchPOST(req(good), t.d)).json();
  check(again.already === true && t.calls.length === 1, 'repeat runId returns the stored result, never pays twice');
  check((await benchPOST(req({ ...good, fixtureId: 'S2', input: JSON.parse(readFileSync(new URL('./fixtures/bench-S1.input.json', import.meta.url), 'utf8')) }), t.d)).status === 400, 'stored runId cannot be replayed under another fixture'); }
{ const t = deps({ direct: async () => { throw new Error('upstream 529 overloaded'); } });
  const res = await benchPOST(req(good), t.d);
  check(res.status === 502 && committedUsd(t.ledger()) === BENCH_WORST_USD && t.store.get('p1_S1_r1')?.error?.includes('529') === true, 'failure: 502, recorded, stays charged at worst case'); }
{ const t = deps({ direct: async () => ({ raw: null, usage: { ...u(0.1), stop_reason: 'refusal' } }) });
  const j = await (await benchPOST(req(good), t.d)).json();
  check(j.ok === false && j.error === 'refused' && t.store.get('p1_S1_r1')?.raw === null, 'refusal recorded as a failure (counts in the denominator)'); }
{ const t = deps(); let st = emptyLedger();
  st = { ...st, entries: { x: { at: 't', fixtureId: 'S1', reservedUsd: 0, actualUsd: 15.5, state: 'settled' } } };
  t.d.updateLedger = async (f) => { st = f(st); return st; };
  const res = await benchPOST(req(good), t.d);
  check(res.status === 402 && !t.calls.length, 'budget: 402 before calling Claude'); }

console.log(`\n${ok ? 'ALL PASS' : 'FAILURES'} (${n} checks)`);
process.exit(ok ? 0 : 1);
