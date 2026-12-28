// Live machine status for the staff Console and the Data Center Hall (operator 2026-12-28: "build the live machine
// status"). READ ONLY. Reads the two node records the shared task list keeps in Blob (enterprise-dev/nodes/nodes/*.json,
// written by /api/enterprise/nodes on its preview branch) so a machine joining shows here within about a minute instead
// of waiting for Mission Control's 10-minute snapshot. Production never serves or writes the nodes API: this file only
// reads two known records by exact path (no list), behind a 30 s per-instance cache with conditional gets, so a Console
// polling every few seconds costs at most two cheap Blob reads per instance per 30 s. Task counts and recent tasks stay
// from the snapshot. Same sanitized fields as genovus-mission-control/nodes_blob.mjs (never task inputs or results).
import { get } from '@vercel/blob';
import type { MissionState, NodeStatus, NodesSnap } from '@/lib/mission';

const NODE_IDS = ['node:desktop-sovi', 'node:lenovo-genesisarch'] as const;   // = NODES in lib/nodes-core.ts (enterprise-nodes)
const ALIVE_MS = 12 * 60_000;                                                   // = NODE_ALIVE_MS (beats every 5 min)
const TTL_MS = 30_000;
const key = (id: string) => `enterprise-dev/nodes/nodes/${id.replace(/:/g, '_')}.json`;

type Raw = { id: string; role: string; caps?: { gpu?: { name?: unknown; vramMb?: number } | null; cpuThreads?: number; ramMb?: number }; lastBeat: string; status?: NodeStatus | null; statusAt?: string | null };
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
      lastBeat: n.lastBeat, online: now - Date.parse(n.lastBeat) < ALIVE_MS,
      status: n.status ?? null, statusAt: n.statusAt ?? null,
    })).sort((a, b) => a.id.localeCompare(b.id)),
    tasks: snap?.tasks ?? { counts: {}, recent: [] },
  };
  return { ...m, nodes };
}

/** A short fingerprint of the machine state, folded into the staff ETag so a new heartbeat is never answered 304. */
export const nodesTag = (m: MissionState) =>
  m.nodes ? m.nodes.nodes.map((n) => `${n.online ? 1 : 0}${n.statusAt ?? n.lastBeat}`).join('|') : '';
