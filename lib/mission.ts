// Mission Control (GEN-ENTERPRISE-ORCHESTRATION-004): the live state of every production, read from private Blob.
// The snapshots are built outside this public repository from the studio's real records (receipts, commits, room
// versions, GPU sessions, order events). Two separate files: `state` (staff) and `showcase` (presentation projection
// built from an allowlist, so a screen-share can never reveal costs, notes, paths or unreleased media).
// Contract 2 (ENT-MC-001 v1.1 section 2): every feed event carries the `mc.event/1` envelope (immutable id, monotonic
// `seq` cursor, live/replay mode, source vs observed time, order/attempt/agent, artifacts). Unknown actuals are null.
import { get } from '@vercel/blob';

export type Level = 'verified' | 'published' | 'billed' | 'reported' | 'logged';
export type Milestone = {
  id?: string; label: string; status: 'evidence' | 'active' | 'queued' | 'attention' | 'planned' | 'gated'; gate?: string | null;
  approval?: string | null; orders?: string[]; evidence_count: number; levels: Partial<Record<Level, number>>; first_at?: string | null;
  last_at: string | null; refs?: { id: string; seq?: number; title: string; at: string; level: Level }[];
};
export type MProject = {
  slug: string; title: string; client: string; kind: string; accent?: string; stage: string | null; sample?: boolean; events: number;
  /** presentation projection only: the operator approved this production's real name and artwork for a shared screen */
  visual?: boolean;
  levels: Partial<Record<Level, number>>; last_verified_at: string | null; last_verified?: string | null; last_activity_at?: string | null;
  /** absent in a presentation whose set hides version counts */
  versions?: number; latest_version?: string | null; gpu_minutes: number | null; gpu_usd?: number | null; gpu_sessions?: number;
  milestones: Milestone[]; open_orders?: string[];
};
export type Attempt = { attempt?: string; worker?: string; claimed_at: string; last_beat: string; beats: number; ended_at?: string; result?: string; note?: string; host?: string; evidence?: Record<string, unknown> };
export type MOrder = { order: string; project: string; title?: string; showcase?: string; state: string; lane?: string; depends?: string[]; queued_at?: string; attempts: Attempt[]; stale_for_s?: number;
  /** a Helix draft (state 'draft' until an approver approves it; inbox.py) */
  drafted_by?: string; requested_by?: string; done_when?: string; budget?: string; approved_by?: string };
export type Artifact = { ref: string; hash: string | null; bytes?: number | null };
export type CostBasis = { basis: string; gpu?: string | null; minutes: number | null; usd: number | null };
export type FeedItem = {
  schema?: string; id?: string; seq?: number; mode?: 'live' | 'replay' | 'demo'; tenant?: string; project: string; kind: string; level: Level;
  title?: string; text?: string; detail?: string; agent?: string | null; actor?: string; at: string; source_at?: string | null; observed_at?: string | null;
  replay?: boolean; order?: string | null; attempt?: string | null; state?: string | null; source?: string | null; component?: string | null;
  authorization?: string | null; artifacts?: Artifact[]; cost_basis?: CostBasis | null; evidence?: Record<string, unknown>;
};
export type Worker = { id?: string; name: string; kind: string; state: string; current?: string | null; last_session_at?: string | null };
export type MissionState = {
  contract_version?: number; event_schema?: string; cursor?: number; stale_after_s?: number; refs_index?: Record<string, FeedItem>;
  generated_at: string; mode?: 'presentation'; ledger_events?: number; levels?: Partial<Record<Level, number>>; sources?: Record<string, number>;
  projects: MProject[]; orders: MOrder[]; feed: FeedItem[]; capacity: { workers: Worker[]; parallel_note: string; reviewer?: string; authority?: string };
  totals?: { events: number; verified: number; versions?: number };
  /** presentation only: the operator's active presentation set applied server-side (lib/present-sets.ts) */
  present_set?: { name: string | null; fields: ('versions' | 'next_gate' | 'handoffs' | 'milestones')[]; windows: string[]; internal: string[]; rev: number };
  /** staff state only, never sent to a browser: the presentation projections (named, all-aliased, internal sections) */
  present_blocks?: unknown;
  // operator <-> Claude Code chat journal (staff state only): confirmed decisions and what is waiting on the operator
  journal?: { open_asks: JournalItem[]; recent: JournalItem[] };
  // newest Sovi items from the bridge (staff state only; never in showcase.json)
  bridge?: { sovi: { title: string; kind: string; created_et: string; summary: string }[] };
  // what waits for a human score (staff state only): Sound Suite blind sets first, then score versions with no CSI
  scoring?: { needs: ScoringNeed[]; blind_open: number };
  // each project lane's STATE.md (staff state only; never in showcase.json); see lib/lanes.ts
  lanes?: LaneState[];
  /** Reader station: checked solicitation facts (genovus-mission-control/rfps.py; staff only). */
  rfps?: RfpFacts[];
  /** Enterprise nodes: laptop + desktop health and the shared task list (genovus-mission-control/nodes.py; staff only). */
  nodes?: NodesSnap;
};
export type NodeStatus = { gpuUtilPct?: number; vramUsedMb?: number; gpuTempC?: number; diskFreeGb?: number; ramFreeMb?: number; uptimeH?: number; busyTask?: string; busyKind?: string };
export type NodesSnap = {
  observedAt: string | null; stale: boolean; error: string | null;
  /** 'live': machines read straight from the shared task list (lib/nodes-live.ts); 'snapshot': Mission Control's 10-min publish */
  source?: 'live' | 'snapshot';
  /** health: online until 1.5 beats are missed, late until 3, then offline (beatS = the node's declared beat interval; null = legacy 12-min window) */
  nodes: { id: string; role: string; gpu: { name: string; vramMb: number } | null; cpuThreads: number | null; ramMb: number | null; lastBeat: string; online: boolean; health?: 'online' | 'late' | 'offline'; beatS?: number | null; status: NodeStatus | null; statusAt: string | null }[];
  tasks: { counts: Record<string, number>; recent: { taskId: string; kind: string; status: string; by: string | null; submittedBy: string; escalated: boolean; updatedAt: string }[] };
};
export type ScoringNeed = { kind: 'blind' | 'versions'; project: string; title: string; href: string; set_id?: string; letters?: string[]; count?: number };
export type JournalItem = { at: string; kind: 'decision' | 'note' | 'resolved' | 'ask'; project: string; title: string; detail?: string; order?: string | null; key?: string | null };

import type { LaneState } from '@/lib/lanes';
import type { RfpFacts } from '@/lib/rfps';
export type { LaneState };
export type { RfpFacts };

export const missionConfigured = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

// Per-instance cache keyed by the Blob's own ETag: a poll that finds the snapshot unchanged costs one conditional
// request to Blob (304, no body) instead of downloading and parsing the whole file again.
type Cached = { blobEtag: string; data: MissionState };
const cache: Partial<Record<'staff' | 'present', Cached>> = {};

export async function loadMission(view: 'staff' | 'present'): Promise<MissionState | null> {
  if (!missionConfigured()) return null;
  const hit = cache[view];
  try {
    const res = await get(view === 'present' ? 'missioncontrol/showcase.json' : 'missioncontrol/state.json',
      { access: 'private', useCache: false, ...(hit ? { ifNoneMatch: hit.blobEtag } : {}) });
    if (res?.statusCode === 304 && hit) return hit.data;
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const data = JSON.parse(await new Response(res.stream).text()) as MissionState;
    cache[view] = { blobEtag: res.blob.etag, data };
    return data;
  } catch {
    return hit?.data ?? null;
  }
}

/** The validator the console sends back as If-None-Match: one value per view and snapshot. */
export const missionEtag = (view: 'staff' | 'present', d: MissionState, extra = '') =>
  `"mc-${view}-${d.generated_at}${extra ? `-${extra.replace(/[^\w.:|-]/g, '')}` : ''}"`;
/** Compare an If-None-Match header with our validator, ignoring weak prefixes and quoting a proxy may add. */
export function etagMatches(header: string | null, etag: string) {
  if (!header) return false;
  const bare = (t: string) => t.trim().replace(/^W\//, '').replace(/^"|"$/g, '');
  return header.split(',').some((t) => t.trim() === '*' || bare(t) === bare(etag));
}
