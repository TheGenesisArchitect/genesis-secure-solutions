// Staff-only Director bench (Qwen4 pilot v0.1, Claude baseline arm). Pure: no server imports, so
// scripts/test-writers-bench.mts runs the real rules with fake deps.
//   POST /api/staff/bench/director   Authorization: Bearer $WRITERS_BENCH_TOKEN (unset or < 32 chars: 503, every call refused)
//   body {runId, fixtureId, input: {body, kind, roles[{id,name,lines}], title}}
// Only the 12 frozen synthetic inputs are accepted: the canonical JSON of `input` must hash to the fixture's frozen sha256
// (lib/writers-bench-freeze.ts, embedded at build). Anything else is a 400 and Claude is never called.
// The call is the production one (lib/writers-direct-claude.ts directClaude) with the production system prompt + a frozen
// test addendum and the production schema + test-only fields. Spend: a server-side ledger reserves the worst case per call
// and refuses past the $16 cap; a call that fails after reservation stays charged at the worst case (conservative).
// Results go to private Blob writers/bench/<runId>/result.json and back to the caller. Nothing logs script text.
import { createHash } from 'node:crypto';
import { reviewerAuthorized } from './writers-accounts.ts';
import { readJsonBody } from './writers-account-handlers.ts';
import { DIRECT_SYSTEM, directSchema, parseDirectInput, usdEst, validateDirection, type DirectInput, type DirectUsage } from './writers-direction.ts';
import { BENCH_FREEZE } from './writers-bench-freeze.ts';

export const BENCH_CAP_USD = 16;
/** worst case per call, reserved before calling: 60K input tokens (frozen inputs are <= ~35K) + the 32K output ceiling */
export const BENCH_WORST_USD = usdEst(60_000, 32_000);
export const BENCH_RUN_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const benchResultKey = (runId: string) => `writers/bench/${runId}/result.json`;
export const BENCH_LEDGER_KEY = 'writers/bench/ledger.json';

/** Must stay byte-identical to the pilot harness (bench.py ADDENDUM); the test checks it against the frozen hash. */
export const BENCH_ADDENDUM = '\n\nTEST FIELDS (internal evaluation; answer them as carefully as the creative fields):\n'
  + '- evidence: for every role, one entry whose quote is copied EXACTLY, character for character, from the script body and supports the role note, with the number of the scene the quote is in. Never paraphrase inside a quote.\n'
  + '- relations: every relationship the dialogue states explicitly between two speaking roles. Types: sibling, spouse, friend, rival (symmetric); parent_of, employer_of (from = the parent/employer); owes_money_to (from = the debtor). Give the scene number where it is stated and an exact quote.\n'
  + '- secret: the one secret that a character confides; who holds it; every role who is told it on screen, with the scene number and an exact quote of the telling line. Roles who never hear it are not listed.\n'
  + '- states: for every scene and every role who speaks in it, the single dominant emotion from the list.';
export const BENCH_SYSTEM = DIRECT_SYSTEM + BENCH_ADDENDUM;
const REL_TYPES = ['sibling', 'spouse', 'friend', 'rival', 'parent_of', 'employer_of', 'owes_money_to'];
const EMOTIONS = ['calm', 'angry', 'afraid', 'joyful', 'grieving', 'suspicious', 'hopeful'];

/** Production schema + the test-only fields (same shape as bench.py schema()). */
export function benchSchema(roleIds: string[]) {
  const base = directSchema(roleIds);
  const s = { type: 'string' } as const, i = { type: 'integer' } as const, rid = { type: 'string', enum: roleIds };
  const obj = (required: string[], properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required, properties });
  return {
    ...base,
    required: [...base.required, 'evidence', 'relations', 'secret', 'states'],
    properties: {
      ...base.properties,
      evidence: { type: 'array', items: obj(['role', 'claim', 'scene', 'quote'], { role: rid, claim: s, scene: i, quote: s }) },
      relations: { type: 'array', items: obj(['from', 'to', 'type', 'scene', 'quote'], { from: rid, to: rid, type: { type: 'string', enum: REL_TYPES }, scene: i, quote: s }) },
      secret: obj(['summary', 'holder', 'learners'], { summary: s, holder: rid, learners: { type: 'array', items: obj(['id', 'scene', 'quote'], { id: rid, scene: i, quote: s }) } }),
      states: { type: 'array', items: obj(['scene', 'role', 'state'], { scene: i, role: rid, state: { type: 'string', enum: EMOTIONS } }) },
    },
  };
}

/** Canonical form (= bench.py canon(direct_input)): fixed key order, roles reduced to {id,name,lines}. null if mistyped. */
export function canonInput(v: unknown): { text: string; input: Record<string, unknown> } | null {
  const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : null) as Record<string, unknown> | null;
  if (!o || typeof o.body !== 'string' || typeof o.kind !== 'string' || typeof o.title !== 'string' || !Array.isArray(o.roles)) return null;
  const roles: { id: string; name: string; lines: number }[] = [];
  for (const r of o.roles as unknown[]) {
    const x = (r ?? {}) as Record<string, unknown>;
    if (typeof x.id !== 'string' || typeof x.name !== 'string' || typeof x.lines !== 'number' || !Number.isInteger(x.lines)) return null;
    roles.push({ id: x.id, name: x.name, lines: x.lines });
  }
  const input = { body: o.body, kind: o.kind, roles, title: o.title };
  return { text: JSON.stringify(input), input };
}
export const sha256Hex = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');

// ---------- ledger (pure; deps persist it with a compare-and-set) ----------
export type LedgerEntry = { at: string; fixtureId: string; reservedUsd: number; actualUsd: number | null; state: 'reserved' | 'settled' | 'unknown';
  input_tokens?: number; output_tokens?: number };
export type Ledger = { schema: 'writers.bench_ledger/1'; capUsd: number; entries: Record<string, LedgerEntry> };
export const emptyLedger = (): Ledger => ({ schema: 'writers.bench_ledger/1', capUsd: BENCH_CAP_USD, entries: {} });
/** committed = settled actuals + every open or unknown reservation at its worst case */
export const committedUsd = (l: Ledger) => Object.values(l.entries).reduce((a, e) => a + (e.state === 'settled' ? e.actualUsd ?? 0 : e.reservedUsd), 0);
export const ledgerView = (l: Ledger) => ({ capUsd: l.capUsd, committedUsd: +committedUsd(l).toFixed(4), calls: Object.keys(l.entries).length });

export function ledgerReserve(l: Ledger, runId: string, fixtureId: string, at: string, worst = BENCH_WORST_USD): { ok: boolean; next: Ledger } {
  if (l.entries[runId]) return { ok: false, next: l };                                   // one paid call per runId, ever
  if (committedUsd(l) + worst > Math.min(l.capUsd, BENCH_CAP_USD) + 1e-9) return { ok: false, next: l };
  return { ok: true, next: { ...l, entries: { ...l.entries, [runId]: { at, fixtureId, reservedUsd: worst, actualUsd: null, state: 'reserved' } } } };
}
export function ledgerSettle(l: Ledger, runId: string, usage: DirectUsage | null): Ledger {
  const e = l.entries[runId];
  if (!e) return l;
  const next: LedgerEntry = usage
    ? { ...e, state: 'settled', actualUsd: usage.usd_est, input_tokens: usage.input_tokens, output_tokens: usage.output_tokens }
    : { ...e, state: 'unknown' };                                                        // failed after reserving: keep the worst case
  return { ...l, entries: { ...l.entries, [runId]: next } };
}

export type BenchResult = { schema: 'writers.bench_result/1'; runId: string; fixtureId: string; inputSha256: string; at: string;
  raw: unknown | null; direction: ReturnType<typeof validateDirection> | null; usage: DirectUsage | null; error?: string };
export type BenchDeps = {
  token: string | undefined;
  now: () => string;
  direct: (x: DirectInput, opts: { system: string; schema: Record<string, unknown> }) => Promise<{ raw: unknown | null; usage: DirectUsage }>;
  /** atomically apply f to the stored ledger (compare-and-set loop); returns the ledger that was written */
  updateLedger: (f: (l: Ledger) => Ledger) => Promise<Ledger>;
  getResult: (runId: string) => Promise<BenchResult | null>;
  putResult: (r: BenchResult) => Promise<void>;
};

const J = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const ERR = (status: number, error: string, extra: Record<string, unknown> = {}) => J({ error, ...extra }, status);

export async function benchPOST(req: Request, d: BenchDeps): Promise<Response> {
  if (!d.token || d.token.length < 32) return ERR(503, 'bench disabled');
  if (!reviewerAuthorized(req.headers.get('authorization'), d.token)) return ERR(401, 'not authorized');
  const r = await readJsonBody(req, 2 * 1024 * 1024);
  if (!r.ok) return r.res;
  const b = r.body;
  const runId = typeof b.runId === 'string' && BENCH_RUN_ID.test(b.runId) ? b.runId : null;
  if (!runId) return ERR(400, 'runId: 1-64 of A-Z a-z 0-9 _ -');
  const fixtureId = typeof b.fixtureId === 'string' ? b.fixtureId : '';
  const want = (BENCH_FREEZE.inputs as Record<string, string>)[fixtureId];
  if (!want) return ERR(400, 'fixture not on the frozen allowlist');
  const c = canonInput(b.input);
  const got = c ? sha256Hex(c.text) : '';
  if (!c || got !== want) return ERR(400, 'input does not match the frozen fixture');       // Claude is never called
  const x = parseDirectInput(c.input);
  if (typeof x === 'string') return ERR(400, x);
  const have = await d.getResult(runId);
  if (have) return have.fixtureId === fixtureId ? J({ ok: !have.error, already: true, ...have }) : ERR(409, 'runId used for another fixture');
  const at = d.now();
  let refused = false;
  const l1 = await d.updateLedger((l) => { const t = ledgerReserve(l, runId, fixtureId, at); refused = !t.ok; return t.next; });
  if (refused) return ERR(402, 'bench budget: the next call could pass the cap', { ledger: ledgerView(l1) });
  const roleIds = x.roles.map((ro) => ro.id);
  let out: { raw: unknown | null; usage: DirectUsage };
  try {
    out = await d.direct(x, { system: BENCH_SYSTEM, schema: benchSchema(roleIds) as unknown as Record<string, unknown> });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const l2 = await d.updateLedger((l) => ledgerSettle(l, runId, null));
    const rec: BenchResult = { schema: 'writers.bench_result/1', runId, fixtureId, inputSha256: got, at, raw: null, direction: null, usage: null, error: msg.slice(0, 120) };
    await d.putResult(rec);
    return ERR(502, `director failed: ${msg.slice(0, 80)}`, { ledger: ledgerView(l2) });
  }
  const l2 = await d.updateLedger((l) => ledgerSettle(l, runId, out.usage));
  const rec: BenchResult = { schema: 'writers.bench_result/1', runId, fixtureId, inputSha256: got, at, raw: out.raw,
    direction: out.raw == null ? null : validateDirection(out.raw, x), usage: out.usage, ...(out.raw == null ? { error: 'refused' } : {}) };
  await d.putResult(rec);
  return J({ ok: out.raw != null, already: false, ...rec, ledger: ledgerView(l2) });
}
