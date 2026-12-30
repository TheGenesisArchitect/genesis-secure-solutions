// Writer's Room self-serve accounts: the PURE half (no server-only, relative .ts imports) so the plain-Node tests in
// scripts/test-writers.mts load it directly. Storage is private Vercel Blob JSON, keyed by a stable accountId:
//   writers/accounts/<accountId>.json          writers.account/1 (below), written with ETag ifMatch (no lost updates)
//   writers/emails/<sha256(email)>.json        { accountId }  create-only pointer: email -> account (no raw email in paths)
//   writers/uploads/<accountId>/<projectId>/source.<ext>   the writer's file, uploaded straight from the browser
//   writers/queue/<jobId>.json                 writers.job/1, status 'queued', for the processing pipeline (built separately)
// `plan` is the account's subscription plan. It is NOT the per-room `Tier` ('page' | 'stage' | 'press', Printing Press
// gating in writers-core.ts); the two never mix.

import type { JobRevision, Revisions } from './writers-revisions.ts';

export const ACCOUNT_ID = /^[a-z0-9]{20}$/;
export const PROJECT_ID = /^[a-z0-9]{16}$/;
export const JOB_ID = /^[a-z0-9]{16}$/;
export const EMAIL_HASH = /^[a-f0-9]{64}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export type Plan = 'tier1';
export const PLAN_QUOTA: Record<Plan, number> = { tier1: 3 };
export const PLAN_LABEL: Record<Plan, string> = { tier1: 'Tier 1' };

export type ProjectFormat = 'feature' | 'pilot' | 'stage play';
export const PROJECT_FORMATS: readonly ProjectFormat[] = ['feature', 'pilot', 'stage play'];
/** Writer-facing labels ('TV pilot', so the word never reads as an internal programme name). */
export const FORMAT_LABEL: Record<ProjectFormat, string> = { feature: 'Feature film', pilot: 'TV pilot', 'stage play': 'Stage play' };

/** `uploading` = a slot reserved while the browser sends the file (it counts against the quota until it expires). */
export type ProjectStatus = 'uploading' | 'received' | 'reading' | 'casting' | 'table_read' | 'room_ready';
export const STEP_IDS = ['received', 'reading', 'casting', 'table_read', 'room_ready'] as const;
export type StepId = (typeof STEP_IDS)[number];
export const STEP_LABEL: Record<StepId, string> = {
  received: 'Received', reading: 'Reading the script', casting: 'Casting', table_read: 'Table read', room_ready: 'Room ready',
};
export type Step = { id: StepId; label: string; state: 'done' | 'current' | 'todo'; at: string | null };

export type SourceExt = 'pdf' | 'fdx' | 'fountain' | 'docx';
export const SOURCE_CT: Record<SourceExt, string> = {
  pdf: 'application/pdf',
  fdx: 'application/xml',
  fountain: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
/** Direct-to-storage cap (the browser uploads straight to Blob, so the ~4.5 MB function body limit no longer applies). */
export const DIRECT_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
export const DIRECT_UPLOAD_TOO_LARGE = 'Scripts can be up to 50 MB. Export a PDF without images, or send Final Draft, Fountain or Word.';
/** How long an upload token (and the slot it reserves) lives. */
export const UPLOAD_WINDOW_MS = 30 * 60 * 1000;

export type Project = {
  projectId: string;
  title: string;
  format: ProjectFormat;
  status: ProjectStatus;
  steps: Step[];
  roomId: string | null;
  /** The room becomes visible to the writer only once released (staff, or the Reviewer Agent outside calibration). */
  releasedAt: string | null;
  /** Who reviewed / released it and on what evidence (see ReleaseRecord). Never shown to the writer. */
  release?: ReleaseRecord | null;
  /** living rooms (operator 2026-12-13): the released room's live / staged / archived versions + history (staff only) */
  revisions?: Revisions | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  source: { name: string; bytes: number; sha256: string; pathname: string; contentType: string } ;
  jobId: string | null;
  /** only while status is 'uploading': when the reserved slot lapses */
  expiresAt?: string;
};

export type Account = {
  schema: 'writers.account/1';
  accountId: string;
  emails: string[];
  plan: Plan;
  quota: number;
  projects: Project[];
  createdAt: string;
  updatedAt: string;
  upgradeRequestedAt?: string | null;
};

/** Job status (writers/queue/<jobId>.json). 'queued' at finalize; the cloud worker (/api/writers/worker) moves it to
 *  'running' (claimed under a lease), then 'review' (room built and linked, waiting for the team's release) or 'failed'. */
export type JobStatus = 'queued' | 'running' | 'review' | 'failed';
export const JOB_STATUSES: readonly JobStatus[] = ['queued', 'running', 'review', 'failed'];
/** What the writer's card says for each job status (ProjectShelf). Every JobStatus has a label. */
export const JOB_LABEL: Record<JobStatus, string> = {
  queued: 'In the reading queue', running: 'Being read now', review: 'Final listen by our team', failed: 'Held for a closer look by our team',
};
export type JobEvent = { at: string; event: string; attempt: number; detail?: string };

export type Job = {
  schema: 'writers.job/1';
  jobId: string;
  accountId: string;
  projectId: string;
  status: JobStatus;
  title: string;
  format: ProjectFormat;
  source: { pathname: string; name: string; bytes: number; sha256: string; contentType: string };
  createdAt: string;
  // ---- set by the cloud worker endpoint (absent on a freshly queued job)
  /** claims so far (a reclaim after an expired lease adds one) */
  attempt?: number;
  /** the live claim: a pod holds it until `until`; every worker call must carry its id */
  lease?: { id: string; by: string; until: string } | null;
  /** minted by the server at the first claim and kept across attempts: uploads are confined to writers/rooms/<roomId>/ */
  roomId?: string | null;
  /** last shelf step the worker reported */
  step?: StepId | null;
  /** reviewer verdict and REVIEW.json path recorded at room-ready (the room is NOT released) */
  verdict?: string | null;
  reviewRef?: string | null;
  error?: string | null;
  /** living rooms: this run revises a RELEASED room (set at claim). Uploads go to media/<version>/ and manifest.next.json,
   *  never the live manifest; null / absent = an unreleased room (today's behaviour). */
  revision?: JobRevision | null;
  /** the job's working files (script + audio for targeted re-renders) held in private Blob under
   *  writers/retained/<jobId>/ until release (operator 2026-12-13, region-portable jobs): names + sizes only */
  retained?: { at: string; parts: { name: string; bytes: number }[]; bytes: number } | null;
  /** the retained work was deleted after the room was released */
  purge?: { at: string; files: number; bytes: number; where: string } | null;
  /** v2.1 review player: staff queued a fix from the console marks (plan in private Blob writers/fixes/<jobId>/<fixId>.json).
   *  queued -> picked (a worker fetched it with action fix-plan) -> done (room-ready). Nothing spends until a pod runs it. */
  fixRequest?: FixRequest | null;
  /** the Director (LLM) call made by the worker endpoint: counts and cost only, never text */
  direct?: { at: string; model: string; input_tokens: number; output_tokens: number; usd_est: number; fallback: boolean; refused: boolean } | null;
  updatedAt?: string;
  history?: JobEvent[];
};

export const accountKey = (accountId: string) => `writers/accounts/${accountId}.json`;
export const emailKey = (hash: string) => `writers/emails/${hash}.json`;
export const jobKey = (jobId: string) => `writers/queue/${jobId}.json`;
export const uploadKey = (accountId: string, projectId: string, ext: SourceExt) => `writers/uploads/${accountId}/${projectId}/source.${ext}`;
const UPLOAD_PATH = /^writers\/uploads\/([a-z0-9]{20})\/([a-z0-9]{16})\/source\.(pdf|fdx|fountain|docx)$/;

/** The upload pathname the server allows for this account: exactly writers/uploads/<accountId>/<projectId>/source.<ext>. */
export function parseUploadPath(pathname: string, accountId: string): { projectId: string; ext: SourceExt } | null {
  const m = UPLOAD_PATH.exec(pathname);
  return m && m[1] === accountId ? { projectId: m[2], ext: m[3] as SourceExt } : null;
}

export const normEmail = (e: string) => e.trim().toLowerCase();
export const validEmail = (e: string) => EMAIL_RE.test(e) && e.length <= 200;

/** The email pointer's key part: SHA-256 of the normalised address (raw emails never appear in Blob pathnames). */
export async function emailHash(email: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`genovus-writers|${normEmail(email)}`)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** n lowercase letters/digits, unbiased (rejection sampling under 252 = 7 * 36). */
export function randomId(n: number, rand: (k: number) => Uint8Array = (k) => crypto.getRandomValues(new Uint8Array(k))): string {
  const A = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  while (out.length < n) for (const b of rand(32)) if (b < 252 && out.length < n) out += A[b % 36];
  return out;
}

export function newAccount(accountId: string, email: string, nowIso: string): Account {
  return { schema: 'writers.account/1', accountId, emails: [normEmail(email)], plan: 'tier1', quota: PLAN_QUOTA.tier1, projects: [], createdAt: nowIso, updatedAt: nowIso, upgradeRequestedAt: null };
}

/** Reads an account document defensively; null when it is not writers.account/1. */
export function parseAccount(raw: unknown): Account | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const a = raw as Account;
  if (a.schema !== 'writers.account/1' || typeof a.accountId !== 'string' || !ACCOUNT_ID.test(a.accountId) || !Array.isArray(a.emails) || !Array.isArray(a.projects)) return null;
  return { ...a, plan: a.plan === 'tier1' ? a.plan : 'tier1', quota: Number.isInteger(a.quota) && a.quota >= 0 ? a.quota : PLAN_QUOTA.tier1 };
}

/** Steps for a status: everything before it done, it current (room_ready counts as done), the rest to do. */
export function stepsFor(status: ProjectStatus, prev: Step[] = [], at: string | null = null): Step[] {
  const cur = status === 'uploading' ? -1 : STEP_IDS.indexOf(status);
  return STEP_IDS.map((id, k) => {
    const old = prev.find((s) => s.id === id);
    const state: Step['state'] = k < cur || (k === cur && id === 'room_ready') ? 'done' : k === cur ? 'current' : 'todo';
    return { id, label: STEP_LABEL[id], state, at: state === 'todo' ? null : old?.at ?? at };
  });
}

/** A reservation still holds its slot until it expires; every other project always counts. */
export const liveProject = (p: Project, nowMs: number) => p.status !== 'uploading' || (!!p.expiresAt && Date.parse(p.expiresAt) > nowMs);
export const usedSlots = (a: Account, nowMs: number) => a.projects.filter((p) => liveProject(p, nowMs)).length;
export const atQuota = (a: Account, nowMs: number) => usedSlots(a, nowMs) >= a.quota;

export const cleanTitle = (s: string) => s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();

export type UploadIntent = { title: string; format: ProjectFormat };
/** The clientPayload the browser sends with the token request: {title, format, accept_terms: 'yes'}. */
export function parseIntent(raw: string | null | undefined): { ok: true; v: UploadIntent } | { ok: false; error: string } {
  let j: unknown;
  try { j = JSON.parse(raw ?? ''); } catch { return { ok: false, error: 'Something was missing from the upload. Please try again.' }; }
  if (!j || typeof j !== 'object') return { ok: false, error: 'Something was missing from the upload. Please try again.' };
  const b = j as Record<string, unknown>;
  if (b.accept_terms !== 'yes') return { ok: false, error: 'Please accept the terms first.' };
  const title = typeof b.title === 'string' ? cleanTitle(b.title) : '';
  if (!title || title.length > 200) return { ok: false, error: 'Give the script a title (up to 200 characters).' };
  if (typeof b.format !== 'string' || !(PROJECT_FORMATS as readonly string[]).includes(b.format)) return { ok: false, error: 'Choose a format: feature film, TV pilot or stage play.' };
  return { ok: true, v: { title, format: b.format as ProjectFormat } };
}

/** Reserve a slot for a new upload. Expired reservations are dropped first; the quota counts every live project. */
export function reserveProject(a: Account, x: { projectId: string; ext: SourceExt; name: string; intent: UploadIntent; nowMs: number; pathname: string }):
  { ok: true; account: Account; project: Project } | { ok: false; reason: 'quota' | 'exists' } {
  const projects = a.projects.filter((p) => liveProject(p, x.nowMs));
  if (projects.some((p) => p.projectId === x.projectId)) return { ok: false, reason: 'exists' };
  if (projects.length >= a.quota) return { ok: false, reason: 'quota' };
  const at = new Date(x.nowMs).toISOString();
  const project: Project = {
    projectId: x.projectId, title: x.intent.title, format: x.intent.format, status: 'uploading', steps: stepsFor('uploading'),
    roomId: null, releasedAt: null, version: 1, createdAt: at, updatedAt: at,
    source: { name: x.name, bytes: 0, sha256: '', pathname: x.pathname, contentType: SOURCE_CT[x.ext] },
    jobId: null, expiresAt: new Date(x.nowMs + UPLOAD_WINDOW_MS).toISOString(),
  };
  return { ok: true, project, account: { ...a, projects: [...projects, project], updatedAt: at } };
}

/** Mark a reserved upload as received (verified size + sha256 + queued job). */
export function receiveProject(a: Account, projectId: string, s: { bytes: number; sha256: string; jobId: string; nowMs: number }): Account {
  const at = new Date(s.nowMs).toISOString();
  return {
    ...a, updatedAt: at,
    projects: a.projects.map((p) => {
      if (p.projectId !== projectId) return p;
      const { expiresAt: _e, ...rest } = p;
      return { ...rest, status: 'received' as const, steps: stepsFor('received', [], at), source: { ...p.source, bytes: s.bytes, sha256: s.sha256 }, jobId: s.jobId, updatedAt: at };
    }),
  };
}

export const dropProject = (a: Account, projectId: string, nowMs: number): Account =>
  ({ ...a, projects: a.projects.filter((p) => p.projectId !== projectId), updatedAt: new Date(nowMs).toISOString() });

// ---------------------------------------------------------------- release gate (staff or Reviewer Agent)
// releasedBy: 'staff:<email>' | 'agent:reviewer@<version>'. reviewRef: Blob path of the agent's REVIEW.json (staff may
// release without one). state: 'released' (room visible to the writer), 'recommended' (an agent release recorded
// while calibration mode is on: visible to staff only, waiting for Approve / Hold), 'held' (staff said not yet).
export type ReleaseRecord = {
  releasedBy: string;
  reviewRef: string | null;
  verdict: 'release';
  at: string;
  state: 'released' | 'recommended' | 'held';
  roomId: string;
  decidedBy?: string;
  decidedAt?: string;
  /** guarded staff release (Writers Console v2): the reviewer verdict the room went out on, and one recorded waiver per
   *  flag that was still open at release (who, when, why). Absent on older releases and on agent releases. */
  reviewVerdict?: string | null;
  waivers?: ReleaseWaiver[];
};
export type ReleaseWaiver = { flag: string; note: string; by: string; at: string };

// ---------------------------------------------------------------- guarded release (Writers Console v2, 2026-12-14)
// A staff release opens the room to the writer, so it is gated on evidence, not on a button:
//   1. the Reviewer verdict must not be 'hold' (hold = do not release; fix and re-review first);
//   2. the room must be the FULL room: a scene-drop preview (manifest.preview with scenes still waiting) never releases;
//   3. every flag still open (no verdict on record, a non-release verdict, each reviewer reason) needs a recorded waiver
//      with a reason. The waivers are kept on the ReleaseRecord.
export type ReleaseFacts = {
  /** the job's reviewer verdict ('release' | 'fix_needed' | 'hold' | ...), null when none is on record */
  verdict: string | null;
  /** the reviewer's reasons (REVIEW.json `reasons`), one open flag each when the verdict is not 'release' */
  reasons: string[];
  /** set on a scene-drop (partial) room manifest */
  preview: { scenes_ready: number; scenes_total: number } | null;
  /** v2.1 review player: each line in the "Needs your ear" queue that carries an open flag. resolved = marked Keep, or
   *  marked Redo / Change cue AND re-checked ok by that fix. An unresolved line is an open flag (waive it, or settle it). */
  lines?: { line: number; why: string; resolved: boolean }[];
};
export const WAIVER_NOTE_MIN = 3;
export const WAIVER_NOTE_MAX = 300;
export const NO_VERDICT_FLAG = 'no reviewer verdict on record';

/** The flags a release must waive, in a stable order (verdict first, then each reviewer reason). */
export function openFlags(f: ReleaseFacts): string[] {
  if (f.verdict === null) return [NO_VERDICT_FLAG, ...lineFlags(f)];
  if (f.verdict === 'release') return lineFlags(f);
  const reasons = [...new Set(f.reasons.map((r) => String(r).trim().slice(0, 200)).filter(Boolean))];
  return [`reviewer verdict: ${f.verdict}`, ...reasons, ...lineFlags(f)];
}
const lineFlags = (f: ReleaseFacts) => (f.lines ?? []).filter((l) => !l.resolved).map((l) => `line ${l.line}: ${l.why}`);

/** Pure check of a staff release. `waivers` come from the request ({flag, note}); only waivers that name an open flag
 *  are kept. ok=false carries the reason and the flags still open (409 at the endpoint). */
export function releaseGuard(f: ReleaseFacts, waivers: unknown, by: string, nowMs: number):
  { ok: true; open: string[]; waivers: ReleaseWaiver[] } | { ok: false; error: string; open: string[] } {
  if (f.verdict === 'hold') return { ok: false, error: 'The reviewer verdict is hold. Fix the flagged lines and re-review before release.', open: openFlags(f) };
  if (f.preview && !(f.preview.scenes_ready >= f.preview.scenes_total && f.preview.scenes_total > 0)) {
    return { ok: false, error: `This is a partial scene preview (${f.preview.scenes_ready} of ${f.preview.scenes_total} scenes). Only the full room can be released.`, open: openFlags(f) };
  }
  const open = openFlags(f);
  const at = new Date(nowMs).toISOString();
  const given = new Map<string, string>();
  for (const w of Array.isArray(waivers) ? waivers.slice(0, 1000) : []) {
    if (!w || typeof w !== 'object') continue;
    const flag = typeof (w as { flag?: unknown }).flag === 'string' ? (w as { flag: string }).flag.trim() : '';
    const note = typeof (w as { note?: unknown }).note === 'string' ? (w as { note: string }).note.replace(/\s+/g, ' ').trim().slice(0, WAIVER_NOTE_MAX) : '';
    if (flag && note.length >= WAIVER_NOTE_MIN) given.set(flag, note);
  }
  const missing = open.filter((x) => !given.has(x));
  if (missing.length) return { ok: false, error: `${missing.length} open flag${missing.length === 1 ? '' : 's'} need${missing.length === 1 ? 's' : ''} a recorded waiver before release.`, open: missing };
  return { ok: true, open, waivers: open.map((flag) => ({ flag, note: given.get(flag)!, by, at })) };
}
export const REVIEWER_ID = /^reviewer@[A-Za-z0-9._-]{1,32}$/;
export const REVIEW_REF = /^writers\/(?:reviews|rooms|queue)\/(?:[A-Za-z0-9_-]+\/){0,4}REVIEW\.json$/;
export const isAgent = (by: string | undefined) => !!by && by.startsWith('agent:');

/** Calibration mode (default ON): any value but off / 0 / false keeps agent releases as staff-approved recommendations. */
export const calibrationOn = (env: string | undefined) => !/^(off|0|false|no)$/i.test((env ?? '').trim());

/** Constant-time check of the Reviewer Agent's bearer token. No token configured = always refused. */
export function reviewerAuthorized(header: string | null, token: string | undefined): boolean {
  if (!token || token.length < 24) return false;
  const m = /^Bearer\s+(.+)$/.exec(header ?? '');
  const got = m ? m[1].trim() : '';
  let diff = got.length ^ token.length;
  for (let i = 0; i < token.length; i++) diff |= (got.charCodeAt(i) || 0) ^ token.charCodeAt(i);
  return diff === 0;
}

const openRoom = (x: Project, roomId: string, at: string, release: ReleaseRecord): Project =>
  ({ ...x, roomId, releasedAt: at, release, status: 'room_ready', steps: stepsFor('room_ready', x.steps, at), updatedAt: at });

/** Release (or, with `recommend`, only record the agent's recommendation) of a built room for a project. */
export function releaseProject(a: Account, projectId: string, roomId: string, nowMs: number,
  by: { releasedBy: string; reviewRef: string | null; reviewVerdict?: string | null; waivers?: ReleaseWaiver[] }, recommend = false): Account | null {
  const p = a.projects.find((x) => x.projectId === projectId);
  if (!p || p.status === 'uploading') return null;
  const at = new Date(nowMs).toISOString();
  const release: ReleaseRecord = {
    releasedBy: by.releasedBy, reviewRef: by.reviewRef, verdict: 'release', at, state: recommend ? 'recommended' : 'released', roomId,
    ...(by.reviewVerdict !== undefined ? { reviewVerdict: by.reviewVerdict } : {}), ...(by.waivers ? { waivers: by.waivers } : {}),
  };
  return {
    ...a, updatedAt: at,
    projects: a.projects.map((x) => (x.projectId !== projectId ? x
      : recommend ? { ...x, release, updatedAt: at } // room stays hidden: releasedAt untouched
      : openRoom(x, roomId, at, release))),
  };
}

/** Staff decision on an agent recommendation: approve opens the room; hold keeps it hidden. */
export function decideRecommendation(a: Account, projectId: string, decision: 'approve' | 'hold', staffBy: string, nowMs: number): Account | null {
  const p = a.projects.find((x) => x.projectId === projectId);
  if (!p || !p.release || p.release.state !== 'recommended') return null;
  const at = new Date(nowMs).toISOString();
  const release: ReleaseRecord = { ...p.release, state: decision === 'approve' ? 'released' : 'held', decidedBy: staffBy, decidedAt: at };
  return {
    ...a, updatedAt: at,
    projects: a.projects.map((x) => (x.projectId !== projectId ? x : decision === 'approve' ? openRoom(x, release.roomId, at, release) : { ...x, release, updatedAt: at })),
  };
}

/** Staff: re-point the account from a stand-in address to the writer's real one. Every project is kept. */
export function moveEmail(a: Account, from: string, to: string, nowMs: number): { ok: true; account: Account } | { ok: false; error: string } {
  const f = normEmail(from), t = normEmail(to);
  if (!validEmail(t)) return { ok: false, error: 'Enter a valid new email.' };
  if (!a.emails.includes(f)) return { ok: false, error: 'That address is not on this account.' };
  if (f === t) return { ok: false, error: 'The new email is the same as the old one.' };
  const emails = [...a.emails.filter((e) => e !== f && e !== t), t];
  return { ok: true, account: { ...a, emails, updatedAt: new Date(nowMs).toISOString() } };
}

/** May this viewer open the room? Staff: any room. Writers: an access.json grant (unchanged), or a RELEASED project
 *  in their own account that points at the room. */
export function roomOpenRule(x: { staff: boolean; roomId: string; accessGrant: boolean; account: Account | null }): boolean {
  if (x.staff || x.accessGrant) return true;
  return !!x.account && x.account.projects.some((p) => p.roomId === x.roomId && !!p.releasedAt);
}

/** Where a signed-in person lands: their own surface (homeFor), or ONLY the Writer's Room when they have no other home
 *  and are a writer (access.json invitee or a self-serve account). A writer gains no other surface. */
export function landingRule(home: string, writer: boolean): string {
  return home.startsWith('/signin') && writer ? '/writers' : home;
}

// ---------------------------------------------------------------- throttles (sign-up and verify)

/** Send-a-code throttle (sign-up): 25 s between emails, 8 per address and 40 per network per hour. */
export function sendThrottle(x: { lastMs: number; perEmail: number; perIp: number; nowMs: number }): 'ok' | 'wait' | 'slow' {
  if (x.nowMs - x.lastMs < 25_000) return 'wait';
  if (x.perEmail >= 8 || x.perIp >= 40) return 'slow';
  return 'ok';
}
/** Code-check throttle: 10 tries per address and 50 per network per 15 minutes. */
export const VERIFY_WINDOW_MS = 15 * 60 * 1000;
export function verifyThrottle(x: { perEmail: number; perIp: number }): 'ok' | 'slow' {
  return x.perEmail >= 10 || x.perIp >= 50 ? 'slow' : 'ok';
}

// ---------------------------------------------------------------- file check (first bytes of the stored upload)

/** Type check from the extension AND the first bytes: PDF magic, Final Draft XML, Word (.docx zip), Fountain UTF-8 text. */
export function checkSourceHead(ext: SourceExt, head: Uint8Array, bytes: number): { ok: true } | { ok: false; status: number; error: string } {
  if (!bytes || !head.byteLength) return { ok: false, status: 400, error: 'The file is empty.' };
  if (bytes > DIRECT_UPLOAD_MAX_BYTES) return { ok: false, status: 413, error: DIRECT_UPLOAD_TOO_LARGE };
  const text = new TextDecoder('utf-8', { fatal: false }).decode(head.subarray(0, 512)).replace(/^﻿/, '').trimStart();
  if (ext === 'pdf') return text.startsWith('%PDF-') ? { ok: true } : { ok: false, status: 415, error: 'That file is not a PDF.' };
  if (ext === 'fdx') return /^<\?xml|^<FinalDraft/i.test(text) ? { ok: true } : { ok: false, status: 415, error: 'That file is not a Final Draft (.fdx) script.' };
  if (ext === 'docx') return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04 ? { ok: true } : { ok: false, status: 415, error: 'That file is not a Word (.docx) document.' };
  // fountain: no NUL bytes, and valid UTF-8 (the last 3 bytes of the sample may cut a character, so they are left out)
  const sample = head.byteLength > 3 && bytes > head.byteLength ? head.subarray(0, head.byteLength - 3) : head;
  if (sample.includes(0)) return { ok: false, status: 415, error: 'That file is not a Fountain text script.' };
  try { new TextDecoder('utf-8', { fatal: true }).decode(sample); } catch { return { ok: false, status: 415, error: 'That file is not a Fountain text script.' }; }
  return { ok: true };
}

/** What a writer's browser may see of their account (no storage paths, no job internals). */
export function writerView(a: Account, nowMs: number) {
  return {
    plan: a.plan, planLabel: PLAN_LABEL[a.plan], quota: a.quota, used: usedSlots(a, nowMs), upgradeRequested: !!a.upgradeRequestedAt,
    projects: a.projects.filter((p) => p.status !== 'uploading').map((p) => ({
      projectId: p.projectId, title: p.title, format: p.format, status: p.status, steps: p.steps, version: p.version,
      createdAt: p.createdAt, updatedAt: p.updatedAt, roomId: p.releasedAt ? p.roomId : null, released: !!p.releasedAt,
      source: { name: p.source.name, bytes: p.source.bytes, sha256: p.source.sha256 },
    })),
  };
}
export type WriterView = ReturnType<typeof writerView>;
export type WriterProjectView = WriterView['projects'][number];

export type FixRequest = {
  fixId: string; at: string; by: string; status: 'queued' | 'picked' | 'done';
  rows: number; estimate: { generations_worst: number; credits_worst: number; usd_worst: number };
  pickedAt?: string; doneAt?: string;
};
export const FIX_ID = /^fx[a-z0-9]{10}$/;
export const fixPlanKey = (jobId: string, fixId: string) => `writers/fixes/${jobId}/${fixId}.json`;
