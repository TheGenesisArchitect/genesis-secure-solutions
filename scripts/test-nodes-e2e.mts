// End-to-end: the real node client (scripts/enterprise-node.mjs, as separate processes, one per identity) against the
// real handler (lib/nodes-core.ts) on a loopback server with an in-memory ETag store. Proves: two scoped identities,
// laptop-originated task executed by the compute identity, an injected crash resumed from its checkpoint by the next
// attempt with one completion, cancellation, and the unauthorized-kind refusal. No network beyond 127.0.0.1, no Blob.
//   node scripts/test-nodes-e2e.mts
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { nodesPOST, TASK_PREFIX, LEASE_MS, type NodesDeps } from '../lib/nodes-core.ts';

const run = promisify(execFile);
const LENOVO = 'e2e-lenovo-token-000000000000';
const DESKTOP = 'e2e-desktop-token-00000000000';
const store = new Map<string, { value: string; etag: string }>();
let n = 0, skew = 0;
const deps: NodesDeps = {
  env: (k) => ({ NODE_TOKEN_LENOVO: LENOVO, NODE_TOKEN_DESKTOP: DESKTOP } as Record<string, string>)[k],
  isProduction: () => false,
  read: async (k) => { const r = store.get(k); return r ? { value: JSON.parse(r.value), etag: r.etag } : null; },
  write: async (k, v, etag) => {
    const cur = store.get(k);
    if (etag === null ? !!cur : !cur || cur.etag !== etag) return 'conflict';
    store.set(k, { value: JSON.stringify(v), etag: `"e${++n}"` });
    return 'ok';
  },
  listTaskKeys: async () => [...store.keys()].filter((k) => k.startsWith(TASK_PREFIX)),
  now: () => Date.now() + skew,     // skew = simulate the crashed worker's lease running out
};

const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const r = await nodesPOST(new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: Buffer.concat(chunks) }), deps);
  res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
});
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
const API = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/enterprise/nodes`;

async function node(token: string, args: string[], extra: Record<string, string> = {}) {
  try {
    const r = await run(process.execPath, ['scripts/enterprise-node.mjs', ...args], { env: { ...process.env, NODE_API: API, NODE_TOKEN: token, ...extra }, timeout: 120_000 });
    return { code: 0, out: r.stdout + r.stderr };
  } catch (e: any) { return { code: e.code as number, out: String(e.stdout) + String(e.stderr) }; }
}
const json = (s: string) => JSON.parse(s.slice(s.indexOf('{')));

try {
  // two identities register (this machine's real caps are sent by both; identity comes from the token alone)
  const L = json((await node(LENOVO, ['register'])).out);
  const D = json((await node(DESKTOP, ['register'])).out);
  assert.equal(L.node.id, 'node:lenovo-genesisarch'); assert.equal(L.node.role, 'console');
  assert.equal(D.node.id, 'node:desktop-sovi'); assert.equal(D.node.role, 'compute');
  console.log('ok   two scoped identities registered');

  // unauthorized kind is refused at submit; compute identity may not submit
  assert.match((await node(LENOVO, ['submit', 'shell.exec', '{"cmd":"whoami"}'])).out, /unknown task kind/);
  assert.match((await node(DESKTOP, ['submit', 'echo'])).out, /may not submit/);
  console.log('ok   unauthorized kind and unauthorized submitter refused');

  // laptop-originated task, executed by the compute identity, with an injected crash after checkpoint 2
  const sub = json((await node(LENOVO, ['submit', 'diag.cpu', '{"steps":4}'])).out);
  const id = sub.task.taskId;
  const crash = await node(DESKTOP, ['work', '--once'], { NODE_INJECT_CRASH_AFTER: '2' });
  assert.equal(crash.code, 3, crash.out);
  assert.match(crash.out, /INJECTED CRASH after step 2/);
  skew = LEASE_MS + 1000;                                   // the dead worker's lease runs out
  const resume = await node(DESKTOP, ['work', '--once'], { NODE_INJECT_CRASH_AFTER: '2' });
  assert.equal(resume.code, 0, resume.out);
  assert.match(resume.out, /attempt 2 \(resuming from \{"done":2/);
  const list = json((await node(LENOVO, ['list'])).out);
  const t = list.tasks.find((x: any) => x.taskId === id);
  assert.equal(t.status, 'completed');
  assert.equal(t.result.resumedFrom, 2);
  assert.deepEqual(t.history.map((e: any) => e.event), ['submitted', 'claimed', 'reclaimed', 'completed']);
  console.log(`ok   laptop task ${id} ran on the compute identity; crash at step 2, attempt 2 resumed from 2, one completion`);

  // cancellation before pickup
  const c = json((await node(LENOVO, ['submit', 'echo', '{"hi":1}'])).out).task.taskId;
  assert.equal(json((await node(LENOVO, ['cancel', c])).out).task.status, 'cancelled');
  assert.match((await node(DESKTOP, ['work', '--once'])).out, /nothing to claim/);
  console.log('ok   cancelled task never picked up');
  console.log('\nE2E PASS');
} finally {
  server.close();
}
