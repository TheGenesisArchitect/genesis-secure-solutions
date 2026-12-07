// Mission Control (GEN-ENTERPRISE-ORCHESTRATION-004): the live state of every production, read from private Blob.
// The snapshots are built outside this public repository from the studio's real records (receipts, commits, room
// versions, GPU sessions, order events). Two separate files: `state` (staff) and `showcase` (presentation projection
// built from an allowlist, so a screen-share can never reveal costs, notes, paths or unreleased media).
import { get } from '@vercel/blob';

export type Level = 'verified' | 'published' | 'billed' | 'reported' | 'logged';
export type Milestone = {
  id?: string; label: string; status: 'evidence' | 'active' | 'queued' | 'attention' | 'planned' | 'gated'; gate?: string | null;
  approval?: string | null; orders?: string[]; evidence_count: number; levels: Partial<Record<Level, number>>; first_at?: string | null;
  last_at: string | null; refs?: { id: string; title: string; at: string; level: Level }[];
};
export type MProject = {
  slug: string; title: string; client: string; kind: string; accent?: string; stage: string | null; sample?: boolean; events: number;
  levels: Partial<Record<Level, number>>; last_verified_at: string | null; last_verified?: string | null; last_activity_at?: string | null;
  versions: number; latest_version?: string | null; gpu_minutes: number; gpu_usd?: number; milestones: Milestone[]; open_orders?: string[];
};
export type Attempt = { attempt?: string; worker?: string; claimed_at: string; last_beat: string; beats: number; ended_at?: string; result?: string; note?: string; host?: string; evidence?: Record<string, unknown> };
export type MOrder = { order: string; project: string; title?: string; showcase?: string; state: string; lane?: string; depends?: string[]; queued_at?: string; attempts: Attempt[]; stale_for_s?: number };
export type FeedItem = { id?: string; project: string; kind: string; level: Level; title?: string; text?: string; detail?: string; actor?: string; at: string; replay?: boolean; order?: string | null; state?: string | null; evidence?: Record<string, unknown> };
export type Worker = { id?: string; name: string; kind: string; state: string; current?: string | null; last_session_at?: string | null };
export type MissionState = {
  generated_at: string; mode?: 'presentation'; ledger_events?: number; levels?: Partial<Record<Level, number>>; sources?: Record<string, number>;
  projects: MProject[]; orders: MOrder[]; feed: FeedItem[]; capacity: { workers: Worker[]; parallel_note: string; reviewer?: string; authority?: string };
  totals?: { events: number; verified: number; versions: number };
};

export const missionConfigured = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

export async function loadMission(view: 'staff' | 'present'): Promise<MissionState | null> {
  if (!missionConfigured()) return null;
  try {
    const res = await get(view === 'present' ? 'missioncontrol/showcase.json' : 'missioncontrol/state.json', { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return JSON.parse(await new Response(res.stream).text()) as MissionState;
  } catch {
    return null;
  }
}
