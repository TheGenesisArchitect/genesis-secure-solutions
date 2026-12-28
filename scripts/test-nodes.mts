// Tests for the Enterprise shared task list (lib/nodes-core.ts): scoped node identities, roles, kind allowlist,
// capability routing (the 6 GB laptop can't take the GPU task), depends, fan-out / budget / timeout caps, leases with
// ETag compare-and-swap, stale-lease fencing, reclaim with checkpoint resume, retry vs escalation, cancellation, and the
// production / unconfigured refusals. Synthetic in-memory store with real ETags; no server, no network, no Blob.
//   node scripts/test-nodes.mts
import assert from 'node:assert/strict';
import fs2 from 'node:fs';
import {
  nodesPOST, nodeFor, NODE_ENV_NAMES, KINDS, LEASE_MS, NODE_ALIVE_MS, MAX_ATTEMPTS, MAX_OPEN_PER_SUBMITTER, TASK_PREFIX, type NodesDeps,
} from '../lib/nodes-core.ts';

const LENOVO = 'L'.repeat(8) + 'lenovo-token-0123456789';
const DESKTOP = 'D'.repeat(8) + 'desktop-token-0123456789';
const LAPTOP_CAPS = { os: 'win32', cpuThreads: 8, ramMb: 16068, gpu: { name: 'NVIDIA GeForce RTX 4050 Laptop GPU', vramMb: 6141 } };
const DESKTOP_CAPS = { os: 'win32', cpuThreads: 28, ramMb: 32557, gpu: { name: 'NVIDIA GeForce RTX 5070', vramMb: 12227 } };

function harness(over: Partial<NodesDeps> = {}) {
  const store = new Map<string, { value: string; etag: string }>();
  let n = 0, clock = Date.parse('2026-12-19T23:00:00Z'), seed = 1;
  const env: Record<string, string | undefined> = { NODE_TOKEN_LENOVO: LENOVO, NODE_TOKEN_DESKTOP: DESKTOP };
  const d: NodesDeps = {
    env: (k) => env[k],
    isProduction: () => false,
    read: async (k) => { const r = store.get(k); return r ? { value: JSON.parse(r.value), etag: r.etag } : null; },
    write: async (k, v, etag) => {
      const cur = store.get(k);
      if (etag === null ? !!cur : !cur || cur.etag !== etag) return 'conflict';
      store.set(k, { value: JSON.stringify(v), etag: `"e${++n}"` });
      return 'ok';
    },
    listTaskKeys: async () => [...store.keys()].filter((k) => k.startsWith(TASK_PREFIX)),
    now: () => clock,
    randomBytes: (k) => Uint8Array.from({ length: k }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 252),
    ...over,
  };
  const call = async (token: string | null, body: unknown) => {
    const res = await nodesPOST(new Request('https://x/api/enterprise/nodes', {
      method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
    }), d);
    return { status: res.status, body: await res.json() as any };
  };
  return { d, env, store, call, tick: (ms: number) => { clock += ms; } };
}

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); passed++; console.log(`ok   ${name}`); }
  catch (e) { console.log(`FAIL ${name}`); throw e; }
}

async function registered() {
  const h = harness();
  assert.equal((await h.call(LENOVO, { action: 'register', caps: LAPTOP_CAPS })).status, 200);
  assert.equal((await h.call(DESKTOP, { action: 'register', caps: DESKTOP_CAPS })).status, 200);
  return h;
}

await test('identity: each token is exactly one node; equal tokens or no token = nobody', async () => {
  const env = (m: Record<string, string>) => (k: string) => m[k];
  assert.equal(nodeFor(`Bearer ${LENOVO}`, env({ NODE_TOKEN_LENOVO: LENOVO, NODE_TOKEN_DESKTOP: DESKTOP }))?.id, 'node:lenovo-genesisarch');
  assert.equal(nodeFor(`Bearer ${DESKTOP}`, env({ NODE_TOKEN_LENOVO: LENOVO, NODE_TOKEN_DESKTOP: DESKTOP }))?.id, 'node:desktop-sovi');
  assert.equal(nodeFor(`Bearer ${LENOVO}`, env({ NODE_TOKEN_LENOVO: LENOVO, NODE_TOKEN_DESKTOP: LENOVO })), null);
  assert.equal(nodeFor('Bearer nope-nope-nope-nope-nope-nope', env({ NODE_TOKEN_LENOVO: LENOVO })), null);
  assert.equal(nodeFor(`Bearer ${LENOVO}`, env({ NODE_TOKEN_LENOVO: 'short' })), null);
});

await test('identity by hash: a node enrolled with only its SHA-256 signs in; the hash itself is not a token', async () => {
  const { createHash } = await import('node:crypto');
  const h = (s: string) => createHash('sha256').update(s).digest('hex');
  const env = (m: Record<string, string>) => (k: string) => m[k];
  const cfg = { NODE_TOKEN_LENOVO: LENOVO, NODE_TOKEN_DESKTOP_SHA256: h(DESKTOP).toUpperCase() };
  assert.equal(nodeFor(`Bearer ${DESKTOP}`, env(cfg))?.id, 'node:desktop-sovi');
  assert.equal(nodeFor(`Bearer ${LENOVO}`, env(cfg))?.id, 'node:lenovo-genesisarch');
  assert.equal(nodeFor(`Bearer ${h(DESKTOP)}`, env(cfg)), null);                       // presenting the hash fails
  assert.equal(nodeFor(`Bearer ${DESKTOP}x`, env(cfg)), null);
  assert.equal(nodeFor(`Bearer ${DESKTOP}`, env({ NODE_TOKEN_DESKTOP_SHA256: 'not-hex' })), null);
  // the same secret on both nodes (plain on one, hash on the other) = misconfigured = nobody
  assert.equal(nodeFor(`Bearer ${LENOVO}`, env({ NODE_TOKEN_LENOVO: LENOVO, NODE_TOKEN_DESKTOP_SHA256: h(LENOVO) })), null);
  // a hash-only setup counts as configured (not 503)
  const r = await nodesPOST(new Request('https://x/api/enterprise/nodes', { method: 'POST', headers: { authorization: 'Bearer nope-nope-nope-nope-nope' }, body: '{"action":"list"}' }),
    { env: env({ NODE_TOKEN_DESKTOP_SHA256: h(DESKTOP) }), isProduction: () => false, read: async () => null, write: async () => 'ok', listTaskKeys: async () => [] });
  assert.equal(r.status, 401);
});

await test('refusals: production deployment, nothing configured, bad token', async () => {
  const p = harness({ isProduction: () => true });
  assert.equal((await p.call(LENOVO, { action: 'list' })).status, 503);
  const u = harness(); u.env.NODE_TOKEN_LENOVO = undefined; u.env.NODE_TOKEN_DESKTOP = undefined;
  assert.equal((await u.call(LENOVO, { action: 'list' })).status, 503);
  const h = harness();
  assert.equal((await h.call('x'.repeat(30), { action: 'list' })).status, 401);
  assert.equal((await h.call(null, { action: 'list' })).status, 401);
});

await test('register + heartbeat: role from the server registry, never the caller', async () => {
  const h = harness();
  assert.equal((await h.call(DESKTOP, { action: 'heartbeat' })).status, 409);   // register first
  const r = await h.call(DESKTOP, { action: 'register', caps: { ...DESKTOP_CAPS, role: 'console' } });
  assert.equal(r.body.node.role, 'compute');
  assert.equal(r.body.node.submit, false);
  h.tick(20_000);
  const hb = await h.call(DESKTOP, { action: 'heartbeat' });
  assert.equal(hb.body.beats, 2);
  const l = await h.call(LENOVO, { action: 'list' });
  assert.equal(l.body.nodes.length, 1);
  assert.equal(l.body.nodes[0].alive, true);
  assert.equal(l.body.nodes[0].caps.gpu.vramMb, 12227);
  h.tick(NODE_ALIVE_MS + 1);   // idle workers beat every 5 min; offline after 12
  assert.equal((await h.call(LENOVO, { action: 'list' })).body.nodes[0].alive, false);
});

await test('roles + kinds: compute may not submit; unknown kind denied; budget > 0 denied; timeout capped', async () => {
  const h = await registered();
  assert.equal((await h.call(DESKTOP, { action: 'submit', kind: 'echo' })).status, 403);
  const bad = await h.call(LENOVO, { action: 'submit', kind: 'shell.exec', input: { cmd: 'rm -rf /' } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /unknown task kind/);
  assert.equal((await h.call(LENOVO, { action: 'submit', kind: 'echo', budgetUsd: 0.01 })).status, 400);
  assert.equal((await h.call(LENOVO, { action: 'submit', kind: 'echo', timeoutMin: KINDS.echo.maxTimeoutMin + 1 })).status, 400);
  assert.equal((await h.call(LENOVO, { action: 'submit', kind: 'echo', input: 'x'.repeat(9000) })).status, 413);
  assert.equal(h.store.size, 2);   // nothing but the two node records was written
});

await test('capability routing: the 6 GB laptop cannot take diag.gpu; the 12 GB desktop can', async () => {
  const h = await registered();
  const t = (await h.call(LENOVO, { action: 'submit', kind: 'diag.gpu' })).body.task;
  assert.equal(t.requires.vramMbMin, 10_000);
  const lap = await h.call(LENOVO, { action: 'claim', taskId: t.taskId });
  assert.equal(lap.status, 409);
  assert.match(lap.body.error, /may not run diag.gpu/);
  assert.equal((await h.call(LENOVO, { action: 'claim' })).body.claimed, null);
  const desk = await h.call(DESKTOP, { action: 'claim' });
  assert.equal(desk.body.claimed.taskId, t.taskId);
  assert.equal(desk.body.claimed.attempt, 1);
});

await test('requires on the task only tightens the kind floor (a task can not lower it)', async () => {
  const h = await registered();
  const t = (await h.call(LENOVO, { action: 'submit', kind: 'diag.gpu', requires: { vramMbMin: 1 } })).body.task;
  assert.equal(t.requires.vramMbMin, 10_000);
  const hi = (await h.call(LENOVO, { action: 'submit', kind: 'echo', requires: { vramMbMin: 20_000 } })).body.task;
  assert.equal((await h.call(DESKTOP, { action: 'claim', taskId: hi.taskId })).status, 409);   // nobody has 20 GB
});

await test('lease: a second node is refused; the holder re-claiming gets the same lease', async () => {
  const h = await registered();
  const t = (await h.call(LENOVO, { action: 'submit', kind: 'echo' })).body.task;
  const a = (await h.call(DESKTOP, { action: 'claim' })).body.claimed;
  const again = (await h.call(DESKTOP, { action: 'claim', taskId: t.taskId })).body.claimed;
  assert.equal(again.leaseId, a.leaseId);
  const other = await h.call(LENOVO, { action: 'claim', taskId: t.taskId });
  assert.equal(other.status, 409);
  assert.match(other.body.error, /leased by another node/);
});

await test('fencing: another node can not beat/complete with a stolen lease id; stale lease after reclaim gets 409', async () => {
  const h = await registered();
  const t = (await h.call(LENOVO, { action: 'submit', kind: 'echo' })).body.task;
  const a = (await h.call(LENOVO, { action: 'claim' })).body.claimed;
  const steal = await h.call(DESKTOP, { action: 'complete', taskId: t.taskId, leaseId: a.leaseId, result: { forged: true } });
  assert.equal(steal.status, 409);
  assert.equal(steal.body.error, 'stale');
  h.tick(LEASE_MS + 1);                                  // the laptop goes quiet (sleep / Wi-Fi drop)
  const b = (await h.call(DESKTOP, { action: 'claim' })).body.claimed;
  assert.equal(b.attempt, 2);
  const late = await h.call(LENOVO, { action: 'complete', taskId: t.taskId, leaseId: a.leaseId, result: { late: true } });
  assert.equal(late.status, 409);
  assert.equal((await h.call(DESKTOP, { action: 'complete', taskId: t.taskId, leaseId: b.leaseId, result: { ok: 1 } })).status, 200);
  // idempotent repeat of the finishing call
  assert.equal((await h.call(DESKTOP, { action: 'complete', taskId: t.taskId, leaseId: b.leaseId, result: { ok: 1 } })).status, 200);
});

await test('self-healing: an injected failure resumes from the checkpoint, once, with no duplicate effect', async () => {
  const h = await registered();
  const t = (await h.call(LENOVO, { action: 'submit', kind: 'diag.cpu', input: { steps: 4 } })).body.task;
  const a = (await h.call(DESKTOP, { action: 'claim' })).body.claimed;
  assert.equal(a.checkpoint, null);
  assert.equal((await h.call(DESKTOP, { action: 'beat', taskId: t.taskId, leaseId: a.leaseId, checkpoint: { done: 2, acc: 'ab' } })).status, 200);
  h.tick(LEASE_MS + 1);                                  // worker crashes after step 2
  const b = (await h.call(DESKTOP, { action: 'claim' })).body.claimed;
  assert.equal(b.attempt, 2);
  assert.deepEqual(b.checkpoint, { done: 2, acc: 'ab' }); // resume point handed back
  assert.equal((await h.call(DESKTOP, { action: 'complete', taskId: t.taskId, leaseId: b.leaseId, result: { acc: 'abcd' } })).status, 200);
  const l = (await h.call(LENOVO, { action: 'list' })).body.tasks.find((x: any) => x.taskId === t.taskId);
  assert.deepEqual(l.result, { acc: 'abcd' });
  assert.deepEqual(l.history.map((e: any) => e.event), ['submitted', 'claimed', 'reclaimed', 'completed']);
});

await test('retry vs escalation: retryable requeues until MAX_ATTEMPTS, then escalates; non-retryable escalates at once', async () => {
  const h = await registered();
  const t = (await h.call(LENOVO, { action: 'submit', kind: 'echo' })).body.task;
  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    const c = (await h.call(DESKTOP, { action: 'claim' })).body.claimed;
    assert.equal(c.attempt, i);
    const f = await h.call(DESKTOP, { action: 'fail', taskId: t.taskId, leaseId: c.leaseId, reason: 'transient', retryable: true });
    assert.equal(f.body.task.status, i < MAX_ATTEMPTS ? 'queued' : 'failed');
    assert.equal(f.body.task.escalated, i === MAX_ATTEMPTS);
  }
  assert.equal((await h.call(DESKTOP, { action: 'claim' })).body.claimed, null);
  const u = (await h.call(LENOVO, { action: 'submit', kind: 'echo' })).body.task;
  const c = (await h.call(DESKTOP, { action: 'claim' })).body.claimed;
  const f = await h.call(DESKTOP, { action: 'fail', taskId: u.taskId, leaseId: c.leaseId, reason: 'bad input' });
  assert.equal(f.body.task.status, 'failed');
  assert.equal(f.body.task.escalated, true);
});

await test('reclaim stops at MAX_ATTEMPTS (a task that keeps killing its worker is not retried forever)', async () => {
  const h = await registered();
  await h.call(LENOVO, { action: 'submit', kind: 'echo' });
  for (let i = 1; i <= MAX_ATTEMPTS; i++) { assert.equal((await h.call(DESKTOP, { action: 'claim' })).body.claimed.attempt, i); h.tick(LEASE_MS + 1); }
  assert.equal((await h.call(DESKTOP, { action: 'claim' })).body.claimed, null);
});

await test('timeout: a beat past the task timeout fails it and escalates', async () => {
  const h = await registered();
  const t = (await h.call(LENOVO, { action: 'submit', kind: 'echo', timeoutMin: 1 })).body.task;
  const c = (await h.call(DESKTOP, { action: 'claim' })).body.claimed;
  for (let s = 0; s < 3; s++) { h.tick(20_000); assert.equal((await h.call(DESKTOP, { action: 'beat', taskId: t.taskId, leaseId: c.leaseId })).status, 200); }
  h.tick(20_001);
  const r = await h.call(DESKTOP, { action: 'beat', taskId: t.taskId, leaseId: c.leaseId });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'timeout');
  assert.equal(r.body.task.status, 'failed');
  assert.equal(r.body.task.escalated, true);
});

await test('cancellation: only the submitter; the running worker learns at its next beat / heartbeat', async () => {
  const h = await registered();
  const t = (await h.call(LENOVO, { action: 'submit', kind: 'echo' })).body.task;
  const c = (await h.call(DESKTOP, { action: 'claim' })).body.claimed;
  assert.equal((await h.call(DESKTOP, { action: 'cancel', taskId: t.taskId })).status, 409);
  assert.equal((await h.call(LENOVO, { action: 'cancel', taskId: t.taskId })).body.task.status, 'cancelled');
  assert.deepEqual((await h.call(DESKTOP, { action: 'heartbeat' })).body.cancelled, [t.taskId]);
  const b = await h.call(DESKTOP, { action: 'beat', taskId: t.taskId, leaseId: c.leaseId });
  assert.equal(b.status, 409);
  assert.equal(b.body.error, 'cancelled');
  assert.equal((await h.call(DESKTOP, { action: 'complete', taskId: t.taskId, leaseId: c.leaseId, result: {} })).status, 409);
});

await test('depends: blocked until the dependency completes; unknown dependency refused', async () => {
  const h = await registered();
  const a = (await h.call(LENOVO, { action: 'submit', kind: 'echo' })).body.task;
  const b = (await h.call(LENOVO, { action: 'submit', kind: 'diag.gpu', depends: [a.taskId] })).body.task;
  const blocked = await h.call(DESKTOP, { action: 'claim', taskId: b.taskId });
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error, /blocked by/);
  const c = (await h.call(DESKTOP, { action: 'claim' })).body.claimed;
  assert.equal(c.taskId, a.taskId);                       // the scan skips the blocked one
  await h.call(DESKTOP, { action: 'complete', taskId: a.taskId, leaseId: c.leaseId, result: 1 });
  assert.equal((await h.call(DESKTOP, { action: 'claim' })).body.claimed.taskId, b.taskId);
  assert.equal((await h.call(LENOVO, { action: 'submit', kind: 'echo', depends: ['tk' + 'z'.repeat(14)] })).status, 400);
});

await test('fan-out cap: at most MAX_OPEN_PER_SUBMITTER open tasks per node', async () => {
  const h = await registered();
  for (let i = 0; i < MAX_OPEN_PER_SUBMITTER; i++) assert.equal((await h.call(LENOVO, { action: 'submit', kind: 'echo' })).status, 201);
  assert.equal((await h.call(LENOVO, { action: 'submit', kind: 'echo' })).status, 429);
});

await test('compare-and-swap: two nodes racing for one task, exactly one lease wins', async () => {
  const h = await registered();
  // the laptop may run echo too: both race for it
  await h.call(LENOVO, { action: 'submit', kind: 'echo' });
  const [x, y] = await Promise.all([h.call(LENOVO, { action: 'claim' }), h.call(DESKTOP, { action: 'claim' })]);
  const winners = [x, y].filter((r) => r.body.claimed);
  assert.equal(winners.length, 1);
});

await test('list: other nodes see status, not inputs or results', async () => {
  const h = await registered();
  await h.call(LENOVO, { action: 'submit', kind: 'echo', input: { secretish: 'only-mine' } });
  const mine = (await h.call(LENOVO, { action: 'list' })).body.tasks[0];
  const theirs = (await h.call(DESKTOP, { action: 'list' })).body.tasks[0];
  assert.ok('history' in mine);
  assert.ok(!('history' in theirs) && !('result' in theirs) && !('input' in theirs));
});

await test('deps env filter allows every identity form nodeSecrets reads (the 12-28 desktop 401)', async () => {
  const { createHash } = await import('node:crypto');
  const tok = 'Z'.repeat(8) + 'desktop-enrolled-0123456789';
  const real = { NODE_TOKEN_LENOVO: LENOVO, NODE_TOKEN_DESKTOP_SHA256: createHash('sha256').update(tok).digest('hex'), SOMETHING_ELSE: 'x' } as Record<string, string>;
  // the same filter lib/nodes-deps.ts applies to process.env
  const filtered = (name: string) => (NODE_ENV_NAMES.includes(name) ? real[name] || undefined : undefined);
  for (const n of ['NODE_TOKEN_LENOVO', 'NODE_TOKEN_LENOVO_SHA256', 'NODE_TOKEN_DESKTOP', 'NODE_TOKEN_DESKTOP_SHA256']) assert.ok(NODE_ENV_NAMES.includes(n), n);
  assert.equal(filtered('SOMETHING_ELSE'), undefined);
  assert.equal(nodeFor(`Bearer ${tok}`, filtered)?.id, 'node:desktop-sovi');
  const deps = fs2.readFileSync(new URL('../lib/nodes-deps.ts', import.meta.url), 'utf8');
  assert.match(deps, /NODE_ENV_NAMES\.includes\(name\)/, 'nodes-deps must filter env through NODE_ENV_NAMES');
});

console.log(`\n${passed} passed`);

await test('status: heartbeat stores sanitized live status; list shows it and alive for 12 min', async () => {
  const h = harness();
  await h.call(DESKTOP, { action: 'register', caps: { gpu: { name: 'NVIDIA GeForce RTX 5070', vramMb: 12227 }, cpuThreads: 28 } });
  const r = await h.call(DESKTOP, { action: 'heartbeat', status: { gpuUtilPct: 37.26, vramUsedMb: 4200, gpuTempC: 61, diskFreeGb: 1500,
    ramFreeMb: 20000, uptimeH: 5.5, busyTask: 'tkabc123', busyKind: 'diag.gpu', evil: '<script>', gpuTempC2: 1 } });
  assert.equal(r.status, 200);
  let l = await h.call(LENOVO, { action: 'list' });
  const dn = l.body.nodes.find((n: any) => n.id === 'node:desktop-sovi');
  assert.deepEqual(dn.status, { gpuUtilPct: 37.3, vramUsedMb: 4200, gpuTempC: 61, diskFreeGb: 1500, ramFreeMb: 20000, uptimeH: 5.5, busyTask: 'tkabc123', busyKind: 'diag.gpu' });
  assert.equal(dn.alive, true);
  // out-of-range / wrong-type values are dropped; a bad task id is dropped
  await h.call(DESKTOP, { action: 'heartbeat', status: { gpuUtilPct: 400, gpuTempC: 'hot', busyTask: 'x; rm -rf /', diskFreeGb: -1 } });
  l = await h.call(LENOVO, { action: 'list' });
  assert.deepEqual(l.body.nodes.find((n: any) => n.id === 'node:desktop-sovi').status, {});
  // a heartbeat without status keeps the last one
  await h.call(DESKTOP, { action: 'heartbeat', status: { gpuUtilPct: 5 } });
  await h.call(DESKTOP, { action: 'heartbeat' });
  l = await h.call(LENOVO, { action: 'list' });
  assert.deepEqual(l.body.nodes.find((n: any) => n.id === 'node:desktop-sovi').status, { gpuUtilPct: 5 });
  h.tick(11 * 60_000);
  assert.equal((await h.call(LENOVO, { action: 'list' })).body.nodes.find((n: any) => n.id === 'node:desktop-sovi').alive, true);
  h.tick(2 * 60_000);
  assert.equal((await h.call(LENOVO, { action: 'list' })).body.nodes.find((n: any) => n.id === 'node:desktop-sovi').alive, false);
});

await test('presence: an idle claim with status is the heartbeat; beatS 60 = late after 90 s, offline after 180 s', async () => {
  const h = await registered();
  const node = async () => (await h.call(LENOVO, { action: 'list' })).body.nodes.find((n: any) => n.id === 'node:desktop-sovi');
  const c = await h.call(DESKTOP, { action: 'claim', status: { gpuUtilPct: 4 }, beatS: 60 });
  assert.equal(c.status, 200); assert.equal(c.body.claimed, null);
  let n = await node();
  assert.equal(n.beatS, 60); assert.equal(n.health, 'online'); assert.deepEqual(n.status, { gpuUtilPct: 4 });
  const beats = n.beats;
  h.tick(89_000); assert.equal((await node()).health, 'online');
  h.tick(2_000); assert.equal((await node()).health, 'late');
  h.tick(88_000); n = await node(); assert.equal(n.health, 'late'); assert.equal(n.alive, true);
  h.tick(2_000); n = await node(); assert.equal(n.health, 'offline'); assert.equal(n.alive, false);
  await h.call(DESKTOP, { action: 'claim', status: { gpuUtilPct: 5 } });   // beatS is kept when not resent
  n = await node(); assert.equal(n.health, 'online'); assert.equal(n.beats, beats + 1); assert.equal(n.beatS, 60);
  // a claim without status is not a heartbeat; an out-of-range beatS is ignored
  h.tick(100_000); await h.call(DESKTOP, { action: 'claim' });
  assert.equal((await node()).health, 'late');
  await h.call(DESKTOP, { action: 'heartbeat', beatS: 5 });
  assert.equal((await node()).beatS, 60);
});

await test('index: idle claims and submits never list Blob; status changes reach the index; hourly rebuild self-heals', async () => {
  let lists = 0;
  const h = harness();
  const inner = h.d.listTaskKeys;
  h.d.listTaskKeys = async () => { lists++; return inner(); };
  await h.call(LENOVO, { action: 'register', caps: LAPTOP_CAPS });
  await h.call(DESKTOP, { action: 'register', caps: DESKTOP_CAPS });
  await h.call(DESKTOP, { action: 'claim', status: {}, beatS: 60 });   // first use builds the index (one list)
  assert.equal(lists, 1);
  for (let i = 0; i < 30; i++) { h.tick(60_000); assert.equal((await h.call(DESKTOP, { action: 'claim', status: {}, beatS: 60 })).body.claimed, null); }
  const s = await h.call(LENOVO, { action: 'submit', kind: 'diag.gpu' });
  assert.equal(s.status, 201);
  const idx = () => JSON.parse(h.store.get('enterprise-dev/nodes/index.json')!.value);
  assert.equal(idx().tasks[s.body.task.taskId].status, 'queued');
  const c = await h.call(DESKTOP, { action: 'claim', status: {}, beatS: 60 });
  assert.equal(c.body.claimed.taskId, s.body.task.taskId);
  assert.deepEqual([idx().tasks[s.body.task.taskId].status, idx().tasks[s.body.task.taskId].by], ['running', 'node:desktop-sovi']);
  const etag = h.store.get('enterprise-dev/nodes/index.json')!.etag;
  await h.call(DESKTOP, { action: 'beat', taskId: c.body.claimed.taskId, leaseId: c.body.claimed.leaseId, checkpoint: { n: 1 } });
  assert.equal(h.store.get('enterprise-dev/nodes/index.json')!.etag, etag, 'a lease beat does not rewrite the index');
  await h.call(DESKTOP, { action: 'complete', taskId: c.body.claimed.taskId, leaseId: c.body.claimed.leaseId, result: { ok: 1 } });
  assert.equal(idx().tasks[s.body.task.taskId].status, 'completed');
  assert.equal(lists, 1, 'no list after the index was built');
  // a lost index entry: the task is invisible until the hourly rebuild, then claimable
  const s2 = await h.call(LENOVO, { action: 'submit', kind: 'echo' });
  const lost = idx(); delete lost.tasks[s2.body.task.taskId];
  h.store.set('enterprise-dev/nodes/index.json', { value: JSON.stringify(lost), etag: '"lost"' });
  assert.equal((await h.call(DESKTOP, { action: 'claim', status: {} })).body.claimed, null);
  h.tick(61 * 60_000);
  assert.equal((await h.call(DESKTOP, { action: 'claim', status: {} })).body.claimed?.taskId, s2.body.task.taskId);
  assert.equal(lists, 2);
});

await test('index: reclaim of an expired lease and cancel both go through the index', async () => {
  const h = await registered();
  const s = await h.call(LENOVO, { action: 'submit', kind: 'echo' });
  const a = await h.call(DESKTOP, { action: 'claim' });
  assert.equal(a.body.claimed.taskId, s.body.task.taskId);
  h.tick(LEASE_MS + 1000);
  const b = await h.call(LENOVO, { action: 'claim' });   // the laptop may run echo: reclaims the expired lease
  assert.equal(b.body.claimed?.taskId, s.body.task.taskId); assert.equal(b.body.claimed.attempt, 2);
  assert.equal((await h.call(LENOVO, { action: 'cancel', taskId: s.body.task.taskId })).status, 200);
  const hb = await h.call(LENOVO, { action: 'heartbeat' });
  assert.deepEqual(hb.body.cancelled, [s.body.task.taskId]);
});

console.log(`\n${passed} passed (all)`);
