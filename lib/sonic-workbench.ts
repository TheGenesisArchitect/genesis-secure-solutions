// Sonic Mastery workbench (Sound Suite): types and the pure access / freshness rules used by the API and the room.
// No server imports and no production names here: the data itself lives only in private Blob
// (missioncontrol/sonicworkbench/<slug>.json), produced on the studio PC by mission-control sonic_workbench.py.
// Event shape follows the GEN-SWIS-LIVE-018 COLLABORATION_CONTRACT (v1.0) event.

export type Mode = 'live' | 'replay' | 'synthetic_fixture';
export type Measurement = {
  metric_id: string; value: number | null; unit: string; method: string | null; resolution: number | null; target_id: string;
  frame_range: [number, number] | null; sample_range: [number, number] | null; reference_hash: string | null;
};
export type SwEvent = {
  event_id: string; idempotency_key: string; tenant_id: string; project_id: string; order_id: string | null; attempt_id: string | null;
  cursor: number | null; parent_event_id: string | null; source_at: string; observed_at: string | null; mode: Mode;
  kind: 'operation.started' | 'operation.measurement' | 'operation.progress' | 'operation.failed' | 'operation.completed' | 'proposal.acknowledged' | 'artifact.ready';
  tool: { id: string; version_or_digest: string | null }; operation_label: string; base_revision: string | null;
  input_refs: { ref: string; sha256: string | null; basis?: string }[]; evidence_refs: { ref: string; sha256: string | null }[];
  progress_fraction: number | null; measurements: Measurement[]; elapsed_ms: number | null; exit_code: number | null; safe_summary: string; payload_sha256: string;
};
export type SwLine = {
  id: string; label: string; start_s: number; end_s: number; frame_range: [number, number]; sample_range: [number, number];
  source: { film_in_s: number | null; film_out_s: number | null; file: string; cleaned: boolean; sha256: string | null };
  offsets: {
    audio_placement_s: number | null; audio_corr: number | null; picture_lock_ms: number | null; picture_probes: number | null; picture_note: string | null;
    filter_delay_comp_ms: number; program_shift_ms: number; rendered_at_s: number; residual_ms: number | null; join: string;
  };
  masking: { music_absent: boolean | null; dialogue_minus_music_1_4kHz_dB: number | null; music_over_dialogue_broadband_dB: number | null } | null;
  asr: { word_recall: number; low: boolean; mode: Mode } | null;
};
export type MethodNote = { method: string; resolution_ms?: number; resolution_note?: string; value_ms?: number };
export type SwVersion = {
  id: string; built_at: string; output_sha256: string; timeline_sha256: string | null; title: string | null; duration_s: number; fps: [number, number];
  black_window_s: [number, number] | null; picture: { sha256: string | null }; stems: Record<string, string>; csi: null; csi_status: string;
  lint?: { rules: string | null; blocked: boolean | null; I: number | null; TP: number | null; meter: string | null; output_sha256_matches: boolean; sha256: string;
    findings: { rule: string; level: string; at: number | null; event: string }[] };
  checks: { mode: Mode; sha256: string; file: string; attempt: string; elapsed_ms: number | null } | null;
  asr?: { mode: Mode; file: string; sha256: string; method: string | null; recall: Record<string, number | null>; mono_fold_loss_dB: number | null } | null;
  loudness?: { I_LUFS: number | null; TP_dBTP: number | null; LRA_LU: number | null; method: string | null; mode: Mode };
  mono?: { fold_loss_dB: number | null; method: string | null; flag: boolean | null };
  one_score?: { drops: { at_s: number; planned: boolean; why: string }[]; ducks_under_dialogue: number; method: string | null };
  silence_check?: { window_s: [number, number]; max_rms_50ms_dBFS: number | null; pass: boolean }[];
  silence_spans: { method: string; spans: [number, number, number][] };
  black_silence?: { window_s: [number, number]; true_silence_s: number; spans: [number, number, number][]; verdict: string };
  match: { reference: string | null; gain_db: number | null; within_tol: boolean | null; tolerance_lu: number; note: string };
  lines: SwLine[]; offset_methods: { audio_corr: MethodNote; picture_lock: MethodNote; filter_delay: MethodNote; device_latency: string };
  peaks: { bins_per_s: number; scale: string; source: string; mix: number[]; dialogue?: number[]; music?: number[] };
};
export type SwStage = { id: string; label: string; status: 'evidence' | 'none' | 'needs_operator'; evidence: ({ ref: string; sha256: string; at: string | null } | null)[]; note: string };
export type Workbench = {
  schema: 'sonic.workbench/1'; contract: string; generated_at: string; stale_after_s: number; tenant_id: string; project_id: string;
  production: { slug: string; title: string; client: string }; order_id: string | null; attempt_id: string | null; modes: Record<string, string>;
  selected: string | null; versions: SwVersion[]; stages: SwStage[];
  conflicts: { what: string; version: string; values: { value_dB: number | null; source: string; method: string; status: string }[] }[];
  csi: { value: null; status: string; rubric: string }; events: SwEvent[]; content_sha256?: string;
};
export type WorkbenchIndex = { schema: 'sonic.workbench.index/1'; generated_at: string; productions: { slug: string; title: string; generated_at: string; versions: number }[] };

/** Opaque production slug: lowercase letters, digits and dashes only (no paths, no dots). */
export const SLUG = /^[a-z0-9][a-z0-9-]{2,39}$/;
export const TENANT = 'genovus';

type ViewerLike = { staff: { role: string } | null; memberships?: { tenantId: string; role: string }[] } | null;
export type Access = { ok: true; key: string } | { ok: false; status: number; body: Record<string, unknown> };

/** Who may read a workbench. Staff only: agency members (client roles) never see internal sound evidence, whatever tenant
 *  they belong to. Presentation view returns nothing about a production. Slug is validated before it becomes a Blob key. */
export function workbenchAccess(v: ViewerLike, params: URLSearchParams): Access {
  if (!v?.staff) return { ok: false, status: 401, body: { error: 'staff only' } };
  if (params.get('view') === 'present') return { ok: false, status: 200, body: { mode: 'presentation', withheld: true } };
  const p = params.get('p');
  if (p === null || p === '') return { ok: true, key: 'missioncontrol/sonicworkbench/index.json' };
  if (!SLUG.test(p)) return { ok: false, status: 400, body: { error: 'bad production id' } };
  return { ok: true, key: `missioncontrol/sonicworkbench/${p}.json` };
}

/** A document is served only if it is the production that was asked for, in our tenant, and every event inside it
 *  belongs to that same tenant and project (no cross-tenant or cross-project references reach the browser). */
export function workbenchScopeOk(doc: Partial<Workbench>, slug: string): boolean {
  if (doc.schema !== 'sonic.workbench/1' || doc.project_id !== slug || doc.tenant_id !== TENANT) return false;
  return (doc.events ?? []).every((e) => e.tenant_id === TENANT && e.project_id === slug);
}

/** Freshness label. The snapshot's own generated_at is shown as-is (never refreshed artificially). */
export function freshness(generatedAt: string | undefined, staleAfterS: number | undefined, now: number, fetchErr?: string | null):
  { state: 'fresh' | 'stale' | 'unknown'; ageS: number | null; label: string } {
  const t = generatedAt ? Date.parse(generatedAt) : NaN;
  if (!Number.isFinite(t)) return { state: 'unknown', ageS: null, label: fetchErr ? `No data (${fetchErr})` : 'No data yet' };
  const ageS = Math.max(0, Math.round((now - t) / 1000));
  const old = ageS > (staleAfterS ?? 86400);
  const age = ageS < 3600 ? `${Math.floor(ageS / 60)}m` : ageS < 86400 ? `${Math.floor(ageS / 3600)}h` : `${Math.floor(ageS / 86400)}d`;
  if (old || fetchErr) return { state: 'stale', ageS, label: `Stale · produced ${age} ago${fetchErr ? ` · refresh failed (${fetchErr}), showing last snapshot` : ''}` };
  return { state: 'fresh', ageS, label: `Produced ${age} ago` };
}
