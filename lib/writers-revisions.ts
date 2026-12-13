// Living rooms (operator 2026-12-13: "We should be able to make modification and push to the platform ... evolve
// dynamically"): a RELEASED room can take revisions without the writer ever losing what they are hearing.
//   writers/rooms/<roomId>/manifest.json          LIVE (what the writer hears). Only staff Publish / Roll back write it.
//   writers/rooms/<roomId>/manifest.next.json     STAGED revision (a fix run on a released room writes this, never live)
//   writers/rooms/<roomId>/manifest.v<x.y>.json   ARCHIVED manifests (written on publish / rollback, never deleted)
//   writers/rooms/<roomId>/media/v<x.y>/<path>    media NEW in revision v<x.y>; unchanged files keep their live path
//   writers/rooms/<roomId>/REVIEW.v<x.y>.json     the reviewer's report for that revision (the original REVIEW.json,
//                                                  the evidence of the first release, is never overwritten)
// Media of old versions are never deleted by this flow. Version numbers only ever go up (the next revision is one past
// the highest version this project has ever assigned, so a rollback never lets a later revision reuse media keys).
// PURE: no server-only imports (scripts/test-writers.mts runs these rules on synthetic data).
import type { Account, Project } from './writers-accounts.ts';
import { listedPaths, type RoomManifest } from './writers-core.ts';

export const VERSION_RE = /^v(\d{1,3})\.(\d{1,3})$/;
export const BASE_VERSION = 'v0.1';
export const NEXT_DOC = 'manifest.next.json';
export const LIVE_DOC = 'manifest.json';
/** the room documents staff tooling may read / write: live, staged, archived */
export const ROOM_DOC = /^manifest(?:\.next|\.v\d{1,3}\.\d{1,3})?\.json$/;
export const archiveDoc = (version: string) => `manifest.${version}.json`;
export const roomDocKey = (roomId: string, name: string) => `writers/rooms/${roomId}/${name}`;
export const reviewDoc = (version: string) => `REVIEW.${version}.json`;

export type RevisionEvent = { version: string; at: string; by: string; summary: string; action: 'publish' | 'rollback' | 'discard'; from?: string };
export type StagedRevision = { version: string; base: string; jobId: string; at: string; summary: string };
/** On the project (account doc). `live` = the version the writer hears; `archived` = versions with a manifest.v<x>.json. */
export type Revisions = { live: string; staged: StagedRevision | null; archived: string[]; history: RevisionEvent[] };
/** On the job: the run is a revision of a released room (set at claim; null = today's unreleased behaviour). */
export type JobRevision = { version: string; base: string };

const num = (v: string | null | undefined): [number, number] | null => {
  const m = VERSION_RE.exec(v ?? '');
  return m ? [Number(m[1]), Number(m[2])] : null;
};
export const validVersion = (v: unknown): v is string => typeof v === 'string' && !!num(v);
/** -1 / 0 / 1; an invalid version sorts first */
export function cmpVersion(a: string, b: string): number {
  const x = num(a) ?? [-1, -1], y = num(b) ?? [-1, -1];
  return Math.sign(x[0] - y[0] || x[1] - y[1]);
}
export function bumpVersion(v: string): string {
  const x = num(v) ?? [0, 1];
  return `v${x[0]}.${x[1] + 1}`;
}

export const revisionsOf = (p: Project): Revisions => p.revisions ?? { live: BASE_VERSION, staged: null, archived: [], history: [] };

/** Every version this project (and its job) has ever used. */
function versionsSeen(p: Project, jobRev?: JobRevision | null): string[] {
  const r = revisionsOf(p);
  return [r.live, r.staged?.version, ...r.archived, ...r.history.flatMap((h) => [h.version, h.from]), jobRev?.version, jobRev?.base]
    .filter((v): v is string => validVersion(v));
}
/** The version a new revision gets: one past the highest ever seen (never reuses a number, even after a rollback). */
export function nextRevisionVersion(p: Project, jobRev?: JobRevision | null): string {
  return bumpVersion(versionsSeen(p, jobRev).reduce((a, b) => (cmpVersion(b, a) > 0 ? b : a), BASE_VERSION));
}

/** The archived version a "Roll back" restores: the one that was live just before the current one (the `from` of the
 *  publish that made it live), else the highest archived version below it; none -> null. */
export function rollbackTarget(r: Revisions): string | null {
  const pub = [...r.history].reverse().find((h) => h.action === 'publish' && h.version === r.live);
  if (pub?.from && pub.from !== r.live && r.archived.includes(pub.from)) return pub.from;
  const lower = r.archived.filter((v) => cmpVersion(v, r.live) < 0).sort(cmpVersion);
  return lower.length ? lower[lower.length - 1] : null;
}

export const cleanSummary = (s: unknown) =>
  (typeof s === 'string' ? s.replace(/[\u0000-\u001F\u007F<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '');

const withProject = (a: Account, projectId: string, at: string, fn: (p: Project) => Project | string): Account | string => {
  const p = a.projects.find((x) => x.projectId === projectId);
  if (!p) return 'missing';
  const next = fn(p);
  if (typeof next === 'string') return next;
  return { ...a, updatedAt: at, projects: a.projects.map((x) => (x.projectId === projectId ? { ...next, updatedAt: at } : x)) };
};
const pushHistory = (r: Revisions, e: RevisionEvent) => [...r.history, e].slice(-50);

/** room-ready of a revision run: record the staged revision (the writer's room, release and shelf are untouched). */
export function stageRevision(a: Account, projectId: string, s: StagedRevision, nowMs: number): Account | string {
  return withProject(a, projectId, new Date(nowMs).toISOString(), (p) => {
    if (!p.releasedAt) return 'not released';
    const r = revisionsOf(p);
    return { ...p, revisions: { ...r, staged: s } };
  });
}

/** Staff Publish: staged -> live; the old live version is archived; a history entry is recorded. */
export function publishRevision(a: Account, projectId: string, by: string, nowMs: number): Account | string {
  const at = new Date(nowMs).toISOString();
  return withProject(a, projectId, at, (p) => {
    const r = revisionsOf(p);
    if (!p.releasedAt || !r.staged) return 'none';
    const s = r.staged;
    const archived = r.archived.includes(r.live) ? r.archived : [...r.archived, r.live];
    return { ...p, revisions: { live: s.version, staged: null, archived, history: pushHistory(r, { version: s.version, at, by, summary: s.summary, action: 'publish', from: r.live }) } };
  });
}

/** Staff Roll back: the previous archived version becomes live again; the current live one is archived first. */
export function rollbackRevision(a: Account, projectId: string, by: string, nowMs: number): Account | string {
  const at = new Date(nowMs).toISOString();
  return withProject(a, projectId, at, (p) => {
    const r = revisionsOf(p);
    const to = rollbackTarget(r);
    if (!p.releasedAt || !to) return 'none';
    const archived = r.archived.includes(r.live) ? r.archived : [...r.archived, r.live];
    return { ...p, revisions: { ...r, live: to, archived, history: pushHistory(r, { version: to, at, by, summary: `Rolled back to ${to}`, action: 'rollback', from: r.live }) } };
  });
}

/** Staff Discard: the staged revision is dropped (its media stay in storage, unreferenced). */
export function discardRevision(a: Account, projectId: string, by: string, nowMs: number): Account | string {
  const at = new Date(nowMs).toISOString();
  return withProject(a, projectId, at, (p) => {
    const r = revisionsOf(p);
    if (!r.staged) return 'none';
    return { ...p, revisions: { ...r, staged: null, history: pushHistory(r, { version: r.staged.version, at, by, summary: r.staged.summary, action: 'discard', from: r.live }) } };
  });
}

/** Which manifest a room page shows: the staged one only for staff asking ?rev=next; everyone else the live one. */
export const manifestVariant = (staff: boolean, rev: unknown): 'live' | 'next' => (staff && rev === 'next' ? 'next' : 'live');

/** The live manifest's media (path + sha256), so a revision can reuse unchanged files by reference. */
export function liveMedia(m: RoomManifest | null): { path: string; sha256: string }[] {
  if (!m) return [];
  // + the original script (never served by the media route, but a revision that keeps it reuses the live file)
  return [...listedPaths(m).values(), ...(m.source ? [m.source] : [])].filter((r) => typeof r.sha256 === 'string' && r.sha256).map((r) => ({ path: r.path, sha256: r.sha256 as string }));
}

/** The version label a room shows: the manifest's revision, else the one in the read's title (v0.1 rooms). */
export function roomVersionLabel(m: RoomManifest): string | null {
  if (m.revision && validVersion(m.revision.version)) return m.revision.version;
  return /\bv\d{1,3}\.\d{1,3}\b/.exec(m.read?.title ?? '')?.[0] ?? null;
}

/** Parse a stored manifest text; null unless it is writers.room/1 for this room. */
export function parseManifestText(text: string | null, roomId: string): RoomManifest | null {
  if (!text) return null;
  try {
    const m = JSON.parse(text) as RoomManifest;
    return m && m.schema === 'writers.room/1' && m.roomId === roomId ? m : null;
  } catch { return null; }
}
