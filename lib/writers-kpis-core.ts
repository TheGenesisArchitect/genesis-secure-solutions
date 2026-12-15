// Types for the Writer's Room KPIs (staff only). Type-only: safe for the client component to import; the data lives in
// lib/writers-kpis.ts (server-only) and reaches staff through /api/console/writers.
export type KpiAction = { what: string; status: 'done' | 'in progress' | 'planned' | string; when: string };
export type RoomKpi = {
  roomId: string; title: string; writer: string; state: string;
  /** the pre-run credit estimate, where one was recorded (backfill) */
  budget_credits?: number | null; budget_note?: string;
  recorded_usd: number; with_estimate_usd: number; gpu_usd: number; runway_credits: number; runway_not_recorded: string[]; /** spend after the first backfill cut-off, hand-mapped from pod logs */ rerun_note?: string; llm_usd: number | null;
  rows: number; minutes: number; finished_minutes: number; per_finished_min: number | null; per_finished_min_est: number | null;
  hours: Record<string, number | string>; refused: Record<string, unknown>; retakes: Record<string, unknown>;
  reviewer: string; human_review_time: string; challenges: string[]; improve: string[]; actions: KpiAction[];
};
export type RoomKpis = {
  as_of: string; source: string; runway_credit_usd: number; method: string[];
  /** live COSTS.json from jobs started after this instant are added on top of this hand-mapped history */
  backfill_through: string;
  rooms: RoomKpi[];
  shared_rnd: { usd: number; gpu_usd: number; runway_credits: number; note: string };
  mvp: { recorded_usd: number; with_estimate_usd: number; excluded: string[] };
  projection: { path: string; usd: string; basis: string; wall: string; kind: string }[];
  cross_cutting: { c: string; doing: string; status: string }[];
};
