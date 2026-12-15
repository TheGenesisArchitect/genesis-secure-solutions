// Writer's Room registry (Writers Console v2, Enterprise FORGED room "Writer's Room"): ONE list of every room, merging the
// legacy access-list rooms (writers/access.json) and the self-serve account rooms (writers/accounts/*), grouped by writer
// (tenant). PURE: relative .ts imports only, so scripts/test-writers-registry.mts loads it in plain Node. The server half
// (lib/writers-registry-server.ts) reads private Blob and feeds `RegistryInput`. Staff only; it never carries an email.
import { usedSlots, type Account, type Project } from './writers-accounts.ts';

export const STAGES = ['uploaded', 'parsing', 'voicing', 'review', 'released'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = { uploaded: 'Uploaded', parsing: 'Parsing', voicing: 'Voicing', review: 'Review', released: 'Released' };

/** What the server read about one room's manifest (no media paths, no text). */
export type ManifestFacts = {
  title: string; kind: string; pages: number; generated_at: string; version: string | null;
  scenes: number; characters: number; minutes: number; toConfirm: number;
  preview: { scenes_ready: number; scenes_total: number } | null;
};
export type JobFacts = { status: string; verdict: string | null; step: string | null; updatedAt: string | null; last: string | null; failed: string | null };
export type StateFacts = { answers: number; openToConfirm: number; requests: number; notes: number; lastAt: string | null };

export type RegistryInput = {
  /** access.json rooms with the NUMBER of people on each (never the addresses) */
  access: { roomId: string; people: number }[];
  accounts: Account[];
  manifests: Record<string, ManifestFacts | null>;
  /** room state 'writer' ({ name }), set by the studio */
  writerNames: Record<string, string>;
  jobs: Record<string, JobFacts | null>;
  states: Record<string, StateFacts | null>;
  /** people a writer shared the room with (count) */
  shares: Record<string, number>;
  nowMs: number;
};

export type RegistryRoom = {
  key: string;                       // roomId, or `p:<projectId>` before a room exists
  roomId: string | null;
  source: 'access' | 'account';
  accountId: string | null;
  projectId: string | null;
  jobId: string | null;
  title: string;
  writer: string;
  tenant: string;
  stage: Stage;
  held: boolean;
  released: boolean;
  releasedAt: string | null;
  verdict: string | null;
  jobStatus: string | null;
  version: string | null;
  preview: ManifestFacts['preview'];
  minutes: number | null;
  scenes: number | null;
  people: number;                    // access-list people or share recipients
  waiting: { answers: number; openToConfirm: number; requests: number; notes: number };
  waivers: number;
  lastAt: string | null;
  lastWhat: string | null;
};
export type Tenant = { key: string; name: string; source: 'account' | 'access'; plan: string | null; slots: { used: number; quota: number } | null; rooms: RegistryRoom[] };
export type NeedItem = { level: 'blocked' | 'validating' | 'building'; roomKey: string; title: string; what: string; detail: string };
export type Registry = {
  tenants: Tenant[];
  counts: { writers: number; rooms: number; released: number; review: number; held: number; inProgress: number; waiting: number };
  needs: NeedItem[];
};

const SLUG = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'writer';
const max = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

/** The shelf stage of an account project (job status first: it is fresher than the project's own step). */
export function stageOf(p: Project, job: JobFacts | null): { stage: Stage; held: boolean } {
  if (p.releasedAt) return { stage: 'released', held: false };
  const js = job?.status ?? null;
  if (js === 'failed') return { stage: stageFromStep(job?.step ?? p.status), held: true };
  if (js === 'review' || p.status === 'room_ready') return { stage: 'review', held: job?.verdict === 'hold' || p.release?.state === 'held' };
  if (js === 'running') return { stage: stageFromStep(job?.step ?? p.status), held: false };
  return { stage: stageFromStep(p.status), held: false };
}
function stageFromStep(s: string): Stage {
  if (s === 'uploading' || s === 'received') return 'uploaded';
  if (s === 'reading') return 'parsing';
  if (s === 'casting' || s === 'table_read') return 'voicing';
  if (s === 'room_ready') return 'review';
  return 'uploaded';
}

export function buildRegistry(x: RegistryInput): Registry {
  const rooms: RegistryRoom[] = [];
  const tenants = new Map<string, Tenant>();
  const tenantFor = (name: string | null, fallbackKey: string, fallbackName: string, source: 'account' | 'access') => {
    const key = name ? `w:${SLUG(name)}` : fallbackKey;
    let t = tenants.get(key);
    if (!t) { t = { key, name: name ?? fallbackName, source, plan: null, slots: null, rooms: [] }; tenants.set(key, t); }
    return t;
  };
  const seen = new Set<string>();

  for (const a of x.accounts) {
    const projects = a.projects.filter((p) => p.status !== 'uploading');
    // the writer's name: the studio sets it per room; an account takes the first one any of its rooms carries
    const name = projects.map((p) => (p.roomId ? x.writerNames[p.roomId] : '')).find((n) => !!n) || null;
    const t = tenantFor(name, `a:${a.accountId}`, `Writer account ${a.accountId.slice(0, 6)}`, 'account');
    t.source = 'account';
    t.plan = a.plan;
    t.slots = { used: usedSlots(a, x.nowMs), quota: a.quota };
    for (const p of projects) {
      const job = p.jobId ? x.jobs[p.jobId] ?? null : null;
      const m = p.roomId ? x.manifests[p.roomId] ?? null : null;
      const st = p.roomId ? x.states[p.roomId] ?? null : null;
      const { stage, held } = stageOf(p, job);
      if (p.roomId) seen.add(p.roomId);
      const r: RegistryRoom = {
        key: p.roomId ?? `p:${p.projectId}`, roomId: p.roomId, source: 'account', accountId: a.accountId, projectId: p.projectId, jobId: p.jobId,
        title: m?.title || p.title, writer: t.name, tenant: t.key, stage, held, released: !!p.releasedAt, releasedAt: p.releasedAt,
        verdict: job?.verdict ?? null, jobStatus: job?.status ?? null, version: m?.version ?? null, preview: m?.preview ?? null,
        minutes: m ? m.minutes : null, scenes: m ? m.scenes : null, people: p.roomId ? x.shares[p.roomId] ?? 0 : 0,
        waiting: { answers: st?.answers ?? 0, openToConfirm: st?.openToConfirm ?? 0, requests: st?.requests ?? 0, notes: st?.notes ?? 0 },
        waivers: p.release?.waivers?.length ?? 0,
        lastAt: max(max(p.updatedAt, job?.updatedAt ?? null), st?.lastAt ?? null), lastWhat: job?.last ?? null,
      };
      rooms.push(r); t.rooms.push(r);
    }
  }
  for (const ar of x.access) {
    if (seen.has(ar.roomId)) continue;
    seen.add(ar.roomId);
    const m = x.manifests[ar.roomId] ?? null;
    const st = x.states[ar.roomId] ?? null;
    const name = x.writerNames[ar.roomId] || null;
    const t = tenantFor(name, `r:${ar.roomId}`, 'Access-list room', 'access');
    const r: RegistryRoom = {
      key: ar.roomId, roomId: ar.roomId, source: 'access', accountId: null, projectId: null, jobId: null,
      title: m?.title || ar.roomId, writer: t.name, tenant: t.key, stage: m ? 'released' : 'uploaded', held: false,
      // an access-list room is open to the people listed on it: "released" to them when anyone is listed
      released: !!m && ar.people > 0, releasedAt: null, verdict: null, jobStatus: null, version: m?.version ?? null, preview: m?.preview ?? null,
      minutes: m ? m.minutes : null, scenes: m ? m.scenes : null, people: ar.people + (x.shares[ar.roomId] ?? 0),
      waiting: { answers: st?.answers ?? 0, openToConfirm: st?.openToConfirm ?? 0, requests: st?.requests ?? 0, notes: st?.notes ?? 0 },
      waivers: 0, lastAt: max(m?.generated_at ?? null, st?.lastAt ?? null), lastWhat: null,
    };
    if (m && ar.people === 0) r.stage = 'review';
    rooms.push(r); t.rooms.push(r);
  }

  const order: Record<Stage, number> = { review: 0, voicing: 1, parsing: 2, uploaded: 3, released: 4 };
  const list = [...tenants.values()];
  for (const t of list) t.rooms.sort((a, b) => order[a.stage] - order[b.stage] || (b.lastAt ?? '').localeCompare(a.lastAt ?? ''));
  list.sort((a, b) => b.rooms.length - a.rooms.length || a.name.localeCompare(b.name));
  const needs = needsYou(rooms);
  return {
    tenants: list,
    counts: {
      writers: list.length, rooms: rooms.length,
      released: rooms.filter((r) => r.released).length,
      review: rooms.filter((r) => r.stage === 'review' && !r.held && !r.released).length,
      held: rooms.filter((r) => r.held).length,
      inProgress: rooms.filter((r) => r.stage !== 'review' && r.stage !== 'released' && !r.held).length,
      waiting: needs.length,
    },
    needs,
  };
}

/** Everything waiting on staff, most urgent first. One item per cause per room. */
export function needsYou(rooms: RegistryRoom[]): NeedItem[] {
  const out: NeedItem[] = [];
  for (const r of rooms) {
    if (r.held) out.push({ level: 'blocked', roomKey: r.key, title: r.title, what: r.jobStatus === 'failed' ? 'Job failed: held for a closer look' : 'Held', detail: r.verdict ? `reviewer verdict ${r.verdict}` : 'see the room cockpit' });
    else if (r.stage === 'review' && !r.released) {
      out.push({ level: r.verdict && r.verdict !== 'release' ? 'blocked' : 'validating', roomKey: r.key, title: r.title, what: 'Ready for staff review', detail: r.verdict ? `reviewer verdict ${r.verdict}` : 'no reviewer verdict on record' });
    }
    if (r.preview && r.preview.scenes_ready < r.preview.scenes_total) out.push({ level: 'building', roomKey: r.key, title: r.title, what: 'Scene preview only', detail: `${r.preview.scenes_ready} of ${r.preview.scenes_total} scenes voiced` });
    if (r.waiting.answers) out.push({ level: 'validating', roomKey: r.key, title: r.title, what: 'Writer answered flagged lines', detail: `${r.waiting.answers} answer${r.waiting.answers === 1 ? '' : 's'}: re-voice any changed line` });
    if (r.waiting.requests) out.push({ level: 'validating', roomKey: r.key, title: r.title, what: 'Writer requests', detail: `${r.waiting.requests} open` });
    if (r.waiting.notes) out.push({ level: 'building', roomKey: r.key, title: r.title, what: 'Writer notes', detail: `${r.waiting.notes} note${r.waiting.notes === 1 ? '' : 's'} to the studio` });
  }
  const rank = { blocked: 0, validating: 1, building: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** A room in the registry by its key (roomId, or p:<projectId>). */
export const findRoom = (g: Registry, key: string) => g.tenants.flatMap((t) => t.rooms).find((r) => r.key === key) ?? null;
