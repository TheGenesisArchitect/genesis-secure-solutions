// Self-updating, budgeted room KPIs (Writers Console v2.1). PURE: scripts/test-writers-ear.mts loads it in plain Node.
// The worker posts COSTS.json (writers.costs/1) at every stage through the leased worker action `costs`; the server keeps
// only whitelisted numbers and ids (validateCosts) in private Blob writers/costs/<jobId>-a<attempt>.json (one per attempt:
// a re-run never overwrites an earlier attempt's spend; the legacy writers/costs/<jobId>.json is still read). The console rolls the
// live documents up over the hand-mapped ROOM_KPIS_v0.1 history ("backfilled"), never counting a job twice.
import type { RoomKpis } from './writers-kpis-core.ts';

export const COST_STAGES = ['plan', 'design', 'voice', 'retakes', 'fallback', 'review', 'package'] as const;
export type CostStage = (typeof COST_STAGES)[number];
export const PROVIDERS = ['runway', 'own', 'mixed', 'none'] as const;
export type StageCost = { generations: number; credits: number; usd: number; gpu_s: number; gpu_usd: number | null; llm_usd: number; wall_s: number; provider: string };
export type PodCost = { pod_id: string; seconds: number; rate_usd_hr: number | null; usd: number | null };
export type CostsDoc = {
  schema: 'writers.costs/1'; jobId: string; roomId: string | null; fixId: string | null; attempt: number;
  started_at: string; updated_at: string; provider: string; credit_usd: number;
  estimate: { generations: number; credits: number; usd: number } | null;
  stages: Partial<Record<CostStage, StageCost>>;
  pods: PodCost[];
  finished_minutes: number | null;
  totals: { generations: number; credits: number; usd: number; gpu_usd: number; llm_usd: number; wall_s: number };
};

export const COSTS_MAX_BYTES = 64 * 1024;
const JOB = /^[a-z0-9]{16}$/, ROOM = /^[a-z0-9]{10,32}$/, FIX = /^fx[a-z0-9]{10}$/, POD = /^[A-Za-z0-9-]{4,48}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const num = (v: unknown, max = 1e9): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 10000) / 10000 : null);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Keep only whitelisted numbers, enums and ids; recompute the totals. A string is the refusal. */
export function validateCosts(raw: unknown, jobId: string): CostsDoc | string {
  const d = raw as Record<string, unknown> | null;
  if (!d || typeof d !== 'object' || d.schema !== 'writers.costs/1') return 'schema must be writers.costs/1';
  if (d.jobId !== jobId || !JOB.test(jobId)) return 'jobId must be this job';
  const started = typeof d.started_at === 'string' && ISO.test(d.started_at) ? d.started_at : null;
  const updated = typeof d.updated_at === 'string' && ISO.test(d.updated_at) ? d.updated_at : null;
  if (!started || !updated) return 'started_at and updated_at must be UTC ISO times';
  const credit_usd = num(d.credit_usd, 1) ?? 0.01;
  const stages: Partial<Record<CostStage, StageCost>> = {};
  const S = (d.stages ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(S)) {
    if (!(COST_STAGES as readonly string[]).includes(k)) return `unknown stage ${k.slice(0, 20)}`;
    const s = (S[k] ?? {}) as Record<string, unknown>;
    const credits = num(s.credits) ?? 0, gpu = s.gpu_usd === null ? null : num(s.gpu_usd, 1e5);
    stages[k as CostStage] = {
      generations: Math.round(num(s.generations) ?? 0), credits, usd: r2(num(s.usd, 1e6) ?? credits * credit_usd + (gpu ?? 0) + (num(s.llm_usd, 1e4) ?? 0)),
      gpu_s: num(s.gpu_s) ?? 0, gpu_usd: gpu, llm_usd: num(s.llm_usd, 1e4) ?? 0, wall_s: num(s.wall_s) ?? 0,
      provider: (PROVIDERS as readonly string[]).includes(String(s.provider)) ? String(s.provider) : 'none',
    };
  }
  const pods: PodCost[] = [];
  for (const p of Array.isArray(d.pods) ? d.pods.slice(0, 50) : []) {
    const o = (p ?? {}) as Record<string, unknown>;
    if (typeof o.pod_id !== 'string' || !POD.test(o.pod_id)) continue;
    const rate = o.rate_usd_hr === null || o.rate_usd_hr === undefined ? null : num(o.rate_usd_hr, 100);
    const seconds = num(o.seconds) ?? 0;
    pods.push({ pod_id: o.pod_id, seconds, rate_usd_hr: rate, usd: rate === null ? null : r2((seconds / 3600) * rate) });
  }
  const e = (d.estimate ?? null) as Record<string, unknown> | null;
  const estimate = e && typeof e === 'object' ? { generations: Math.round(num(e.generations) ?? 0), credits: num(e.credits) ?? 0, usd: r2(num(e.usd, 1e6) ?? (num(e.credits) ?? 0) * credit_usd) } : null;
  const st = Object.values(stages);
  const gpuPods = pods.reduce((s, p) => s + (p.usd ?? 0), 0);
  const gpuStages = st.reduce((s, x) => s + (x.gpu_usd ?? 0), 0);
  const credits = st.reduce((s, x) => s + x.credits, 0), llm = st.reduce((s, x) => s + x.llm_usd, 0);
  const gpu = pods.length ? gpuPods : gpuStages;        // the pod ledger wins when present (no double count with stage GPU)
  return {
    schema: 'writers.costs/1', jobId, roomId: typeof d.roomId === 'string' && ROOM.test(d.roomId) ? d.roomId : null,
    fixId: typeof d.fixId === 'string' && FIX.test(d.fixId) ? d.fixId : null, attempt: Math.round(num(d.attempt, 1000) ?? 0),
    started_at: started, updated_at: updated, provider: (PROVIDERS as readonly string[]).includes(String(d.provider)) ? String(d.provider) : 'none', credit_usd,
    estimate, stages, pods, finished_minutes: num(d.finished_minutes, 10000),
    totals: { generations: st.reduce((s, x) => s + x.generations, 0), credits, usd: r2(credits * credit_usd + gpu + llm), gpu_usd: r2(gpu), llm_usd: r2(llm), wall_s: r2(st.reduce((s, x) => s + x.wall_s, 0)) },
  };
}

/** Blob key for one attempt's costs (each stage post overwrites its own attempt only). */
export const costsKey = (jobId: string, attempt: number) => (Number.isInteger(attempt) && attempt > 0 ? `writers/costs/${jobId}-a${attempt}.json` : `writers/costs/${jobId}.json`);
/** jobId (+ attempt for the per-attempt key) from a stored path; null for anything else. */
export function parseCostsKey(pathname: string): { jobId: string; attempt: number | null } | null {
  const m = /^writers\/costs\/([a-z0-9]{16})(?:-a(\d{1,4}))?\.json$/.exec(pathname);
  return m ? { jobId: m[1], attempt: m[2] ? Number(m[2]) : null } : null;
}
/** One doc per job attempt: a legacy per-job doc is dropped when a per-attempt doc for the same attempt exists. */
export function dedupeAttempts(docs: { doc: CostsDoc; legacy: boolean }[]): CostsDoc[] {
  const have = new Set(docs.filter((x) => !x.legacy).map((x) => `${x.doc.jobId}:${x.doc.attempt}`));
  return docs.filter((x) => !x.legacy || !have.has(`${x.doc.jobId}:${x.doc.attempt}`)).map((x) => x.doc);
}

export const OVERRUN_PCT = 20;
export type RoomRollup = {
  roomId: string; title: string; label: 'backfilled' | 'live' | 'backfilled + live';
  budget: { credits: number | null; usd: number | null; source: string };
  actual: { credits: number; usd: number; backfilled_usd: number; live_usd: number };
  overrun_pct: number | null; flagged: boolean;
  byStage: Partial<Record<CostStage, { credits: number; usd: number; wall_s: number }>> | null;
  per_finished_min: number | null; finished_minutes: number | null;
  jobs: { jobId: string; attempt: number; fixId: string | null; usd: number; counted: boolean; started_at: string }[];
};
export type Rollup = { rooms: RoomRollup[]; mvp: { backfilled_usd: number; live_usd: number; total_usd: number }; backfill_through: string };

/** Backfill (ROOM_KPIS, hand-mapped up to backfill_through) + live COSTS.json for jobs started after it. */
export function rollup(k: RoomKpis, live: CostsDoc[]): Rollup {
  const through = k.backfill_through;
  const credit = k.runway_credit_usd || 0.01;
  const byRoom = new Map<string, CostsDoc[]>();
  for (const c of live) if (c.roomId) byRoom.set(c.roomId, [...(byRoom.get(c.roomId) ?? []), c]);
  const ids = [...new Set([...k.rooms.map((r) => r.roomId), ...byRoom.keys()])];
  const rooms: RoomRollup[] = ids.map((roomId) => {
    const b = k.rooms.find((r) => r.roomId === roomId) ?? null;
    const docs = byRoom.get(roomId) ?? [];
    // a job that started before the backfill cut-off is already in the hand-mapped history: shown, never added
    const counted = docs.filter((c) => !b || c.started_at > through);
    const liveUsd = r2(counted.reduce((s, c) => s + c.totals.usd, 0));
    const liveCredits = counted.reduce((s, c) => s + c.totals.credits, 0);
    const bUsd = b?.recorded_usd ?? 0, bCredits = b?.runway_credits ?? 0;
    const liveBudget = counted.filter((c) => c.estimate).reduce((s, c) => s + c.estimate!.credits, 0);
    const anyLiveBudget = counted.some((c) => c.estimate);
    const bBudget = b?.budget_credits ?? null;
    // like with like: a backfilled estimate covers the backfilled spend; a live estimate covers its own job only
    let budgetCredits: number | null = null, actualForBudget = 0, source = 'no estimate recorded';
    if (bBudget !== null) { budgetCredits = bBudget + liveBudget; actualForBudget = bCredits + liveCredits; source = anyLiveBudget ? 'backfilled + live estimates' : 'backfilled estimate'; }
    else if (anyLiveBudget) { budgetCredits = liveBudget; actualForBudget = counted.filter((c) => c.estimate).reduce((s, c) => s + c.totals.credits, 0); source = b ? 'live estimate (live jobs only)' : 'live estimate'; }
    const overrun = budgetCredits && budgetCredits > 0 ? Math.round(((actualForBudget - budgetCredits) / budgetCredits) * 1000) / 10 : null;
    const stages: RoomRollup['byStage'] = counted.length ? {} : null;
    for (const c of counted) for (const [st, x] of Object.entries(c.stages) as [CostStage, StageCost][]) {
      const a = stages![st] ?? { credits: 0, usd: 0, wall_s: 0 };
      stages![st] = { credits: a.credits + x.credits, usd: r2(a.usd + x.usd), wall_s: r2(a.wall_s + x.wall_s) };
    }
    const latest = [...counted].sort((a, z) => z.updated_at.localeCompare(a.updated_at))[0];
    const fin = latest?.finished_minutes ?? b?.finished_minutes ?? null;
    const total = r2(bUsd + liveUsd);
    return {
      roomId, title: b?.title ?? roomId, label: b && counted.length ? 'backfilled + live' : b ? 'backfilled' : 'live',
      budget: { credits: budgetCredits, usd: budgetCredits === null ? null : r2(budgetCredits * credit), source },
      actual: { credits: bCredits + liveCredits, usd: total, backfilled_usd: bUsd, live_usd: liveUsd },
      overrun_pct: overrun, flagged: overrun !== null && overrun > OVERRUN_PCT, byStage: stages,
      per_finished_min: fin && fin > 0 ? Math.round((total / fin) * 1000) / 1000 : null, finished_minutes: fin,
      jobs: docs.map((c) => ({ jobId: c.jobId, attempt: c.attempt, fixId: c.fixId, usd: c.totals.usd, counted: counted.includes(c), started_at: c.started_at })),
    };
  });
  const liveAll = r2(rooms.reduce((s, r) => s + r.actual.live_usd, 0));
  const back = k.mvp.recorded_usd;             // rooms + shared R&D, as hand-mapped
  return { rooms, mvp: { backfilled_usd: back, live_usd: liveAll, total_usd: r2(back + liveAll) }, backfill_through: through };
}
