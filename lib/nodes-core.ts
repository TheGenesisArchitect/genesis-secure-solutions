// Enterprise shared task list (GEN-LOCAL-CORE-20261219, DEV ONLY): one task store that both Genovus machines reach over
// outbound HTTPS. Generalizes the Writer's Room lease protocol (lib/writers-worker.ts) without touching it: ETag
// compare-and-swap writes (mutateDoc), attempt fencing, lease expiry + reclaim, MAX_ATTEMPTS; plus the Mission Control
// order gate (depends, cancelled, running) and what two nodes need: scoped node identities, capability matching,
// a kind allowlist per role, fan-out / budget / timeout caps, checkpoints and cancellation.
//   POST /api/enterprise/nodes   Authorization: Bearer <that node's own token>
//   {action:'register', caps}                       the node record (role comes from the server registry, never the caller)
//   {action:'heartbeat', status?, beatS?}           lastBeat (+ live status: GPU/VRAM/temp/disk/RAM/uptime/busy task); returns cancelled leases
//   {action:'submit', kind, input?, depends?, timeoutMin?, budgetUsd?, requires?}   console roles only
//   {action:'claim', taskId?, status?, beatS?}      oldest claimable task this node may run (kind + caps + depends); with
//                                                   status it is also the node's heartbeat (one call a minute while idle)
// Presence (operator 2026-12-28): a node declares its beat interval (beatS, 60 s on the current clients); it is late
// after 1.5 missed beats and offline after 3 (90 s / 180 s). A record without beatS keeps the legacy 12-minute window.
// The task list is read through one small index (enterprise-dev/nodes/index.json, rewritten only when a task's status
// or holder changes) instead of listing every task on every claim: a Blob list is a billed operation, an index read
// is a cheap one. The index rebuilds itself from a list once an hour, so a lost index update heals on its own.
//   {action:'beat', taskId, leaseId, checkpoint?}   renew the lease, store a checkpoint (handed back on a reclaim)
//   {action:'complete', taskId, leaseId, result}    idempotent for the same lease
//   {action:'fail', taskId, leaseId, reason, retryable?}   retryable + attempts left = back to queued; else failed (escalated)
//   {action:'cancel', taskId}                       the submitting node only
//   {action:'list'}                                 nodes + tasks (no inputs/results bodies)
// Nothing here can spend money, touch production data or reach a Writer's Room key: storage is confined to
// enterprise-dev/nodes/ (guarded again in lib/nodes-deps.ts) and every task kind is a diagnostic.
// No server-only imports: scripts/test-nodes.mts runs the real rules on synthetic storage.
import { mutateDoc, readJsonBody, type Stored } from './writers-account-handlers.ts';
import { createHash } from 'node:crypto';
import { randomId, reviewerAuthorized } from './writers-accounts.ts';

// ---------------------------------------------------------------- registry (server-side truth)

export type Role = 'console' | 'compute';
export type NodeDef = { id: string; role: Role; tokenEnv: string; submit: boolean; run: readonly string[] };
/** The two machines. A token maps to exactly one node, so a node can never act as the other one. */
export const NODES: readonly NodeDef[] = [
  { id: 'node:lenovo-genesisarch', role: 'console', tokenEnv: 'NODE_TOKEN_LENOVO', submit: true, run: ['echo', 'diag.cpu'] },
  { id: 'node:desktop-sovi', role: 'compute', tokenEnv: 'NODE_TOKEN_DESKTOP', submit: false, run: ['echo', 'diag.cpu', 'diag.gpu'] },
];

export type Requires = { vramMbMin?: number; threadsMin?: number };
export type KindDef = { requires: Requires; maxTimeoutMin: number };
/** The only task kinds that exist (default deny). All are local diagnostics: no network, no spend, no client data. */
export const KINDS: Record<string, KindDef> = {
  echo: { requires: {}, maxTimeoutMin: 5 },
  'diag.cpu': { requires: { threadsMin: 4 }, maxTimeoutMin: 10 },
  // 10 GB floor: the desktop RTX 5070 (12 GB) qualifies, the laptop RTX 4050 (6 GB) does not
  'diag.gpu': { requires: { vramMbMin: 10_000 }, maxTimeoutMin: 10 },
};

export const LEASE_MS = 90_000;                 // a worker beats every ~20 s; 90 s without one = reclaimable
export const MAX_ATTEMPTS = 3;
export const MAX_OPEN_PER_SUBMITTER = 8;        // fan-out cap: queued + running tasks one node may have outstanding
export const MAX_BUDGET_USD = 0;                // GEN-LOCAL-CORE-20261219: incremental spend must stay 0
export const MAX_INPUT_BYTES = 8 * 1024, MAX_CHECKPOINT_BYTES = 4 * 1024, MAX_RESULT_BYTES = 16 * 1024;
export const TASK_ID = /^tk[a-z0-9]{14}$/;
const LEASE_ID = /^[a-z0-9]{24}$/;

// ---------------------------------------------------------------- records

export type Caps = { os?: string; cpuThreads?: number; ramMb?: number; gpu?: { name: string; vramMb: number } | null; client?: string };
/** Live machine status a node sends with its heartbeat (every number optional, range-checked; no free text but the task). */
export type NodeStatus = { gpuUtilPct?: number; vramUsedMb?: number; gpuTempC?: number; diskFreeGb?: number; ramFreeMb?: number;
  uptimeH?: number; busyTask?: string; busyKind?: string };
export type NodeRec = { schema: 'enterprise.node/1'; id: string; role: Role; caps: Caps; registeredAt: string; lastBeat: string; beats: number;
  status?: NodeStatus; statusAt?: string; beatS?: number };
/** Legacy presence window for a record that declares no beat interval (the 10-minute console refresh, 5-minute idle beats). */
export const NODE_ALIVE_MS = 12 * 60_000;
export const BEAT_S_MIN = 15, BEAT_S_MAX = 900;
export type NodeHealth = 'online' | 'late' | 'offline';
/** online until 1.5 beats are missed, late until 3 are, then offline; no beatS = the legacy 12-minute window */
export function nodeHealth(n: { lastBeat: string; beatS?: number }, nowMs: number): NodeHealth {
  const age = nowMs - Date.parse(n.lastBeat);
  if (!n.beatS) return age < NODE_ALIVE_MS ? 'online' : 'offline';
  return age < n.beatS * 1500 ? 'online' : age < n.beatS * 3000 ? 'late' : 'offline';
}
export type TaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type TaskEvent = { at: string; event: string; attempt: number; by?: string; detail?: string };
export type Task = {
  schema: 'enterprise.task/1'; taskId: string; kind: string; input: unknown; requires: Requires; depends: string[];
  submittedBy: string; createdAt: string; updatedAt: string; status: TaskStatus; attempt: number; timeoutMin: number; budgetUsd: number;
  lease: { id: string; by: string; until: string; startedAt: string } | null;
  checkpoint: unknown; result: unknown; error: string | null; escalated: boolean; history: TaskEvent[];
};

export const nodeKey = (id: string) => `enterprise-dev/nodes/nodes/${id.replace(/:/g, '_')}.json`;
export const taskKey = (id: string) => `enterprise-dev/nodes/tasks/${id}.json`;
export const TASK_PREFIX = 'enterprise-dev/nodes/tasks/';
export const INDEX_KEY = 'enterprise-dev/nodes/index.json';
export const INDEX_REBUILD_MS = 60 * 60_000;
export type IndexEntry = { status: TaskStatus; kind: string; by: string | null; submittedBy: string; createdAt: string };
export type TaskIndex = { schema: 'enterprise.index/1'; builtAt: string; tasks: Record<string, IndexEntry> };

export type NodesDeps = {
  /** the token for one env name (NODE_TOKEN_LENOVO / NODE_TOKEN_DESKTOP); unset = that node can't sign in */
  env: (name: string) => string | undefined;
  /** true on a production deployment: the endpoint refuses everything there, whatever the env holds */
  isProduction: () => boolean;
  read: (key: string) => Promise<Stored<unknown> | null>;
  /** etag null = create-only; 'conflict' when someone else wrote first */
  write: (key: string, value: unknown, etag: string | null) => Promise<'ok' | 'conflict'>;
  /** every key under TASK_PREFIX (used only to rebuild the index, at most hourly) */
  listTaskKeys: () => Promise<string[]>;
  now?: () => number;
  randomBytes?: (k: number) => Uint8Array;
};

const H = { 'cache-control': 'private, no-store' };
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: H });
const ERR = (status: number, error: string, extra: Record<string, unknown> = {}) => J({ error, ...extra }, status);
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v ?? null)).length;
const iso = (ms: number) => new Date(ms).toISOString();
const ev = (t: Task, nowMs: number, event: string, by?: string, detail?: string): TaskEvent[] =>
  [...t.history, { at: iso(nowMs), event, attempt: t.attempt, ...(by ? { by } : {}), ...(detail ? { detail: detail.slice(0, 200) } : {}) }].slice(-40);

// ---------------------------------------------------------------- pure rules

/** Every env name the route may read: each node's token and its _SHA256 enrollment. The real deps filter through this
 *  list, so a new identity form can never be added to nodeSecrets without the server being allowed to read it
 *  (2026-12-28: the filter allowed only the plain names, so the desktop's hash enrollment was always refused). */
export const NODE_ENV_NAMES: readonly string[] = NODES.flatMap((n) => [n.tokenEnv, `${n.tokenEnv}_SHA256`]);
const sha256hex = (s: string) => createHash('sha256').update(s).digest('hex');
/** A node is configured by its token (NODE_TOKEN_X) or, so the secret never has to leave the machine that made it, by
 *  only the token's SHA-256 (NODE_TOKEN_X_SHA256, 64 hex; see `enterprise-node.mjs enroll`). The plain token wins if both. */
function nodeSecrets(env: (n: string) => string | undefined) {
  return NODES.map((n) => {
    const tok = env(n.tokenEnv);
    const h = env(`${n.tokenEnv}_SHA256`)?.trim().toLowerCase();
    return { tok: tok && tok.length >= 24 ? tok : undefined, hash: h && /^[0-9a-f]{64}$/.test(h) ? h : undefined };
  });
}
export const nodeConfigured = (env: (n: string) => string | undefined) => nodeSecrets(env).some((s) => s.tok || s.hash);
/** Which node this bearer token is. null = no node (unknown, unset, or two nodes sharing a secret = misconfigured). */
export function nodeFor(header: string | null, env: (n: string) => string | undefined): NodeDef | null {
  const sec = nodeSecrets(env);
  const eff = sec.map((s) => s.hash ?? (s.tok ? sha256hex(s.tok) : ''));
  if (eff[0] && eff[0] === eff[1]) return null;
  const m = /^Bearer\s+(.+)$/.exec(header ?? '');
  const got = m ? m[1].trim() : '';
  const gotHash = got.length >= 24 ? sha256hex(got) : '';
  return NODES.find((n, i) => sec[i].tok ? reviewerAuthorized(header, sec[i].tok)
    : !!sec[i].hash && !!gotHash && reviewerAuthorized(`Bearer ${gotHash}`, sec[i].hash)) ?? null;
}

/** Does this node meet the task's requirements (the kind's floor merged with the task's own)? */
export function capsMeet(caps: Caps | undefined, r: Requires): boolean {
  if (r.vramMbMin && !((caps?.gpu?.vramMb ?? 0) >= r.vramMbMin)) return false;
  if (r.threadsMin && !((caps?.cpuThreads ?? 0) >= r.threadsMin)) return false;
  return true;
}

/** The claim gate (same rules as Mission Control orders.claim_block + the Writer's Room lease rule). null = claimable. */
export function claimBlock(t: Task, node: NodeDef, caps: Caps | undefined, states: Map<string, TaskStatus>, nowMs: number): string | null {
  if (!node.run.includes(t.kind)) return `role ${node.role} may not run ${t.kind}`;
  if (t.status === 'running') {
    const live = !!t.lease && Date.parse(t.lease.until) > nowMs;
    if (live) return t.lease!.by === node.id ? null : 'leased by another node';
    if (t.attempt >= MAX_ATTEMPTS) return `attempts exhausted (${MAX_ATTEMPTS})`;
  } else if (t.status !== 'queued') return `task is ${t.status}`;
  const blocked = t.depends.filter((d) => states.get(d) !== 'completed');
  if (blocked.length) return `blocked by ${blocked.join(',')}`;
  if (!capsMeet(caps, t.requires)) return 'node lacks the required capabilities';
  return null;
}

export function claimTask(t: Task, node: NodeDef, nowMs: number, leaseId: string): Task {
  if (t.status === 'running' && t.lease && t.lease.by === node.id && Date.parse(t.lease.until) > nowMs) return t;   // own live lease
  const reclaim = t.status === 'running';
  const next: Task = { ...t, status: 'running', attempt: t.attempt + 1, error: null, updatedAt: iso(nowMs),
    lease: { id: leaseId, by: node.id, until: iso(nowMs + LEASE_MS), startedAt: iso(nowMs) } };
  next.history = ev(next, nowMs, reclaim ? 'reclaimed' : 'claimed', node.id, reclaim ? `previous lease ${t.lease?.by ?? '?'} expired` : undefined);
  return next;
}

/** A call on a lease: it must be the current lease of a running task, inside its timeout. */
export function leaseCheck(t: Task, leaseId: string, nodeId: string, nowMs: number): 'ok' | 'stale' | 'expired' | 'cancelled' | 'timeout' | 'not running' {
  if (!t.lease || t.lease.id !== leaseId || t.lease.by !== nodeId) return 'stale';
  if (t.status === 'cancelled') return 'cancelled';
  if (t.status !== 'running') return 'not running';
  if (nowMs - Date.parse(t.lease.startedAt) > t.timeoutMin * 60_000) return 'timeout';
  return Date.parse(t.lease.until) > nowMs ? 'ok' : 'expired';
}

function cleanReq(x: unknown): Requires | string {
  if (x === undefined) return {};
  if (!x || typeof x !== 'object' || Array.isArray(x)) return 'requires: object';
  const o = x as Record<string, unknown>, r: Requires = {};
  for (const k of ['vramMbMin', 'threadsMin'] as const) {
    if (o[k] === undefined) continue;
    if (typeof o[k] !== 'number' || !Number.isInteger(o[k]) || (o[k] as number) < 0 || (o[k] as number) > 1_000_000) return `requires.${k}: integer`;
    r[k] = o[k] as number;
  }
  return r;
}

function cleanCaps(x: unknown): Caps {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e7 ? Math.round(v) : undefined);
  const str = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, 80) : undefined);
  const g = o.gpu && typeof o.gpu === 'object' ? (o.gpu as Record<string, unknown>) : null;
  return { os: str(o.os), cpuThreads: num(o.cpuThreads), ramMb: num(o.ramMb), client: str(o.client),
    gpu: g && str(g.name) && num(g.vramMb) !== undefined ? { name: str(g.name)!, vramMb: num(g.vramMb)! } : null };
}

export function cleanStatus(x: unknown): NodeStatus | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  const n = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 10) / 10 : undefined);
  const id = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9._:-]{1,40}$/.test(v) ? v : undefined);
  const s: NodeStatus = { gpuUtilPct: n(o.gpuUtilPct, 100), vramUsedMb: n(o.vramUsedMb, 1e6), gpuTempC: n(o.gpuTempC, 150),
    diskFreeGb: n(o.diskFreeGb, 1e6), ramFreeMb: n(o.ramFreeMb, 1e7), uptimeH: n(o.uptimeH, 1e5), busyTask: id(o.busyTask), busyKind: id(o.busyKind) };
  for (const k of Object.keys(s) as (keyof NodeStatus)[]) if (s[k] === undefined) delete s[k];
  return s;
}

/** the task as other nodes see it in `list` (no input / result / checkpoint bodies) */
export const taskView = (t: Task) => ({ taskId: t.taskId, kind: t.kind, status: t.status, attempt: t.attempt, submittedBy: t.submittedBy,
  depends: t.depends, requires: t.requires, lease: t.lease, error: t.error, escalated: t.escalated, createdAt: t.createdAt, updatedAt: t.updatedAt,
  events: t.history.length });

// ---------------------------------------------------------------- I/O helpers

async function readTask(d: NodesDeps, id: string): Promise<Stored<Task> | null> {
  const r = await d.read(taskKey(id));
  const t = r?.value as Task | undefined;
  return r && t && t.schema === 'enterprise.task/1' && t.taskId === id ? { value: t, etag: r.etag } : null;
}
async function readNode(d: NodesDeps, id: string): Promise<Stored<NodeRec> | null> {
  const r = await d.read(nodeKey(id));
  const n = r?.value as NodeRec | undefined;
  return r && n && n.schema === 'enterprise.node/1' && n.id === id ? { value: n, etag: r.etag } : null;
}
const taskMutate = (d: NodesDeps, id: string, fn: (t: Task) => Task | string) =>
  mutateDoc(() => readTask(d, id), (t, etag) => d.write(taskKey(id), t, etag), fn);
async function readTasks(d: NodesDeps, ids: string[]): Promise<Task[]> {
  return (await Promise.all(ids.map((id) => readTask(d, id)))).filter((x): x is Stored<Task> => !!x).map((x) => x.value);
}
const indexEntry = (t: Task): IndexEntry => ({ status: t.status, kind: t.kind, by: t.lease?.by ?? null, submittedBy: t.submittedBy, createdAt: t.createdAt });
const isIndex = (v: unknown): v is TaskIndex => !!v && (v as TaskIndex).schema === 'enterprise.index/1' && typeof (v as TaskIndex).tasks === 'object';
/** The task index; rebuilt from a list when missing or older than INDEX_REBUILD_MS (best-effort write: a lost race only
 *  means the next caller rebuilds again). */
export async function loadIndex(d: NodesDeps, nowMs: number): Promise<TaskIndex> {
  const r = await d.read(INDEX_KEY);
  if (r && isIndex(r.value) && nowMs - Date.parse(r.value.builtAt) < INDEX_REBUILD_MS) return r.value;
  const ids = (await d.listTaskKeys()).map((k) => k.slice(TASK_PREFIX.length, -'.json'.length)).filter((id) => TASK_ID.test(id));
  const idx: TaskIndex = { schema: 'enterprise.index/1', builtAt: iso(nowMs),
    tasks: Object.fromEntries((await readTasks(d, ids)).map((t) => [t.taskId, indexEntry(t)])) };
  await d.write(INDEX_KEY, idx, r ? r.etag : null).catch(() => 'conflict');
  return idx;
}
/** Record a task's status / holder in the index (compare-and-swap; skipped when nothing the index holds changed). */
async function indexPut(d: NodesDeps, t: Task): Promise<void> {
  const e = indexEntry(t);
  for (let i = 0; i < 6; i++) {
    if (i) await new Promise((ok) => setTimeout(ok, 100 * i));
    const r = await d.read(INDEX_KEY);
    const cur: TaskIndex = r && isIndex(r.value) ? r.value : { schema: 'enterprise.index/1', builtAt: iso(0), tasks: {} };   // builtAt 0 = rebuild on next load
    if (JSON.stringify(cur.tasks[t.taskId]) === JSON.stringify(e)) return;
    const next: TaskIndex = { ...cur, tasks: { ...cur.tasks, [t.taskId]: e } };
    if ((await d.write(INDEX_KEY, next, r ? r.etag : null).catch(() => 'conflict' as const)) === 'ok') return;
  }
  // still racing after 6 tries: the hourly rebuild picks it up
}
/** taskMutate plus the index update */
async function taskMutateIx(d: NodesDeps, id: string, fn: (t: Task) => Task | string) {
  const res = await taskMutate(d, id, fn);
  if (res.ok) await indexPut(d, res.value);
  return res;
}
/** a heartbeat's node record: lastBeat, beats, and (when sent) live status and the declared beat interval */
function beatRec(cur: NodeRec, b: Record<string, unknown>, nowMs: number): NodeRec {
  const rec: NodeRec = { ...cur, lastBeat: iso(nowMs), beats: cur.beats + 1 };
  const st = cleanStatus(b.status);
  if (st) { rec.status = st; rec.statusAt = iso(nowMs); }
  const bs = Number(b.beatS);
  if (b.beatS !== undefined && Number.isInteger(bs) && bs >= BEAT_S_MIN && bs <= BEAT_S_MAX) rec.beatS = bs;
  return rec;
}

// ---------------------------------------------------------------- the endpoint

export async function nodesPOST(req: Request, d: NodesDeps): Promise<Response> {
  if (d.isProduction()) return ERR(503, 'the shared task list is dev-only');
  if (!nodeConfigured(d.env)) return ERR(503, 'no node is configured');
  const node = nodeFor(req.headers.get('authorization'), d.env);
  if (!node) return ERR(401, 'not authorized');
  const r = await readJsonBody(req, 32 * 1024);
  if (!r.ok) return r.res;
  const b = r.body;
  const nowMs = (d.now ?? Date.now)();
  const rnd = (n: number) => randomId(n, d.randomBytes);

  if (b.action === 'register' || b.action === 'heartbeat') {
    const cur = await readNode(d, node.id);
    if (b.action === 'heartbeat' && !cur) return ERR(409, 'register first');
    const base: NodeRec = cur ? { ...cur.value, role: node.role, ...(b.action === 'register' ? { caps: cleanCaps(b.caps) } : {}) }
      : { schema: 'enterprise.node/1', id: node.id, role: node.role, caps: cleanCaps(b.caps), registeredAt: iso(nowMs), lastBeat: iso(nowMs), beats: 0 };
    const rec = beatRec(base, b, nowMs);
    if ((await d.write(nodeKey(node.id), rec, cur ? cur.etag : null)) !== 'ok') return ERR(409, 'busy, retry');
    const cancelled = b.action === 'heartbeat'
      ? Object.entries((await loadIndex(d, nowMs)).tasks).filter(([, e]) => e.status === 'cancelled' && e.by === node.id).map(([id]) => id) : [];
    return J({ node: { id: rec.id, role: rec.role, run: node.run, submit: node.submit }, lastBeat: rec.lastBeat, beats: rec.beats, beatS: rec.beatS ?? null, cancelled });
  }

  if (b.action === 'submit') {
    if (!node.submit) return ERR(403, `role ${node.role} may not submit tasks`);
    const kind = typeof b.kind === 'string' ? b.kind : '';
    const k = KINDS[kind];
    if (!k) return ERR(400, `unknown task kind: ${kind.slice(0, 40)} (allowed: ${Object.keys(KINDS).join(', ')})`);
    if (bytes(b.input) > MAX_INPUT_BYTES) return ERR(413, 'input too large');
    const req2 = cleanReq(b.requires);
    if (typeof req2 === 'string') return ERR(400, req2);
    const requires: Requires = { ...k.requires };
    for (const key of ['vramMbMin', 'threadsMin'] as const) if (req2[key] !== undefined) requires[key] = Math.max(requires[key] ?? 0, req2[key]!);
    const timeoutMin = b.timeoutMin === undefined ? k.maxTimeoutMin : Number(b.timeoutMin);
    if (!Number.isInteger(timeoutMin) || timeoutMin < 1 || timeoutMin > k.maxTimeoutMin) return ERR(400, `timeoutMin: 1-${k.maxTimeoutMin} for ${kind}`);
    const budgetUsd = b.budgetUsd === undefined ? 0 : Number(b.budgetUsd);
    if (!Number.isFinite(budgetUsd) || budgetUsd < 0 || budgetUsd > MAX_BUDGET_USD) return ERR(400, `budgetUsd: at most ${MAX_BUDGET_USD} (no incremental spend is authorized)`);
    const depends = b.depends === undefined ? [] : b.depends;
    if (!Array.isArray(depends) || depends.length > 8 || !depends.every((x) => typeof x === 'string' && TASK_ID.test(x))) return ERR(400, 'depends: up to 8 task ids');
    const idx = await loadIndex(d, nowMs);
    const open = Object.values(idx.tasks).filter((e) => e.submittedBy === node.id && (e.status === 'queued' || e.status === 'running')).length;
    if (open >= MAX_OPEN_PER_SUBMITTER) return ERR(429, `fan-out cap: ${MAX_OPEN_PER_SUBMITTER} open tasks per node`);
    const known = new Set(Object.keys(idx.tasks));
    const missing = (depends as string[]).filter((x) => !known.has(x));
    if (missing.length) return ERR(400, `unknown dependency: ${missing.join(',')}`);
    const t: Task = { schema: 'enterprise.task/1', taskId: 'tk' + rnd(14), kind, input: b.input ?? null, requires, depends: depends as string[],
      submittedBy: node.id, createdAt: iso(nowMs), updatedAt: iso(nowMs), status: 'queued', attempt: 0, timeoutMin, budgetUsd,
      lease: null, checkpoint: null, result: null, error: null, escalated: false, history: [] };
    t.history = ev(t, nowMs, 'submitted', node.id);
    if ((await d.write(taskKey(t.taskId), t, null)) !== 'ok') return ERR(409, 'id collision, retry');
    await indexPut(d, t);
    return J({ task: taskView(t) }, 201);
  }

  if (b.action === 'claim') {
    const me = await readNode(d, node.id);
    const caps = me?.value.caps;
    if (!me || !caps) return ERR(409, 'register first');
    // an idle worker's claim carries its status: it is the node's heartbeat too (one write, no separate call)
    if (b.status !== undefined) await d.write(nodeKey(node.id), beatRec(me.value, b, nowMs), me.etag).catch(() => 'conflict');
    const idx = await loadIndex(d, nowMs);
    const states = new Map(Object.entries(idx.tasks).map(([id, e]) => [id, e.status] as const));
    let ids: string[];
    if (b.taskId !== undefined) {
      if (typeof b.taskId !== 'string' || !TASK_ID.test(b.taskId)) return ERR(400, 'bad task id');
      const t = (await readTask(d, b.taskId))?.value;
      if (!t) return ERR(404, 'no such task');
      states.set(t.taskId, t.status);
      const why = claimBlock(t, node, caps, states, nowMs);
      if (why) return ERR(409, why, { task: taskView(t) });
      ids = [t.taskId];
    } else {
      // only tasks the index says could be claimable are read (queued, or running and maybe past its lease)
      const cand = Object.entries(idx.tasks).filter(([, e]) => node.run.includes(e.kind) && (e.status === 'queued' || e.status === 'running'))
        .sort(([, a], [, c]) => a.createdAt.localeCompare(c.createdAt)).map(([id]) => id);
      if (!cand.length) return J({ claimed: null });
      const tasks = await readTasks(d, cand);
      for (const t of tasks) states.set(t.taskId, t.status);
      ids = tasks.filter((t) => !claimBlock(t, node, caps, states, nowMs)).map((t) => t.taskId);
      if (!ids.length) return J({ claimed: null });
    }
    for (const id of ids) {
      const leaseId = rnd(24);
      const res = await taskMutateIx(d, id, (t) => claimBlock(t, node, caps, states, nowMs) ?? claimTask(t, node, nowMs, leaseId));
      if (res.ok) {
        const t = res.value;
        return J({ claimed: { taskId: t.taskId, kind: t.kind, input: t.input, leaseId: t.lease!.id, leaseUntil: t.lease!.until, attempt: t.attempt,
          timeoutMin: t.timeoutMin, checkpoint: t.checkpoint } });
      }
      if (b.taskId !== undefined) return ERR(409, res.reason);
    }
    return J({ claimed: null });
  }

  if (b.action === 'beat' || b.action === 'complete' || b.action === 'fail') {
    const taskId = typeof b.taskId === 'string' && TASK_ID.test(b.taskId) ? b.taskId : null;
    const leaseId = typeof b.leaseId === 'string' && LEASE_ID.test(b.leaseId) ? b.leaseId : null;
    if (!taskId || !leaseId) return ERR(400, 'taskId and leaseId');
    const payload = b.action === 'beat' ? b.checkpoint : b.action === 'complete' ? b.result : null;
    if (b.action === 'beat' && b.checkpoint !== undefined && bytes(b.checkpoint) > MAX_CHECKPOINT_BYTES) return ERR(413, 'checkpoint too large');
    if (b.action === 'complete' && bytes(b.result) > MAX_RESULT_BYTES) return ERR(413, 'result too large');
    let timedOut = false;
    const res = await (b.action === 'beat' ? taskMutate : taskMutateIx)(d, taskId, (t) => {
      // an idempotent repeat of the call that finished this lease
      if (b.action === 'complete' && t.status === 'completed' && t.lease?.id === leaseId) return t;
      const lc = leaseCheck(t, leaseId, node.id, nowMs);
      if (lc === 'timeout') {
        timedOut = true;
        return { ...t, status: 'failed', error: `timeout after ${t.timeoutMin} min`, escalated: true, updatedAt: iso(nowMs), history: ev(t, nowMs, 'timed out', node.id) };
      }
      if (lc !== 'ok') return lc;
      const lease = { ...t.lease!, until: iso(nowMs + LEASE_MS) };
      if (b.action === 'beat') return { ...t, lease, updatedAt: iso(nowMs), ...(payload !== undefined ? { checkpoint: payload } : {}) };
      if (b.action === 'complete') return { ...t, lease, status: 'completed', result: payload ?? null, updatedAt: iso(nowMs), history: ev(t, nowMs, 'completed', node.id) };
      const reason = typeof b.reason === 'string' ? b.reason.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, 300) : 'failed';
      const again = b.retryable === true && t.attempt < MAX_ATTEMPTS;
      return again
        ? { ...t, status: 'queued', lease: null, error: reason, updatedAt: iso(nowMs), history: ev(t, nowMs, 'failed, requeued', node.id, reason) }
        : { ...t, lease, status: 'failed', error: reason, escalated: true, updatedAt: iso(nowMs), history: ev(t, nowMs, 'failed, escalated', node.id, reason) };
    });
    if (!res.ok) return ERR(res.reason === 'missing' ? 404 : 409, res.reason === 'missing' ? 'no such task' : res.reason);
    if (timedOut && b.action === 'beat') await indexPut(d, res.value);
    if (timedOut) return ERR(409, 'timeout', { task: taskView(res.value) });
    return J({ ok: true, task: taskView(res.value) });
  }

  if (b.action === 'cancel') {
    const taskId = typeof b.taskId === 'string' && TASK_ID.test(b.taskId) ? b.taskId : null;
    if (!taskId) return ERR(400, 'taskId');
    const res = await taskMutateIx(d, taskId, (t) => {
      if (t.submittedBy !== node.id) return 'only the submitting node may cancel';
      if (t.status === 'cancelled') return t;
      if (t.status !== 'queued' && t.status !== 'running') return `task is ${t.status}`;
      return { ...t, status: 'cancelled', updatedAt: iso(nowMs), history: ev(t, nowMs, 'cancelled', node.id) };
    });
    if (!res.ok) return ERR(res.reason === 'missing' ? 404 : 409, res.reason);
    return J({ ok: true, task: taskView(res.value) });
  }

  if (b.action === 'list') {
    const nodes = (await Promise.all(NODES.map((n) => readNode(d, n.id)))).filter((x): x is Stored<NodeRec> => !!x)
      .map(({ value: n }) => { const health = nodeHealth(n, nowMs);
        return { id: n.id, role: n.role, caps: n.caps, lastBeat: n.lastBeat, beats: n.beats, beatS: n.beatS ?? null, health, alive: health !== 'offline',
          status: n.status ?? null, statusAt: n.statusAt ?? null }; });
    const idx = await loadIndex(d, nowMs);
    const recent = Object.entries(idx.tasks).sort(([, a], [, c]) => c.createdAt.localeCompare(a.createdAt)).slice(0, 100).map(([id]) => id);
    const tasks = (await readTasks(d, recent)).sort((a, c) => c.createdAt.localeCompare(a.createdAt));
    const own = (t: Task) => t.submittedBy === node.id || t.lease?.by === node.id;
    return J({ nodes, tasks: tasks.map((t) => ({ ...taskView(t), ...(own(t) ? { result: t.result, checkpoint: t.checkpoint, history: t.history } : {}) })) });
  }

  return ERR(400, 'unknown action');
}
