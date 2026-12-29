// Writer's Room automatic dispatch, server side: reads the queue and this dispatcher's machines, applies the pure
// decision (writers-dispatch-core.ts), and starts / terminates Runpod machines through the Runpod REST API. Runs on
// every finalize (kick), on room-ready / fail, and from the cron (/api/cron/writers-dispatch) as the safety net.
// Off unless WRITERS_DISPATCH=on. Needs RUNPOD_API_KEY, RUNWAY_API_KEY and WRITERS_WORKER_TOKEN in the environment
// (loaded by the operator; never logged), and a published engine bundle (scripts/writers-engine.mjs).
// Every decision lands in writers_dispatch_log; every machine in writers_compute_runs (the Data Center reads both).
import 'server-only';
import { adminDb } from '@/lib/supabase/admin';
import { blobReadJson, blobWriteJson } from '@/lib/writers-store';
import { workerDeps } from '@/lib/writers-accounts-deps';
import { decide, dispatchOn, jobOfPod, podName, policyFromEnv, POD_PREFIX, type Decision, type JobFact, type MachineFact } from '@/lib/writers-dispatch-core';

const RP = 'https://api.runpod.io/v2';
const API = process.env.WRITERS_WORKER_API || 'https://genovus.io/api/writers/worker';
const IMAGE = process.env.WRITERS_POD_IMAGE || 'runpod/comfyui:2.5.0-comfyuiv0.45.0-cuda13.2';
const MAX_LAUNCHES = 3;

async function rp<T>(method: string, path: string, body?: unknown): Promise<T> {
  const key = process.env.RUNPOD_API_KEY;
  if (!key) throw new Error('RUNPOD_API_KEY is not set');
  const r = await fetch(RP + path, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`runpod ${method} ${path.split('?')[0]} ${r.status}: ${text.slice(0, 160).replace(/[A-Za-z0-9_-]{32,}/g, '…')}`);
  return (text ? JSON.parse(text) : null) as T;
}

type Pod = { id: string; name: string; status?: string; costPerHr?: number; createdAt?: string; lastStartedAt?: string };

async function machines(): Promise<(MachineFact & { name: string })[]> {
  const res = await rp<{ pods?: Pod[] }>('GET', '/pods');
  return (res?.pods ?? []).filter((p) => p.name?.startsWith(POD_PREFIX) && p.status !== 'TERMINATED').map((p) => ({
    id: p.id, name: p.name, jobId: jobOfPod(p.name), status: p.status ?? 'UNKNOWN',
    usdHr: Number(p.costPerHr) || 0, createdAt: p.createdAt || p.lastStartedAt || new Date().toISOString(),
  }));
}

async function jobFacts(): Promise<JobFact[]> {
  const ids = await workerDeps.listJobIds();
  const docs = await Promise.all(ids.map((id) => workerDeps.readJob(id).catch(() => null)));
  return docs.filter((d): d is NonNullable<typeof d> => !!d).map(({ value: j }) => ({ jobId: j.jobId, status: j.status, createdAt: j.createdAt, leaseUntil: j.lease?.until ?? null }));
}

async function log(action: string, reason: string, jobId: string | null, detail: Record<string, unknown>, queued: number, running: number) {
  await adminDb().from('writers_dispatch_log').insert({ action, reason: reason.slice(0, 300), job_id: jobId, detail, queued, running }).then(() => {}, () => {});
}

async function launchCount(jobId: string): Promise<number> {
  const { count } = await adminDb().from('writers_compute_runs').select('id', { count: 'exact', head: true }).eq('job_id', jobId).in('machine', ['gpu_pod', 'cpu_pod']);
  return count ?? 0;
}

async function engineUrl(): Promise<{ url: string; version: string } | null> {
  const cur = await blobReadJson('writers/engine/current.json');
  const c = cur?.json as { pathname?: string; version?: string } | undefined;
  if (!c?.pathname || !/^writers\/engine\/[A-Za-z0-9._-]+\.tgz$/.test(c.pathname)) return null;
  return { url: await workerDeps.signGet(c.pathname, Date.now() + 4 * 3600_000), version: c.version ?? 'unknown' };
}

async function launch(d: Extract<Decision, { action: 'launch' }>, queued: number, running: number) {
  const missing = ['RUNPOD_API_KEY', 'RUNWAY_API_KEY', 'WRITERS_WORKER_TOKEN'].filter((k) => !process.env[k]);
  if (missing.length) return log('error', `not configured: ${missing.join(', ')}`, d.jobId, {}, queued, running);
  const n = (await launchCount(d.jobId)) + 1;
  if (n > MAX_LAUNCHES) return log('skip', `held for staff: ${MAX_LAUNCHES} machines already tried this job`, d.jobId, {}, queued, running);
  // single winner across a racing kick + cron: create-only marker per (job, launch number)
  if ((await blobWriteJson(`writers/dispatch/claims/${d.jobId}.${n}.json`, { at: new Date().toISOString() }, null)) !== 'ok') return;
  const eng = await engineUrl();
  if (!eng) return log('error', 'no engine bundle published', d.jobId, {}, queued, running);
  const name = podName(d.jobId, n);
  const refused: string[] = [];
  for (let i = 0; i < d.ladder.length; i++) {
    const rung = d.ladder[i];
    try {
      const pod = await rp<Pod>('POST', '/pods', {
        name, image: IMAGE, cloud: 'SECURE', gpu: { id: rung.gpu, count: 1 }, disk: 80, ports: [],
        // the machine removes itself the moment the job's command exits; the reaper below is only the safety net
        restarts: { policy: 'NEVER', terminateOnExit: true },
        env: {
          WRITERS_WORKER_TOKEN: process.env.WRITERS_WORKER_TOKEN!, RUNWAY_API_KEY: process.env.RUNWAY_API_KEY!,
          WR_ENGINE_URL: eng.url, WR_JOB: d.jobId, WR_API: API, WORKER_ID: `runpod:${name}`,
          WR_GPU_USD_HR: String(rung.usd_hr), WR_HOLD_ON_FAIL: '1', WR_TIMEOUT_MIN: String(d.timeoutMin[i]),
        },
        // fetch the engine, run the job under its time budget, exit (the machine terminates on exit)
        entrypoint: ['/bin/bash', '-c'],
        cmd: ['mkdir -p /wr && cd /wr && curl -fsSL "$WR_ENGINE_URL" | tar -xz && timeout "${WR_TIMEOUT_MIN}m" bash engine/worker_pod.sh "$WR_JOB" "$WR_API"; echo "worker done $?"'],
      });
      await adminDb().from('writers_compute_runs').insert({
        job_id: d.jobId, attempt: n, machine: 'gpu_pod', provider: 'runpod', provider_ref: pod.id, hardware: rung.gpu, stage: 'full',
        usd_hr: Number(pod.costPerHr) || rung.usd_hr, started_at: new Date().toISOString(),
      });
      return log('launch', `${rung.gpu} at $${rung.usd_hr}/hr, ${d.timeoutMin[i]} min budget`, d.jobId, { pod: pod.id, name, engine: eng.version, refused }, queued, running);
    } catch (e) {
      refused.push(`${rung.gpu}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  return log('wait', 'no machine on the ladder had stock; next tick retries', d.jobId, { refused }, queued, running);
}

async function reap(d: Extract<Decision, { action: 'reap' }>, m: MachineFact | undefined, queued: number, running: number) {
  if (m?.status !== 'TERMINATED') await rp('DELETE', `/pods/${d.machine}`).catch((e: Error) => { if (!/404/.test(e.message)) throw e; });
  const ended = new Date();
  const { data } = await adminDb().from('writers_compute_runs').select('id, started_at, usd_hr').eq('provider_ref', d.machine).is('ended_at', null).limit(1);
  const row = data?.[0] as { id: string; started_at: string | null; usd_hr: number | null } | undefined;
  if (row) {
    const secs = Math.max(0, Math.round((ended.getTime() - Date.parse(row.started_at ?? m?.createdAt ?? ended.toISOString())) / 1000));
    const usd = row.usd_hr ? Math.round((secs / 3600) * Number(row.usd_hr) * 10000) / 10000 : null;
    const outcome = /review/.test(d.reason) ? 'ok' : /failed/.test(d.reason) ? 'failed' : 'aborted';
    await adminDb().from('writers_compute_runs').update({ ended_at: ended.toISOString(), seconds: secs, usd, outcome }).eq('id', row.id);
  }
  await log('reap', d.reason, d.jobId, { pod: d.machine }, queued, running);
}

/** Machines that removed themselves on exit: close their open compute runs (time, cost, outcome from the job). */
async function closeFinished(live: Set<string>, jobs: JobFact[]) {
  const { data } = await adminDb().from('writers_compute_runs').select('id, job_id, provider_ref, started_at, usd_hr').eq('provider', 'runpod').is('ended_at', null).limit(50);
  for (const r of (data ?? []) as { id: string; job_id: string | null; provider_ref: string | null; started_at: string | null; usd_hr: number | null }[]) {
    if (!r.provider_ref || live.has(r.provider_ref)) continue;
    const j = jobs.find((x) => x.jobId === r.job_id);
    const end = Date.now();
    const secs = r.started_at ? Math.max(0, Math.round((end - Date.parse(r.started_at)) / 1000)) : null;
    const usd = secs !== null && r.usd_hr ? Math.round((secs / 3600) * Number(r.usd_hr) * 10000) / 10000 : null;
    const outcome = j?.status === 'review' ? 'ok' : j?.status === 'failed' ? 'failed' : 'aborted';
    await adminDb().from('writers_compute_runs').update({ ended_at: new Date(end).toISOString(), seconds: secs, usd, outcome }).eq('id', r.id);
    await log('reap', `machine finished and removed itself (${outcome})`, r.job_id, { pod: r.provider_ref }, 0, 0);
  }
}

let inflight: Promise<unknown> | null = null;

/** One dispatch pass. Safe to call often: decisions are idempotent and launches are single-winner. */
export async function tick(): Promise<{ on: boolean; decisions: Decision[] }> {
  if (!dispatchOn(process.env.WRITERS_DISPATCH)) return { on: false, decisions: [] };
  const [jobs, ms] = await Promise.all([jobFacts(), machines()]);
  const decisions = decide(jobs, ms, Date.now(), policyFromEnv(process.env));
  await closeFinished(new Set(ms.map((m) => m.id)), jobs).catch(() => {});
  const queued = jobs.filter((j) => j.status === 'queued').length, running = jobs.filter((j) => j.status === 'running').length;
  for (const d of decisions) {
    try {
      if (d.action === 'reap') await reap(d, ms.find((m) => m.id === d.machine), queued, running);
      else if (d.action === 'launch') await launch(d, queued, running);
      else if (d.reason !== 'queue empty' && d.reason !== 'running') await log('wait', d.reason, d.jobId ?? null, {}, queued, running);
    } catch (e) {
      await log('error', (e as Error).message, 'jobId' in d ? d.jobId ?? null : null, { action: d.action }, queued, running);
    }
  }
  return { on: true, decisions };
}

/** Called on finalize / room-ready / fail: never throws into the caller, never runs two passes at once here. */
export async function kick(_jobId?: string): Promise<void> {
  if (!dispatchOn(process.env.WRITERS_DISPATCH)) return;
  if (inflight) return;
  inflight = tick().catch(() => null).finally(() => { inflight = null; });
  await inflight;
}
