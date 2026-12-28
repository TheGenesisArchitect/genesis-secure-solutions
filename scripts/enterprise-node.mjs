#!/usr/bin/env node
// Enterprise node client (GEN-LOCAL-CORE-20261219, DEV ONLY). Zero dependencies, Node >= 22. The same file runs on both
// machines; who it is comes from its token, never from a flag. It only connects OUT (HTTPS), opens no port, and runs only
// the diagnostic kinds below (its own allowlist, checked again here after the server's).
//
//   env: NODE_API     https://<preview deployment>/api/enterprise/nodes
//        NODE_TOKEN   this machine's own token (or NODE_TOKEN_FILE, default ~/.genovus/secrets/enterprise_node_token)
//        NODE_BYPASS  optional: Vercel protection-bypass secret for preview deployments (x-vercel-protection-bypass)
//                     (or NODE_BYPASS_FILE, default ~/.genovus/secrets/vercel_bypass if present)
//   node scripts/enterprise-node.mjs enroll    make THIS machine's token locally (never overwrites); prints only its
//                     SHA-256, which the console puts in NODE_TOKEN_<NODE>_SHA256. The token itself never leaves here.
//   node scripts/enterprise-node.mjs register | heartbeat | list | status   (status = print what a heartbeat would report)
//   node scripts/enterprise-node.mjs submit <kind> ['<json input>'] [--depends tkA,tkB] [--timeout N]
//   node scripts/enterprise-node.mjs cancel <taskId>
//   node scripts/enterprise-node.mjs work [--once] [--max-min N] [--poll-s N]   claim every --poll-s (default 60); each idle
//                     claim carries the live status and is the node's heartbeat (beatS = poll-s: late after 1.5 missed
//                     beats, offline after 3); a running task beats the node every poll-s too. Bounded by --max-min
//                     (default 60): schedule it at logon + repeating every 1 minute with "do not start a new instance",
//                     so a run that ends is replaced within a minute (never an hourly trigger: that leaves gaps).
//   NODE_INJECT_CRASH_AFTER=<step>  test only: exit hard after that diag.cpu checkpoint (self-healing proof)
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statfsSync } from 'node:fs';
import { homedir, cpus, totalmem, freemem, uptime, platform, release } from 'node:os';
import { join, dirname } from 'node:path';

const VERSION = 'enterprise-node/0.3';
const TOKEN_FILE = process.env.NODE_TOKEN_FILE || join(homedir(), '.genovus', 'secrets', 'enterprise_node_token');
if (process.argv[2] === 'enroll') enroll();
const API = process.env.NODE_API;
const TOKEN = (process.env.NODE_TOKEN || readTokenFile()).trim();
// https only; plain http is accepted for loopback alone (scripts/test-nodes-e2e.mts)
if (!API || !/^(https:\/\/|http:\/\/127\.0\.0\.1:\d+\/)/.test(API)) die('NODE_API must be the https URL of /api/enterprise/nodes');
if (TOKEN.length < 24) die('no node token (NODE_TOKEN or NODE_TOKEN_FILE); run `enroll` first');
const BYPASS = readBypass();

function readTokenFile() {
  try { return readFileSync(TOKEN_FILE, 'utf8'); } catch { return ''; }
}
function readBypass() {
  if (process.env.NODE_BYPASS) return process.env.NODE_BYPASS.trim();
  try { return readFileSync(process.env.NODE_BYPASS_FILE || join(homedir(), '.genovus', 'secrets', 'vercel_bypass'), 'utf8').trim(); } catch { return ''; }
}
function enroll() {
  if (/[\\/](Google Drive|My Drive|OneDrive|Dropbox)[\\/]/i.test(TOKEN_FILE)) die(`refusing: ${TOKEN_FILE} is inside a synced folder`);
  let tok;
  if (existsSync(TOKEN_FILE)) { tok = readFileSync(TOKEN_FILE, 'utf8').trim(); console.log('token file already exists: kept, not overwritten'); }
  else {
    tok = randomBytes(32).toString('base64url');
    mkdirSync(dirname(TOKEN_FILE), { recursive: true });
    writeFileSync(TOKEN_FILE, tok + '\n', { mode: 0o600, flag: 'wx' });
    console.log(`new token written to ${TOKEN_FILE} (keep it on this machine; never copy it anywhere)`);
  }
  if (tok.length < 24) die('token file is too short');
  console.log(`sha256 ${createHash('sha256').update(tok).digest('hex')}`);
  console.log('Send ONLY the sha256 line to the console node. It is safe to share; the token is not.');
  process.exit(0);
}
function die(msg) { console.error(`enterprise-node: ${msg}`); process.exit(2); }
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function call(body) {
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` };
  if (BYPASS) headers['x-vercel-protection-bypass'] = BYPASS;
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(API, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
      const text = await r.text();
      let json; try { json = JSON.parse(text); } catch { json = { error: `non-JSON ${r.status}: ${text.slice(0, 120)}` }; }
      return { status: r.status, ...json };
    } catch (e) {
      if (i >= 3) return { status: 0, error: `network: ${e.message}` };   // bounded retry, then report
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i));
    }
  }
}

function caps() {
  let gpu = null;
  try {
    const [name, mem] = execFileSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { encoding: 'utf8', timeout: 15_000 })
      .split('\n')[0].split(',').map((s) => s.trim());
    if (name && Number(mem) > 0) gpu = { name, vramMb: Number(mem) };
  } catch { /* no NVIDIA GPU / driver: gpu stays null */ }
  return { os: `${platform()} ${release()}`, cpuThreads: cpus().length, ramMb: Math.round(totalmem() / 2 ** 20), gpu, client: VERSION };
}

/** Live status for the console: GPU load/VRAM/temperature (nvidia-smi), free disk on the home drive, free RAM, uptime, busy task. */
let BUSY = null;
function status() {
  const s = { ramFreeMb: Math.round(freemem() / 2 ** 20), uptimeH: Math.round(uptime() / 360) / 10 };
  try {
    const [u, m, t] = execFileSync('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used,temperature.gpu', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 15_000 }).split('\n')[0].split(',').map((x) => Number(x.trim()));
    if (Number.isFinite(u)) s.gpuUtilPct = u; if (Number.isFinite(m)) s.vramUsedMb = m; if (Number.isFinite(t)) s.gpuTempC = t;
  } catch { /* no NVIDIA GPU */ }
  try { const f = statfsSync(homedir()); s.diskFreeGb = Math.round((f.bavail * f.bsize) / 2 ** 30); } catch { /* unknown */ }
  if (BUSY) { s.busyTask = BUSY.taskId; s.busyKind = BUSY.kind; }
  return s;
}

// ---------------------------------------------------------------- the local allowlist (default deny)
const RUNNERS = {
  async echo(input) { return { echo: input ?? null }; },

  /** CPU proof: N chained SHA-256 rounds of 200k hashes each, a checkpoint after every round (resume = continue the chain). */
  async 'diag.cpu'(input, ctx) {
    const steps = Math.min(Math.max(Number(input?.steps) || 4, 1), 20);
    let { done = 0, acc = 'genovus' } = ctx.checkpoint ?? {};
    const t0 = performance.now();
    for (let s = done; s < steps; s++) {
      for (let i = 0; i < 200_000; i++) acc = createHash('sha256').update(acc).digest('hex');
      done = s + 1;
      await ctx.beat({ done, acc });
      if (Number(process.env.NODE_INJECT_CRASH_AFTER) === done && ctx.attempt === 1) { log(`INJECTED CRASH after step ${done} (test)`); process.exit(3); }
    }
    return { steps, digest: acc, resumedFrom: ctx.checkpoint?.done ?? 0, msThisAttempt: Math.round(performance.now() - t0), cpuThreads: cpus().length };
  },

  /** GPU proof (read-only): what nvidia-smi measures, sampled 5 times over ~4 s. No CUDA work, no downloads. */
  async 'diag.gpu'(_input, ctx) {
    const q = 'name,driver_version,memory.total,memory.used,utilization.gpu,temperature.gpu,power.draw,power.limit,compute_cap';
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const line = execFileSync('nvidia-smi', [`--query-gpu=${q}`, '--format=csv,noheader,nounits'], { encoding: 'utf8', timeout: 15_000 }).split('\n')[0];
      const v = line.split(',').map((s) => s.trim());
      samples.push({ at: new Date().toISOString(), memUsedMb: +v[3], utilPct: +v[4], tempC: +v[5], powerW: +v[6] });
      await ctx.beat({ samples: samples.length });
      if (i < 4) await new Promise((ok) => setTimeout(ok, 1000));
      if (i === 0) Object.assign(ctx.static, { name: v[0], driver: v[1], vramMb: +v[2], powerLimitW: +v[7], computeCap: v[8] });
    }
    return { gpu: ctx.static, samples, note: 'telemetry only; no CUDA workload was run' };
  },
};

// ---------------------------------------------------------------- commands
const [cmd, ...args] = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const show = (x) => console.log(JSON.stringify(x, null, 2));

if (cmd === 'register') show(await call({ action: 'register', caps: caps() }));
else if (cmd === 'heartbeat') show(await call({ action: 'heartbeat', status: status(), ...(flag('--beat-s') ? { beatS: Number(flag('--beat-s')) } : {}) }));
else if (cmd === 'status') show({ status: 200, ...status() });
else if (cmd === 'list') show(await call({ action: 'list' }));
else if (cmd === 'cancel') show(await call({ action: 'cancel', taskId: args[0] }));
else if (cmd === 'submit') {
  const input = args[1] && !args[1].startsWith('--') ? JSON.parse(args[1]) : undefined;
  const depends = flag('--depends')?.split(',').filter(Boolean);
  const timeoutMin = flag('--timeout') ? Number(flag('--timeout')) : undefined;
  show(await call({ action: 'submit', kind: args[0], input, depends, timeoutMin }));
} else if (cmd === 'work') await work();
else die('usage: register | heartbeat | list | submit <kind> [json] | cancel <taskId> | work [--once] [--max-min N]');

async function work() {
  const once = args.includes('--once');
  const until = Date.now() + Number(flag('--max-min') || 60) * 60_000;   // never an unbounded background process
  const reg = await call({ action: 'register', caps: caps() });
  if (reg.status !== 200) die(`register: ${reg.status} ${reg.error}`);
  log(`registered as ${reg.node.id} (role ${reg.node.role}, may run ${reg.node.run.join(', ')})`);
  const beatS = Math.min(Math.max(Math.round(Number(flag('--poll-s') || 60)), 15), 600);
  const pollMs = beatS * 1000;
  const heartbeat = async () => { await call({ action: 'heartbeat', status: status(), beatS }); lastBeat = Date.now(); };
  let lastBeat = 0;
  while (Date.now() < until) {
    const c = await call({ action: 'claim', status: status(), beatS });   // the idle claim is the heartbeat
    if (c.status === 200) lastBeat = Date.now();
    if (c.status !== 200) { log(`claim: ${c.status} ${c.error}`); await sleep(10_000); continue; }
    if (!c.claimed) { if (once) { log('nothing to claim'); return; } await sleep(pollMs); continue; }
    const t = c.claimed; BUSY = t;
    await heartbeat();   // the console sees the task start
    log(`claimed ${t.taskId} ${t.kind} attempt ${t.attempt}${t.checkpoint ? ` (resuming from ${JSON.stringify(t.checkpoint).slice(0, 60)})` : ''}`);
    const runner = Object.hasOwn(RUNNERS, t.kind) ? RUNNERS[t.kind] : null;
    if (!runner) {   // the server should never hand this out; refuse anyway
      show(await call({ action: 'fail', taskId: t.taskId, leaseId: t.leaseId, reason: `kind ${t.kind} is not in this node's local allowlist` }));
      continue;
    }
    let stop = null;
    const ctx = { attempt: t.attempt, checkpoint: t.checkpoint, static: {},
      beat: async (checkpoint) => {
        const b = await call({ action: 'beat', taskId: t.taskId, leaseId: t.leaseId, checkpoint });
        if (b.status !== 200) { stop = b.error; throw new Error(`lease lost: ${b.error}`); }
        if (Date.now() - lastBeat >= pollMs) await heartbeat();   // a long task keeps the node present
      } };
    try {
      const result = await runner(t.input, ctx);
      const done = await call({ action: 'complete', taskId: t.taskId, leaseId: t.leaseId, result });
      log(`completed ${t.taskId}: ${done.status}`, JSON.stringify(result).slice(0, 200));
    } catch (e) {
      if (stop) log(`stopped ${t.taskId}: ${stop}`);    // cancelled / timed out / reclaimed: the server already decided
      else show(await call({ action: 'fail', taskId: t.taskId, leaseId: t.leaseId, reason: String(e.message || e), retryable: true }));
    }
    BUSY = null;
    await heartbeat();   // and the task end
    if (once) return;
  }
  log('max run time reached; exiting');
}
function sleep(ms) { return new Promise((ok) => setTimeout(ok, ms)); }
