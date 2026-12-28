// Genovus Data Center intelligence: the studio's scorecards, cost per approved cinematic second (CACS), recipe
// library and project ledgers, published by genovus-studio-intel/publish.py to private Blob (datacenter/intel.json).
// This public repository holds only the code; the numbers, client names and recipes are private studio IP.
import { get } from '@vercel/blob';
import type { MissionState, NodeStatus } from '@/lib/mission';
import type { MotionProject } from './motion-projects';

export type Scorecard = {
  file: string; project: string | null; piece: string | null; version: string | null; date: string | null; reviewer: string | null;
  gates: Record<string, string> | null; critical_issues: string[]; verified_weight?: number; score?: number | null;
  classification?: string | null; disposition?: string; gold_candidate?: boolean; error?: string;
};
export type ClipStats = {
  clips: number; shots: number; judged: number; keep: number; keep_rate: number | null; first_pass_yield: number | null;
  mean_gpu_s: number | null; clip_usd: number; qc_flag_rate: number | null; approved_s: number; top_failures: string[];
};
export type DCProject = ClipStats & {
  slug: string; title: string; client: string; kind: string; status: string; started: string | null; budget_cap_usd: number | null;
  sessions: number; gpu_hours: number; gpu_usd: number; other_usd: number; total_usd: number; budget_used: number | null;
  cacs: number | null; scorecards: Scorecard[]; last_activity: string | null;
  costs: { usd: number; what: string; at: string; est?: boolean; baseline?: boolean }[];
  deliveries: { piece: string; version: string; approved_s: number; date: string; source?: string }[];
};
export type Recipe = {
  id: string; version: string; name: string; role: string; stage: string; status: 'production' | 'candidate' | 'gold' | 'retired';
  engine: string; settings?: string; techniques?: string[]; licence?: string; speed?: string; lessons?: string[];
  known_failure?: string; superseded_by?: string; match?: string;
  stats: ClipStats & { projects: string[]; usd_per_clip: number | null; session_usd: number };
};
export type Session = { date: string; gpu: string; hours: number; usd: number; what: string; project: string; recipe: string | null };
export type Lesson = { id: string; date: string; area: string; impact: string; rule: string; evidence: string };
export type DayTrend = { date: string; gpu_usd: number; other_usd: number; gpu_hours: number; clips: number; judged: number; keep: number; lessons: number; approved_s: number; keep_rate: number | null };
export type ScopeResult = {
  project: string; title: string | null; pipeline: string; runtime_s: number; deadline_days: number | null;
  work: { recipe: string; units: number; unit: string; gpu: string; gpu_hours: number; usd: number }[];
  equipment: { gpu: string; vram_gb: number; gpu_hours: number; usd: number; concurrent_needed: number; concurrent_available: number; fits: boolean; work_days_on_one: number; role: string }[];
  storage: { model_stacks: string[]; model_gb: number; working_gb: number; vault_after_gb: number; vault_size_gb: number; fits: boolean; resize_gb: number; resize_usd_month: number };
  cost: { gpu_usd: number; gpu_usd_high: number; price_usd: number; price_usd_high: number; cacs_forecast: number | null; note: string };
  verdict: string; expansions: { id: string; trigger: string; what: string; standing_usd_month?: number | null; note?: string }[]; assumptions: string[];
};
export type Catalog = {
  gpus: { class: string; vram_gb: number; usd_hr: number; high_perf: boolean; speed_vs_h100: number; measured: boolean; role: string }[];
  storage: { vault: { id: string; dc: string; size_gb: number; used_gb_est: number; usd_gb_month: number; ceiling_pct: number } };
  limits: { concurrent_high_perf_gpus: number; concurrent_other_gpus_assumed: number };
  expansion: { id: string; trigger: string; what: string; standing_usd_month?: number | null; standing_usd_month_per_100gb?: number; note?: string }[];
};
export type HallProject = {
  slug: string; title: string; kind?: string; status: string; started?: string | null; budget_cap_usd?: number | null; sessions: number; gpu_hours: number;
  gpu_usd: number; other_usd: number; total_usd: number; budget_used?: number | null; clips: number; judged: number; keep_rate: number | null;
  first_pass_yield: number | null; approved_s: number; cacs: number | null; last_activity?: string | null; deliveries: unknown[];
  gpu_classes: string[]; recipes: string[]; scorecards: unknown[]; scopes: number[];
};
export type HallData = { generated_at: string; projects: HallProject[]; [k: string]: unknown };
export type DataCenterIntel = {
  version: string; generated_at: string; definitions: Record<string, string>;
  global: ClipStats & {
    projects_active: number; projects_intake: number; sessions: number; gpu_hours: number; gpu_usd: number; other_usd: number; total_usd: number;
    cacs: number | null; recipes: Record<string, number>; lessons: number; scorecards: number; untagged_sessions: number;
    standing: { what: string; usd_month: number }[]; standing_usd_month: number;
  };
  projects: DCProject[]; recipes: Recipe[]; scorecards: Scorecard[]; trend: DayTrend[]; sessions: Session[]; lessons: Lesson[];
  scopes?: ScopeResult[]; catalog?: Catalog;
  hall?: HallData;
};

export const intelConfigured = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

/** The latest published summary, or null when nothing has been published yet (the page shows how to publish). */
export async function loadIntel(): Promise<DataCenterIntel | null> {
  if (!intelConfigured()) return null;
  try {
    const res = await get('datacenter/intel.json', { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const text = await new Response(res.stream).text();
    return JSON.parse(text) as DataCenterIntel;
  } catch {
    return null;
  }
}

export const usd = (n: number | null | undefined, dp = 2) => (n == null ? '-' : `$${n.toFixed(dp)}`);
export const pct = (r: number | null | undefined) => (r == null ? '-' : `${Math.round(r * 100)}%`);

const HALL_STATUS: Record<string, string> = { intake: 'intake', scoping: 'intake', launched: 'active', production: 'active', delivered: 'done', paused: 'paused', archived: 'archived' };
/** The published Hall merged with the live project registry (titles, status, caps; registry-only projects added). */
// Both studio machines for the Hall's Studio Edge bench: the same heartbeat snapshot as the Console's Machines panel
// (genovus-mission-control/nodes.py), trimmed to what the bench shows. No task inputs, results or ids leave here.
export type HallNode = { id: string; role: string; gpu: { name: string; vramMb: number } | null; online: boolean; health: 'online' | 'late' | 'offline'; beatS: number | null; lastBeat: string; status: NodeStatus | null };
export type HallNodes = { observedAt: string | null; stale: boolean; source: 'live' | 'snapshot'; open: number; nodes: HallNode[] };
export function hallNodes(m: MissionState | null): HallNodes | null {
  const n = m?.nodes; if (!n) return null;
  return {
    observedAt: n.observedAt, stale: n.stale, source: n.source ?? 'snapshot', open: (n.tasks.counts.queued ?? 0) + (n.tasks.counts.running ?? 0),
    nodes: n.nodes.map((x) => ({ id: x.id, role: x.role, gpu: x.gpu, online: x.online, health: x.health ?? (x.online ? 'online' : 'offline'), beatS: x.beatS ?? null, lastBeat: x.lastBeat,
      status: x.status ? { ...x.status, busyTask: x.status.busyTask ? 'yes' : undefined } : null })),
  };
}

export function hallData(h: HallData, registry: MotionProject[]): HallData {
  const bySlug = new Map(h.projects.map((p) => [p.slug, p]));
  const projects: HallProject[] = h.projects.map((p) => {
    const r = registry.find((x) => x.slug === p.slug);
    return r ? { ...p, title: r.title, status: HALL_STATUS[r.status] ?? p.status, budget_cap_usd: r.budget_cap_usd ?? p.budget_cap_usd } : p;
  });
  for (const r of registry) if (!bySlug.has(r.slug)) projects.push({ slug: r.slug, title: r.title, kind: r.kind, status: HALL_STATUS[r.status] ?? 'intake', started: r.launched_at?.slice(0, 10) ?? null,
    budget_cap_usd: r.budget_cap_usd, sessions: 0, gpu_hours: 0, gpu_usd: 0, other_usd: 0, total_usd: 0, budget_used: 0, clips: 0, judged: 0, keep_rate: null, first_pass_yield: null,
    approved_s: 0, cacs: null, last_activity: r.updated_at.slice(0, 10), deliveries: [], gpu_classes: [], recipes: r.frame?.recipes ?? [], scorecards: [], scopes: [] });
  return { ...h, projects: projects.filter((p) => p.status !== 'archived') };
}
