// Writer's Room automatic dispatch: the PURE decision (plain-Node tests load it). genovus.io starts the cloud machine
// for a queued script by itself (operator 2026-12-29: "remain autonomous and reduce the bottlenecks"), no local PC.
// Rules, in order:
//   1. Reap first: a machine whose job has landed (review / failed), whose job is gone, or that ran past its budgeted
//      time is terminated. Nothing is left billing.
//   2. One voicing job at a time. The hosted voice provider allows 5 lines at once for the WHOLE account; two jobs
//      voicing together would each assume 5 and storm the provider (12-13: 20 paid voice designs lost to rate-limit refusals).
//      Raising this needs a shared slot lease, then WRITERS_DISPATCH_MAX > 1.
//   3. Oldest queued job first. A job claimed by any worker (a live lease) is never launched twice; the desktop and
//      laptop stay registered as fallbacks simply by claiming jobs the same way.
//   4. A card ladder under the cap; the per-job budget sets the machine's time limit (budget / $hr, less teardown).

export type Rung = { gpu: string; usd_hr: number };
export const DEFAULT_LADDER: Rung[] = [
  { gpu: 'NVIDIA A40', usd_hr: 0.59 },
  { gpu: 'NVIDIA RTX A6000', usd_hr: 0.69 },
  { gpu: 'NVIDIA GeForce RTX 4090', usd_hr: 0.89 },
  { gpu: 'NVIDIA L40S', usd_hr: 1.09 },
  { gpu: 'NVIDIA RTX PRO 6000 Blackwell Server Edition', usd_hr: 2.69 },
];

export type Policy = { maxConcurrent: number; maxUsdHr: number; jobBudgetUsd: number; maxMinutes: number; bootGraceMin: number; ladder: Rung[] };
export const DEFAULT_POLICY: Policy = { maxConcurrent: 1, maxUsdHr: 3, jobBudgetUsd: 10, maxMinutes: 180, bootGraceMin: 20, ladder: DEFAULT_LADDER };

export type JobFact = { jobId: string; status: string; createdAt: string; leaseUntil: string | null };
/** a machine this dispatcher started (Runpod pod named wr-<jobId>-<n>) */
export type MachineFact = { id: string; jobId: string | null; createdAt: string; usdHr: number; status: string };

export const POD_PREFIX = 'wr-';
export const podName = (jobId: string, n: number) => `${POD_PREFIX}${jobId}-${n}`;
export function jobOfPod(name: string): string | null {
  const m = /^wr-([a-z0-9]{16})-\d{1,4}$/.exec(name);
  return m ? m[1] : null;
}

/** minutes a machine may run so the job stays inside its budget (teardown margin 15 min, capped) */
export const minutesFor = (usdHr: number, p: Policy) => Math.max(30, Math.min(p.maxMinutes, Math.floor((p.jobBudgetUsd / Math.max(0.01, usdHr)) * 60) - 15));

export type Decision =
  | { action: 'reap'; machine: string; jobId: string | null; reason: string }
  | { action: 'launch'; jobId: string; ladder: Rung[]; timeoutMin: number[] }
  | { action: 'wait'; reason: string; jobId?: string };

export function decide(jobs: JobFact[], machines: MachineFact[], now: number, p: Policy = DEFAULT_POLICY): Decision[] {
  const out: Decision[] = [];
  const byId = new Map(jobs.map((j) => [j.jobId, j]));
  const live: MachineFact[] = [];
  for (const m of machines) {
    const j = m.jobId ? byId.get(m.jobId) : undefined;
    const ageMin = (now - Date.parse(m.createdAt)) / 60000;
    const limit = minutesFor(m.usdHr, p);
    if (!m.jobId || !j) out.push({ action: 'reap', machine: m.id, jobId: m.jobId, reason: 'no such job' });
    else if (j.status === 'review' || j.status === 'failed') out.push({ action: 'reap', machine: m.id, jobId: m.jobId, reason: `job ${j.status}` });
    else if (ageMin > limit) out.push({ action: 'reap', machine: m.id, jobId: m.jobId, reason: `past its ${limit}-minute budget` });
    else if (j.status === 'queued' && ageMin > p.bootGraceMin) out.push({ action: 'reap', machine: m.id, jobId: m.jobId, reason: `never claimed the job in ${p.bootGraceMin} min` });
    else live.push(m);
  }
  const busy = new Set(live.map((m) => m.jobId));
  const queued = jobs
    .filter((j) => j.status === 'queued' && !busy.has(j.jobId) && !(j.leaseUntil && Date.parse(j.leaseUntil) > now))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  if (!queued.length) { out.push({ action: 'wait', reason: live.length ? 'running' : 'queue empty' }); return out; }
  // running = a live machine, or any worker (desktop included) holding a live lease
  const leased = jobs.filter((j) => j.status === 'running' && j.leaseUntil && Date.parse(j.leaseUntil) > now && !busy.has(j.jobId)).length;
  if (live.length + leased >= p.maxConcurrent) { out.push({ action: 'wait', reason: 'one voicing job at a time (voice provider limit)', jobId: queued[0].jobId }); return out; }
  const ladder = p.ladder.filter((r) => r.usd_hr <= p.maxUsdHr);
  if (!ladder.length) { out.push({ action: 'wait', reason: 'no machine under the price cap', jobId: queued[0].jobId }); return out; }
  out.push({ action: 'launch', jobId: queued[0].jobId, ladder, timeoutMin: ladder.map((r) => minutesFor(r.usd_hr, p)) });
  return out;
}

export function policyFromEnv(env: Record<string, string | undefined>): Policy {
  const num = (k: string, d: number, lo: number, hi: number) => { const v = Number(env[k]); return Number.isFinite(v) && v >= lo && v <= hi ? v : d; };
  return {
    ...DEFAULT_POLICY,
    maxConcurrent: Math.round(num('WRITERS_DISPATCH_MAX', 1, 1, 4)),
    maxUsdHr: num('WRITERS_DISPATCH_MAX_USD_HR', 3, 0.1, 3),          // never above the operator's $3/hr cap
    jobBudgetUsd: num('WRITERS_DISPATCH_JOB_USD', 10, 1, 10),         // never above the operator's $10/job cap
  };
}

export const dispatchOn = (v: string | undefined) => /^(on|1|true|yes)$/i.test((v ?? '').trim());
