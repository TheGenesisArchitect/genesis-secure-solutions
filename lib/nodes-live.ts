// Live machine status for the staff Console and the Data Center Hall (operator 2026-12-28: "build the live machine
// status"). READ ONLY. Reads the two node records the shared task list keeps in Blob (enterprise-dev/nodes/nodes/*.json,
// written by /api/enterprise/nodes on its preview branch) so a machine joining shows here within about a minute instead
// of waiting for Mission Control's 10-minute snapshot. Production never serves or writes the nodes API: this file only
// reads two known records by exact path (no list), behind a 15 s per-instance cache with conditional gets, so a Console
// polling every few seconds costs at most two cheap Blob reads per instance per 15 s. Task counts and recent tasks stay
// from the snapshot. Same sanitized fields as genovus-mission-control/nodes_blob.mjs (never task inputs or results).
import { get } from '@vercel/blob';
import type { MissionState, NodeStatus, NodesSnap } from '@/lib/mission';

const NODE_IDS = ['node:desktop-sovi', 'node:lenovo-genesisarch'] as const;   // = NODES in lib/nodes-core.ts (enterprise-nodes)
const ALIVE_MS = 12 * 60_000;                                                   // = NODE_ALIVE_MS (legacy: no beatS)
const TTL_MS = 15_000;
const key = (id: string) => `enterprise-dev/nodes/nodes/${id.replace(/:/g, '_')}.json`;

type Raw = { id: string; role: string; caps?: { gpu?: { name?: unknown; vramMb?: number } | null; cpuThreads?: number; ramMb?: number }; lastBeat: string; beatS?: number; status?: NodeStatus | null; statusAt?: string | null };
/** = nodeHealth in lib/nodes-core.ts (enterprise-nodes): late after 1.5 missed beats, offline after 3; no beatS = legacy window */
export function nodeHealth(n: { lastBeat: string; beatS?: number | null }, nowMs: number): 'online' | 'late' | 'offline' {
  const age = nowMs - Date.parse(n.lastBeat);
  if (!n.beatS) return age < ALIVE_MS ? 'online' : 'offline';
  return age < n.beatS * 1500 ? 'online' : age < n.beatS * 3000 ? 'late' : 'offline';
}
const recs = new Map<string, { etag: string; rec: Raw }>();
let cached: { at: number; nodes: Raw[] } | null = null;
let inflight: Promise<Raw[] | null> | null = null;

async function readNode(id: string): Promise<Raw | null> {
  const hit = recs.get(id);
  const r = await get(key(id), { access: 'private', useCache: false, ...(hit ? { ifNoneMatch: hit.etag } : {}) });
  if (r?.statusCode === 304 && hit) return hit.rec;
  if (!r || r.statusCode !== 200 || !r.stream) return null;   // not registered yet
  const rec = JSON.parse(await new Response(r.stream).text()) as Raw;
  recs.set(id, { etag: r.blob.etag, rec });
  return rec;
}

async function fetchNodes(): Promise<Raw[] | null> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.nodes;
  inflight ??= Promise.all(NODE_IDS.map(readNode))
    .then((rs) => { const nodes = rs.filter((x): x is Raw => !!x); cached = { at: Date.now(), nodes }; return nodes; })
    .catch(() => null)
    .finally(() => { inflight = null; });
  return inflight;
}

/** The mission state with its machines read live; a copy (loadMission caches the object). Falls back to the snapshot. */
export async function withLiveNodes(m: MissionState | null): Promise<MissionState | null> {
  if (!m || !process.env.BLOB_READ_WRITE_TOKEN) return m;
  const raw = await fetchNodes();
  const snap = m.nodes;
  if (!raw || raw.length === 0) return snap ? { ...m, nodes: { ...snap, source: 'snapshot' } } : m;
  const now = Date.now();
  const nodes: NodesSnap = {
    observedAt: new Date(cached?.at ?? now).toISOString(), stale: false, error: null, source: 'live',
    nodes: raw.map((n) => ({
      id: n.id, role: n.role,
      gpu: n.caps?.gpu ? { name: String(n.caps.gpu.name).slice(0, 80), vramMb: Number(n.caps.gpu.vramMb) || 0 } : null,
      cpuThreads: n.caps?.cpuThreads ?? null, ramMb: n.caps?.ramMb ?? null,
      lastBeat: n.lastBeat, beatS: n.beatS ?? null, health: nodeHealth(n, now), online: nodeHealth(n, now) !== 'offline',
      status: n.status ?? null, statusAt: n.statusAt ?? null,
    })).sort((a, b) => a.id.localeCompare(b.id)),
    tasks: snap?.tasks ?? { counts: {}, recent: [] },
  };
  return { ...m, nodes };
}

/** A short fingerprint of the machine state, folded into the staff ETag so a new heartbeat is never answered 304. */
export const nodesTag = (m: MissionState) =>
  m.nodes ? m.nodes.nodes.map((n) => `${(n.health ?? (n.online ? 'online' : 'offline'))[0]}${n.statusAt ?? n.lastBeat}`).join('|') : '';
