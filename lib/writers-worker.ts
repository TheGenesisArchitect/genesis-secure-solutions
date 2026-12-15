// Writer's Room cloud worker endpoint (server to server): the ONLY way a processing pod touches accounts, the queue and
// room storage. The pod holds WRITERS_WORKER_TOKEN and nothing else of ours (never BLOB_READ_WRITE_TOKEN).
//   POST /api/writers/worker   Authorization: Bearer <WRITERS_WORKER_TOKEN>   (unset = every call refused, 503)
//   {action:'claim', worker, jobId?, leaseMinutes?, retry?}   lease a queued job (or reclaim one whose lease expired)
//   {action:'status', jobId, leaseId, step}                  shelf step reading | casting | table_read; renews the lease
//   {action:'source-url', jobId, leaseId}                    short-lived signed GET of the writer's file
//   {action:'upload-tokens', jobId, leaseId, files:[{path, bytes, contentType}]}
//                                                            one client upload token per object, confined to
//                                                            writers/rooms/<the job's roomId>/
//   {action:'room-ready', jobId, leaseId, roomId, verdict, reviewRef}   link the room to the project, NOT released
//   {action:'fail', jobId, leaseId, reason}                  record the failure; the card reads "Held for a closer look"
//   {action:'direct', jobId, leaseId, body, roles, kind, title}   the ONE Claude call (the key stays on Vercel): the pod
//                                                            sends the sanitized script body; the server returns
//                                                            validated direction JSON + usage. Stored per job, so a
//                                                            repeat never calls Claude again. Script text is never
//                                                            logged or stored.
//   {action:'retain-tokens', jobId, leaseId, files:[{name, bytes}]}   one upload token per part of the job's working-file
//                                                            tarball, confined to writers/retained/<jobId>/ (region-
//                                                            portable jobs, operator 2026-12-13: held until release)
//   {action:'retained', jobId, leaseId, files:[{name, bytes}]}   record the uploaded parts on the job (checked against
//                                                            what storage actually holds)
//   {action:'retained-url', jobId, leaseId}                  signed GETs of the retained parts (a resume / re-render)
//   {action:'retention', jobId?}                             no lease: is this job's room released yet? Without jobId:
//                                                            the released jobs whose retained work is still held
//   {action:'purged', jobId}                                 no lease: delete the job's retained work (refused unless
//                                                            the room is released) and record the deletion on the job
// Living rooms (operator 2026-12-13, "a release shouldn't lock the project"): claim {fix:true} may reopen a RELEASED
// room's job as a REVISION (job.revision = {version, base}; the claim view says released + the live media map). Its
// uploads may only go to media/<version>/..., REVIEW.<version>.json and manifest.next.json (never manifest.json or a live
// media key), and its room-ready stages the revision on the project for staff to Publish / Discard. The writer keeps
// hearing the live version the whole time. Released rooms keep their retained work (a revision needs it) unless
// purgeAfterRelease is on (WRITERS_PURGE_AFTER_RELEASE=on); an explicit 'purged' still deletes it.
// Every write is a read-modify-write with ETag ifMatch (mutateDoc), every call is idempotent by jobId + leaseId, and a
// stale lease (a pod whose job was reclaimed) gets 409 so it can never overwrite the new attempt.
// No server-only imports: scripts/test-writers.mts runs the real rules on synthetic data.
import { createHash } from 'node:crypto';
import { fixPlanKey } from './writers-accounts.ts';
import { readEar } from './writers-ear.ts';
import { COSTS_MAX_BYTES, costsKey, validateCosts } from './writers-costs.ts';
import { JOB_ID, STEP_IDS, randomId, reviewerAuthorized, stepsFor, type Account, type Job, type JobEvent, type StepId } from './writers-accounts.ts';
import { mutate, mutateDoc, readJsonBody, type AccountDeps, type Stored } from './writers-account-handlers.ts';
import { ROOM_ID, SOURCE_TYPES } from './writers-core.ts';
import { NEXT_DOC, LIVE_DOC, cleanSummary, liveMedia, nextRevisionVersion, parseManifestText, reviewDoc, revisionsOf, stageRevision, validVersion, type JobRevision } from './writers-revisions.ts';
import { DIRECT_MODEL, parseDirectInput, validateDirection, type DirectInput, type DirectUsage, type StoredDirection } from './writers-direction.ts';

export type UploadTokenOpts = { contentType: string; maximumSizeInBytes: number; validUntil: number };
export type WorkerDeps = AccountDeps & {
  /** WRITERS_WORKER_TOKEN (>= 24 chars). Unset by default: the endpoint refuses everything. */
  workerToken: () => string | undefined;
  readJob: (jobId: string) => Promise<Stored<Job> | null>;
  /** conditional overwrite (ifMatch etag) */
  writeJob: (job: Job, etag: string) => Promise<'ok' | 'conflict'>;
  /** every job id under writers/queue/ */
  listJobIds: () => Promise<string[]>;
  /** signed GET URL for one private pathname, valid until validUntil (ms) */
  signGet: (pathname: string, validUntil: number) => Promise<string>;
  /** a client upload token for exactly this pathname (overwrite allowed: a rerun replaces its own room) */
  uploadToken: (pathname: string, o: UploadTokenOpts) => Promise<string>;
  /** the Claude call (server-side key). raw = parsed structured output, or null when the whole fallback chain declined */
  direct: (x: DirectInput) => Promise<{ raw: unknown | null; usage: DirectUsage }>;
  /** every object under writers/retained/<jobId>/ */
  listRetained: (jobId: string) => Promise<{ pathname: string; bytes: number }[]>;
  /** delete these pathnames (all under writers/retained/<jobId>/) */
  deleteRetained: (pathnames: string[]) => Promise<void>;
  /** the stored direction for a job (writers/queue/<jobId>.direction.json), or null */
  readDirection: (jobId: string) => Promise<StoredDirection | null>;
  /** create-only write; 'conflict' if one is already stored */
  writeDirection: (rec: StoredDirection) => Promise<'ok' | 'conflict'>;
  /** WRITERS_PURGE_AFTER_RELEASE=on: released rooms' retained work is listed as due for deletion (the pre-living-rooms
   *  policy). Default off: it is kept so a released room can still take revisions without a rebuild. */
  purgeAfterRelease?: () => boolean;
  /** v2.1: read one private JSON doc (queued fix plans) / store one (writers/costs|ear/<jobId>.json). Optional: absent = off. */
  readDoc?: (key: string) => Promise<unknown | null>;
  putDoc?: (key: string, doc: unknown) => Promise<void>;
};

const H = { 'cache-control': 'private, no-store' };
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: H });
const ERR = (status: number, error: string, extra: Record<string, unknown> = {}) => J({ error, ...extra }, status);

export const LEASE_DEFAULT_MIN = 30;
export const LEASE_MAX_MIN = 180;
export const MAX_ATTEMPTS = 3;
export const SOURCE_URL_MS = 10 * 60 * 1000;
export const UPLOAD_TOKEN_MS = 60 * 60 * 1000;
export const UPLOAD_MAX_BYTES = 600 * 1024 * 1024;
export const UPLOAD_MAX_FILES = 600;
export const RETAIN_MAX_PARTS = 40;
export const RETAIN_TYPE = 'application/gzip';
/** a retained part name: work.tar.gz or work.tar.gz.000 .. .039 */
export const RETAIN_NAME = /^work\.tar\.gz(\.\d{3})?$/;
export const retainedPrefix = (jobId: string) => `writers/retained/${jobId}/`;
/** validate a [{name, bytes}] list of retained parts; a string is the refusal */
export function retainParts(files: unknown): { name: string; bytes: number }[] | string {
  if (!Array.isArray(files) || !files.length || files.length > RETAIN_MAX_PARTS) return `files: 1-${RETAIN_MAX_PARTS} parts`;
  const out: { name: string; bytes: number }[] = [], seen = new Set<string>();
  for (const f of files as unknown[]) {
    const o = (f ?? {}) as { name?: unknown; bytes?: unknown };
    const name = typeof o.name === 'string' && RETAIN_NAME.test(o.name) ? o.name : null;
    if (!name) return `bad part name: ${String(o.name).slice(0, 40)}`;
    if (seen.has(name)) return `duplicate part: ${name}`;
    seen.add(name);
    const bytes = typeof o.bytes === 'number' && Number.isInteger(o.bytes) ? o.bytes : -1;
    if (bytes <= 0 || bytes > UPLOAD_MAX_BYTES) return `bytes out of range for ${name}`;
    out.push({ name, bytes });
  }
  return out;
}
export const WORKER_ID = /^[A-Za-z0-9:._-]{3,64}$/;
const LEASE_ID = /^[a-z0-9]{24}$/;
/** the shelf steps a worker may report (Received is set at finalize; Room ready only at release) */
export const WORKER_STEPS: readonly StepId[] = ['reading', 'casting', 'table_read'];
/** the object types a room may hold */
export const ROOM_TYPES = new Set(['audio/mp4', 'audio/mpeg', 'image/jpeg', 'image/png', 'image/webp', 'application/json']);
/** media types plus, under media/[<version>/]source/ only, the writer's original script (exactly as submitted) */
export function roomTypeOk(path: string, ct: string): boolean {
  if (/^media\/(?:v\d{1,3}\.\d{1,3}\/)?source\//.test(path)) {
    const ext = (path.match(/\.[A-Za-z0-9]+$/)?.[0] ?? '').toLowerCase();
    return SOURCE_TYPES[ext] === ct;
  }
  return ROOM_TYPES.has(ct) && (path.startsWith('media/') || ct === 'application/json');
}
/** a room object path relative to writers/rooms/<roomId>/: the manifest, the reviewer's REVIEW.json, or media/<path> */
export function roomObjectPath(p: unknown): string | null {
  if (typeof p !== 'string' || p.length > 200) return null;
  if (p === 'manifest.json' || p === 'REVIEW.json') return p;
  if (!p.startsWith('media/')) return null;
  const segs = p.split('/');
  if (segs.length < 3 || segs.length > 5) return null;
  return segs.every((s) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(s) && !s.includes('..')) ? p : null;
}

/** A revision's object path (relative to writers/rooms/<roomId>/): only manifest.next.json, REVIEW.<version>.json or
 *  media/<version>/...; never manifest.json, REVIEW.json or a live media key. */
export function revisionObjectPath(p: unknown, version: string): string | null {
  if (!validVersion(version) || typeof p !== 'string') return null;
  if (p === NEXT_DOC || p === reviewDoc(version)) return p;
  return p.startsWith(`media/${version}/`) ? roomObjectPath(p) : null;
}

/** Forward-only shelf status: received -> reading -> casting -> table_read. Never regresses, never sets room_ready. */
export function advanceProject(a: Account, projectId: string, step: StepId, nowMs: number): Account | string {
  const p = a.projects.find((x) => x.projectId === projectId);
  if (!p) return 'missing';
  if (p.status === 'uploading') return 'not received';
  const cur = STEP_IDS.indexOf(p.status as StepId), next = STEP_IDS.indexOf(step);
  if (next <= cur) return a;                      // same or earlier step (a retry, a reclaim): nothing to change
  const at = new Date(nowMs).toISOString();
  return { ...a, updatedAt: at, projects: a.projects.map((x) => (x.projectId !== projectId ? x : { ...x, status: step, steps: stepsFor(step, x.steps, at), updatedAt: at })) };
}

/** Link the built room to the project WITHOUT releasing it: roomId set, releasedAt/release untouched, status stays at
 *  Table read (the release flips it to Room ready, see openRoom in writers-accounts.ts). */
export function linkRoom(a: Account, projectId: string, roomId: string, nowMs: number): Account | string {
  const adv = advanceProject(a, projectId, 'table_read', nowMs);
  if (typeof adv === 'string') return adv;
  const p = adv.projects.find((x) => x.projectId === projectId)!;
  if (p.roomId === roomId) return adv;
  const at = new Date(nowMs).toISOString();
  return { ...adv, updatedAt: at, projects: adv.projects.map((x) => (x.projectId !== projectId ? x : { ...x, roomId, updatedAt: at })) };
}

const event = (j: Job, nowMs: number, ev: string, detail?: string): JobEvent[] =>
  [...(j.history ?? []), { at: new Date(nowMs).toISOString(), event: ev, attempt: j.attempt ?? 0, ...(detail ? { detail } : {}) }].slice(-40);

export type ClaimResult = { ok: true; job: Job; fresh: boolean } | { ok: false; status: number; reason: string; job?: Job };

/** The lease rule, pure. A queued job (or a failed one with retry) gets attempt+1; a running job with an expired lease
 *  is reclaimed (attempt+1, up to MAX_ATTEMPTS); the same worker re-claiming its live lease gets the same lease back;
 *  a terminal job (review) is never re-claimed. */
export function claimJob(j: Job, x: { worker: string; nowMs: number; leaseMs: number; leaseId: string; roomId: string; retry: boolean; fix?: boolean; revision?: JobRevision | null }): ClaimResult {
  const live = !!j.lease && Date.parse(j.lease.until) > x.nowMs;
  // fix (operator 2026-12-13, "fix Bag Lady"): a built, UNRELEASED room may be reopened by name to re-voice the lines its
  // review flagged. The caller checks release first; the room id and the retained work are kept.
  if (j.status === 'review' && !x.fix) return { ok: false, status: 409, reason: 'done: the room is built and waiting for release', job: j };
  if (j.status === 'running' && live) {
    if (j.lease!.by === x.worker) return { ok: true, job: j, fresh: false };
    return { ok: false, status: 409, reason: 'leased by another worker', job: j };
  }
  if (j.status === 'failed' && !x.retry) return { ok: false, status: 409, reason: 'failed: claim with retry:true to run it again', job: j };
  const attempt = (j.attempt ?? 0) + 1;
  if (j.status === 'running' && attempt > MAX_ATTEMPTS && !x.retry) return { ok: false, status: 409, reason: `attempts exhausted (${MAX_ATTEMPTS}); claim with retry:true`, job: j };
  const at = new Date(x.nowMs).toISOString();
  // living rooms: a reopen from review takes the version the caller assigned; a reclaim / retry keeps the one it had
  const revision = x.revision === undefined ? j.revision ?? null
    : x.revision === null ? null
    : j.status === 'review' || !j.revision ? x.revision : j.revision;
  const next: Job = {
    ...j, status: 'running', attempt, roomId: j.roomId ?? x.roomId, error: null, revision,
    lease: { id: x.leaseId, by: x.worker, until: new Date(x.nowMs + x.leaseMs).toISOString() }, updatedAt: at,
  };
  next.history = event(next, x.nowMs, j.status === 'review' ? (revision ? `reopened for revision ${revision.version}` : 'reopened for fixes') : j.status === 'running' ? 'reclaimed' : 'claimed', x.worker);
  return { ok: true, job: next, fresh: true };
}

/** A call on an existing lease: it must be the live lease of a running job (or, for an idempotent repeat of a terminal
 *  call, the lease that finished it). */
export function leaseCheck(j: Job, leaseId: string, nowMs: number): 'ok' | 'stale' | 'expired' | 'not running' {
  if (!j.lease || j.lease.id !== leaseId) return 'stale';
  if (j.status !== 'running') return 'not running';
  return Date.parse(j.lease.until) > nowMs ? 'ok' : 'expired';
}

const cleanReason = (s: unknown) => (typeof s === 'string' ? s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) : '');

/** room-ready closes a picked-up console fix (its new takes are now in the room, waiting for a listen) */
const fixDone = (j: Job, nowMs: number) => (j.fixRequest && j.fixRequest.status === 'picked' ? { ...j.fixRequest, status: 'done' as const, doneAt: new Date(nowMs).toISOString() } : j.fixRequest ?? null);

async function jobMutate(d: WorkerDeps, jobId: string, fn: (j: Job) => Job | string) {
  return mutateDoc(() => d.readJob(jobId), (j, etag) => d.writeJob(j, etag), fn);
}

/** public view of a claimed job for the pod (no account id, no storage paths) */
// writerKey (operator 2026-12-13, voice reuse across a writer's scripts): an opaque, stable per-writer code. One-way
// from the account id, so the pod can match "this writer's Avery" without ever seeing who the writer is.
export const writerKey = (accountId: string) => createHash('sha256').update(`genovus-writer-key:v1:${accountId}`).digest('hex').slice(0, 12);
const claimView = (j: Job, live: { path: string; sha256: string }[] | null = null) => ({
  writerKey: writerKey(j.accountId),
  jobId: j.jobId, leaseId: j.lease?.id ?? null, leaseUntil: j.lease?.until ?? null, attempt: j.attempt ?? 0, roomId: j.roomId ?? null,
  title: j.title, format: j.format, createdAt: j.createdAt, status: j.status,
  source: { name: j.source.name, bytes: j.source.bytes, sha256: j.source.sha256, contentType: j.source.contentType },
  retained: j.retained && !j.purge ? { parts: j.retained.parts, bytes: j.retained.bytes } : null,
  // living rooms: a revision of a released room (null = an unreleased room, today's behaviour) + the live media map
  released: !!j.revision,
  revision: j.revision ?? null,
  live: j.revision ? live ?? [] : null,
});

export async function workerPOST(req: Request, d: WorkerDeps): Promise<Response> {
  const token = d.workerToken();
  if (!token) return ERR(503, 'worker endpoint is not configured');
  if (!reviewerAuthorized(req.headers.get('authorization'), token)) return ERR(401, 'not authorized');
  const r = await readJsonBody(req, 2 * 1024 * 1024);      // 'direct' carries the script body (~100-150 KB)
  if (!r.ok) return r.res;
  const b = r.body;
  const nowMs = (d.now ?? Date.now)();
  const rnd = (n: number) => randomId(n, d.randomBytes);

  // ---------------------------------------------------------------- claim
  if (b.action === 'claim') {
    const worker = typeof b.worker === 'string' ? b.worker : '';
    if (!WORKER_ID.test(worker)) return ERR(400, 'worker: 3-64 letters, digits, : . _ -');
    const mins = typeof b.leaseMinutes === 'number' && Number.isFinite(b.leaseMinutes) ? Math.min(LEASE_MAX_MIN, Math.max(5, Math.round(b.leaseMinutes))) : LEASE_DEFAULT_MIN;
    const retry = b.retry === true;
    const fix = b.fix === true;
    if (fix && b.jobId === undefined) return ERR(400, 'fix: name the job');
    let ids: string[];
    if (b.jobId !== undefined) {
      if (typeof b.jobId !== 'string' || !JOB_ID.test(b.jobId)) return ERR(400, 'bad job id');
      ids = [b.jobId];
    } else {
      const all = (await d.listJobIds()).filter((id) => JOB_ID.test(id));
      const docs = (await Promise.all(all.map((id) => d.readJob(id)))).filter((x): x is Stored<Job> => !!x).map((x) => x.value);
      ids = docs.filter((j) => j.status === 'queued' || (j.status === 'running' && (!j.lease || Date.parse(j.lease.until) <= nowMs) && (j.attempt ?? 0) < MAX_ATTEMPTS))
        .sort((a, c) => a.createdAt.localeCompare(c.createdAt)).map((j) => j.jobId);
      if (!ids.length) return J({ claimed: null });
    }
    const scan = b.jobId === undefined;
    for (const jobId of ids) {
      // the project must exist, point at this job, and not already have a room of its own (released or linked):
      // checked BEFORE the lease is taken, so a refused claim leaves the job untouched
      const pre = await d.readJob(jobId);
      if (!pre) { if (scan) continue; return ERR(404, 'job not found'); }
      const acct = await d.readAccount(pre.value.accountId);
      const proj = acct?.value.projects.find((p) => p.projectId === pre.value.projectId);
      // living rooms: a released room reopens only by name, as a fix, on its own room, with its working files still held
      const why = !proj || proj.jobId !== jobId ? 'the project no longer points at this job'
        : proj.releasedAt && !fix ? 'the project is already released (revise it with fix:true)'
        : proj.releasedAt && (!pre.value.roomId || proj.roomId !== pre.value.roomId) ? 'the project is released with a different room'
        : proj.releasedAt && (pre.value.purge || !pre.value.retained) ? "the room's working files were deleted after release: a revision needs a fresh build"
        : proj.roomId && proj.roomId !== pre.value.roomId ? 'the project is linked to a different room' : null;
      if (why) { if (scan) continue; return ERR(409, why); }
      const revision: JobRevision | null = proj!.releasedAt ? { version: nextRevisionVersion(proj!, pre.value.revision), base: revisionsOf(proj!).live } : null;
      let outcome: ClaimResult | null = null;
      const res = await jobMutate(d, jobId, (j) => {
        outcome = claimJob(j, { worker, nowMs, leaseMs: mins * 60_000, leaseId: rnd(24), roomId: rnd(20), retry, fix, revision });
        if (!outcome.ok) return outcome.reason;
        return outcome.fresh ? outcome.job : j;
      });
      const o = outcome as ClaimResult | null;
      if (!res.ok) {
        if (scan) continue;                                    // next queued job
        if (res.reason === 'missing') return ERR(404, 'job not found');
        if (o && !o.ok) return ERR(o.status, o.reason, o.job ? { job: { status: o.job.status, attempt: o.job.attempt ?? 0, roomId: o.job.roomId ?? null } } : {});
        return ERR(503, 'busy, try again');
      }
      const job = res.value;
      if (!job.roomId || !ROOM_ID.test(job.roomId)) return ERR(500, 'bad room id on job');
      if (!fix) await mutate(job.accountId, d, (a) => advanceProject(a, job.projectId, 'reading', nowMs));   // a fix keeps the shelf
      const live = job.revision ? liveMedia(parseManifestText(await d.readRoomDoc(job.roomId, LIVE_DOC), job.roomId)) : null;
      return J({ claimed: claimView(job, live) });
    }
    return J({ claimed: null });
  }

  // ---------------------------------------------------------------- retention (operator: keep until release; 2026-12-13:
  // the work is held in private Blob, not on a GPU volume, so the deletion is done here, server side)
  if (b.action === 'retention' || b.action === 'purged') {
    const releasedOf = async (j: Job) => {
      const acct = await d.readAccount(j.accountId);
      const proj = acct?.value.projects.find((p) => p.projectId === j.projectId);
      return !!proj && proj.jobId === j.jobId && !!proj.releasedAt && proj.roomId === j.roomId;
    };
    if (b.action === 'retention' && b.jobId === undefined) {
      const all = (await d.listJobIds()).filter((id) => JOB_ID.test(id));
      const docs = (await Promise.all(all.map((id) => d.readJob(id)))).filter((x): x is Stored<Job> => !!x).map((x) => x.value);
      const due: string[] = [];
      // living rooms: by default nothing is due (a released room keeps its work so it can take revisions)
      if (d.purgeAfterRelease?.()) for (const j of docs) if (j.retained && !j.purge && j.status !== 'running' && (await releasedOf(j))) due.push(j.jobId);
      return J({ due });
    }
    const id = typeof b.jobId === 'string' ? b.jobId : '';
    if (!JOB_ID.test(id)) return ERR(400, 'bad job id');
    const cur0 = await d.readJob(id);
    if (!cur0) return J({ jobId: id, known: false, released: false });      // unknown job: never purge on our say-so
    const released = await releasedOf(cur0.value);
    if (b.action === 'retention') return J({ jobId: id, known: true, released, roomId: cur0.value.roomId ?? null, retained: cur0.value.retained ?? null, purged: cur0.value.purge ?? null });
    if (!released) return ERR(409, 'the room is not released: the work is kept until it is');
    if (cur0.value.status === 'running') return ERR(409, 'a revision of this room is running: the work is in use');
    if (cur0.value.purge) return J({ ok: true, already: true, purge: cur0.value.purge });
    const held = (await d.listRetained(id)).filter((o) => o.pathname.startsWith(retainedPrefix(id)));
    if (held.length) await d.deleteRetained(held.map((o) => o.pathname));
    const files = held.length, bytes = held.reduce((n, o) => n + o.bytes, 0);
    const at = new Date(nowMs).toISOString();
    const res = await jobMutate(d, id, (j) => (j.purge ? j : {
      ...j, purge: { at, files, bytes, where: `private blob ${retainedPrefix(id)}` }, updatedAt: at,
      history: event(j, nowMs, 'purged', `retained work deleted after release (${files} files, ${bytes} bytes)`),
    }));
    if (!res.ok) return ERR(503, 'busy, try again');
    return J({ ok: true, already: false, purge: res.value.purge });
  }

  // ---------------------------------------------------------------- every other action is on a lease
  const jobId = typeof b.jobId === 'string' ? b.jobId : '';
  const leaseId = typeof b.leaseId === 'string' ? b.leaseId : '';
  if (!JOB_ID.test(jobId) || !LEASE_ID.test(leaseId)) return ERR(400, 'jobId and leaseId required');
  const cur = await d.readJob(jobId);
  if (!cur) return ERR(404, 'job not found');
  const j0 = cur.value;
  const lc = leaseCheck(j0, leaseId, nowMs);

  if (b.action === 'room-ready' || b.action === 'fail') {
    // idempotent repeat of the call that finished this lease
    if (lc === 'not running' && j0.lease?.id === leaseId) {
      if (b.action === 'room-ready' && j0.status === 'review' && b.roomId === j0.roomId) return J({ ok: true, already: true, status: j0.status, roomId: j0.roomId });
      if (b.action === 'fail' && j0.status === 'failed') return J({ ok: true, already: true, status: j0.status });
      return ERR(409, `job is ${j0.status}`);
    }
  }
  if (lc === 'stale') return ERR(409, 'stale lease: this job was reclaimed by another attempt');
  if (lc === 'not running') return ERR(409, `job is ${j0.status}`);
  if (lc === 'expired') return ERR(409, 'lease expired: claim again');
  const leaseMs = (typeof b.leaseMinutes === 'number' && Number.isFinite(b.leaseMinutes) ? Math.min(LEASE_MAX_MIN, Math.max(5, Math.round(b.leaseMinutes))) : LEASE_DEFAULT_MIN) * 60_000;
  const onLease = (fn: (j: Job) => Job | string) => jobMutate(d, jobId, (j) => {
    const c = leaseCheck(j, leaseId, nowMs);
    return c === 'ok' ? fn(j) : `lease ${c}`;
  });
  const leaseFail = (reason: string) => (reason.startsWith('lease ') ? ERR(409, reason) : reason === 'missing' ? ERR(404, 'job not found') : ERR(503, 'busy, try again'));

  // ---------------------------------------------------------------- v2.1: queued console fix, live costs, ear report
  if (b.action === 'fix-plan') {
    const fr = j0.fixRequest;
    if (!fr || fr.status === 'done') return ERR(404, 'no fix queued for this job');
    const plan = d.readDoc ? await d.readDoc(fixPlanKey(jobId, fr.fixId)) : null;
    if (!plan) return ERR(404, 'the queued fix plan is missing');
    if (fr.status === 'queued') {
      const at = new Date(nowMs).toISOString();
      const res = await onLease((j) => (j.fixRequest?.fixId !== fr.fixId ? 'changed' : {
        ...j, fixRequest: { ...j.fixRequest, status: 'picked', pickedAt: at }, updatedAt: at, history: event(j, nowMs, 'fix picked up', `${fr.rows} row(s) from the console marks`),
      }));
      if (!res.ok) return leaseFail(res.reason);
    }
    return J({ fixId: fr.fixId, plan });
  }
  if (b.action === 'costs' || b.action === 'ear') {
    if (!d.putDoc) return ERR(503, 'reports are not configured');
    if (JSON.stringify(b.doc ?? null).length > COSTS_MAX_BYTES) return ERR(413, 'report too large');
    let doc: unknown;
    let key = `writers/${b.action}/${jobId}.json`;
    if (b.action === 'costs') {
      const c = validateCosts(b.doc, jobId);
      if (typeof c === 'string') return ERR(400, c);
      // the server's own attempt is authoritative (the lease already proved this worker holds it): one doc per attempt,
      // so a re-run never overwrites earlier spend and a worker can never write another attempt's doc
      const attempt = j0.attempt ?? c.attempt;
      doc = { ...c, attempt, roomId: j0.roomId ?? null };
      key = costsKey(jobId, attempt);
    } else {
      const e = readEar(b.doc);
      if (!e || e.jobId !== jobId) return ERR(400, 'ear: writers.ear/1 for this job');
      doc = e;
    }
    await d.putDoc(key, doc);
    return J({ ok: true });
  }

  if (b.action === 'status') {
    const step = b.step as StepId;
    if (!WORKER_STEPS.includes(step)) return ERR(400, `step must be one of ${WORKER_STEPS.join(', ')}`);
    const note = cleanReason(b.note).slice(0, 120);
    const res = await onLease((j) => ({
      ...j, step, lease: { ...j.lease!, until: new Date(nowMs + leaseMs).toISOString() }, updatedAt: new Date(nowMs).toISOString(),
      history: j.step === step ? j.history : event(j, nowMs, `step:${step}`, note || undefined),
    }));
    if (!res.ok) return leaseFail(res.reason);
    const acc = await mutate(j0.accountId, d, (a) => advanceProject(a, j0.projectId, step, nowMs));
    if (!acc.ok) return ERR(503, 'job updated; the shelf could not be saved, send the same status again');
    const p = acc.account.projects.find((x) => x.projectId === j0.projectId)!;
    return J({ ok: true, step, shelf: p.status, leaseUntil: res.value.lease!.until });
  }

  if (b.action === 'source-url') {
    const until = nowMs + SOURCE_URL_MS;
    const url = await d.signGet(j0.source.pathname, until);
    return J({ url, expiresAt: new Date(until).toISOString(), sha256: j0.source.sha256, bytes: j0.source.bytes, contentType: j0.source.contentType, name: j0.source.name });
  }

  if (b.action === 'upload-tokens') {
    const roomId = j0.roomId ?? '';
    if (!ROOM_ID.test(roomId)) return ERR(409, 'job has no room id');
    const rev = j0.revision ?? null;
    if (!rev) {
      // released while this (unreleased-mode) run was working: never let it overwrite what the writer now hears
      const acct = await d.readAccount(j0.accountId);
      const proj = acct?.value.projects.find((p) => p.projectId === j0.projectId);
      if (proj?.releasedAt) return ERR(409, 'the room was released while this run was working: claim it again as a revision');
    }
    if (!Array.isArray(b.files) || !b.files.length || b.files.length > UPLOAD_MAX_FILES) return ERR(400, `files: 1-${UPLOAD_MAX_FILES} objects`);
    const until = nowMs + UPLOAD_TOKEN_MS;
    const out: { path: string; pathname: string; clientToken: string }[] = [];
    const seen = new Set<string>();
    for (const f of b.files as unknown[]) {
      const o = (f ?? {}) as { path?: unknown; bytes?: unknown; contentType?: unknown };
      const path = rev ? revisionObjectPath(o.path, rev.version) : roomObjectPath(o.path);
      if (!path) return ERR(400, rev ? `a revision may only upload media/${rev.version}/..., ${reviewDoc(rev.version)} and ${NEXT_DOC}: ${String(o.path).slice(0, 80)}` : `bad room path: ${String(o.path).slice(0, 80)}`);
      if (seen.has(path)) return ERR(400, `duplicate path: ${path}`);
      seen.add(path);
      const ct = typeof o.contentType === 'string' ? o.contentType : '';
      if (!roomTypeOk(path, ct)) return ERR(400, `type not allowed for ${path}`);
      const bytes = typeof o.bytes === 'number' && Number.isInteger(o.bytes) ? o.bytes : -1;
      if (bytes <= 0 || bytes > UPLOAD_MAX_BYTES) return ERR(400, `bytes out of range for ${path}`);
      const pathname = `writers/rooms/${roomId}/${path}`;
      out.push({ path, pathname, clientToken: await d.uploadToken(pathname, { contentType: ct, maximumSizeInBytes: bytes, validUntil: until }) });
    }
    // uploading is table-read work: keep the lease alive while a long upload runs
    await onLease((j) => ({ ...j, lease: { ...j.lease!, until: new Date(Math.max(Date.parse(j.lease!.until), nowMs + leaseMs)).toISOString() } }));
    return J({ roomId, expiresAt: new Date(until).toISOString(), tokens: out });
  }

  if (b.action === 'retain-tokens') {
    const parts = retainParts(b.files);
    if (typeof parts === 'string') return ERR(400, parts);
    const until = nowMs + UPLOAD_TOKEN_MS;
    const tokens: { name: string; pathname: string; clientToken: string }[] = [];
    for (const f of parts) {
      const pathname = retainedPrefix(jobId) + f.name;
      tokens.push({ name: f.name, pathname, clientToken: await d.uploadToken(pathname, { contentType: RETAIN_TYPE, maximumSizeInBytes: f.bytes, validUntil: until }) });
    }
    await onLease((j) => ({ ...j, lease: { ...j.lease!, until: new Date(Math.max(Date.parse(j.lease!.until), nowMs + leaseMs)).toISOString() } }));
    return J({ expiresAt: new Date(until).toISOString(), tokens });
  }

  if (b.action === 'retained') {
    const parts = retainParts(b.files);
    if (typeof parts === 'string') return ERR(400, parts);
    const held = new Map((await d.listRetained(jobId)).map((o) => [o.pathname, o.bytes]));
    const missing = parts.filter((f) => held.get(retainedPrefix(jobId) + f.name) !== f.bytes).map((f) => f.name);
    if (missing.length) return ERR(409, `not in storage (or a different size): ${missing.slice(0, 5).join(', ')}`);
    const at = new Date(nowMs).toISOString();
    const bytes = parts.reduce((n, f) => n + f.bytes, 0);
    const res = await onLease((j) => ({
      ...j, retained: { at, parts, bytes }, updatedAt: at,
      history: event(j, nowMs, 'retained', `${parts.length} part(s), ${bytes} bytes held until release`),
    }));
    if (!res.ok) return leaseFail(res.reason);
    return J({ ok: true, retained: res.value.retained });
  }

  if (b.action === 'retained-url') {
    const r0 = j0.retained;
    if (!r0 || j0.purge) return ERR(404, 'no retained work for this job');
    const until = nowMs + SOURCE_URL_MS;
    const parts = await Promise.all(r0.parts.map(async (f) => ({ ...f, url: await d.signGet(retainedPrefix(jobId) + f.name, until) })));
    return J({ expiresAt: new Date(until).toISOString(), parts });
  }

  if (b.action === 'direct') {
    // idempotent per job: a stored direction is returned as-is (a pod retry or resume never pays twice)
    const have = await d.readDirection(jobId);
    if (have) return J({ ok: true, already: true, direction: have.direction, usage: have.usage });
    const x = parseDirectInput(b);
    if (typeof x === 'string') return ERR(400, x);
    const clock = d.now ?? Date.now;
    const t0 = clock();
    let out: { raw: unknown | null; usage: DirectUsage };
    try {
      out = await d.direct(x);
    } catch (e) {
      // API detail only (never script text); kept short anyway
      const msg = e instanceof Error ? e.message : String(e);
      return ERR(503, `director unavailable: ${msg.slice(0, 80)}`);
    }
    const usage: DirectUsage = { ...out.usage, refused: out.raw === null, seconds: Math.round((clock() - t0) / 100) / 10 };
    const direction = validateDirection(out.raw ?? {}, x);
    const at = new Date(clock()).toISOString();
    const rec: StoredDirection = { schema: 'writers.direction_record/1', jobId, at, direction, usage };
    if ((await d.writeDirection(rec)) === 'conflict') {
      const again = await d.readDirection(jobId);          // a concurrent call stored first: return that one
      if (again) return J({ ok: true, already: true, direction: again.direction, usage: again.usage });
    }
    // tokens and cost on the job record (counts only); the lease is renewed: the call can take minutes
    const done = clock();
    await onLease((j) => ({
      ...j, direct: { at, model: usage.served_by ?? DIRECT_MODEL, input_tokens: usage.input_tokens, output_tokens: usage.output_tokens,
        usd_est: usage.usd_est, fallback: usage.fallback, refused: !!usage.refused },
      lease: { ...j.lease!, until: new Date(Math.max(Date.parse(j.lease!.until), done + leaseMs)).toISOString() },
      updatedAt: at, history: event(j, done, 'direct', `${usage.input_tokens} in / ${usage.output_tokens} out, $${usage.usd_est}`),
    }));
    return J({ ok: true, already: false, direction, usage });
  }

  if (b.action === 'room-ready') {
    const roomId = typeof b.roomId === 'string' ? b.roomId : '';
    if (!ROOM_ID.test(roomId) || roomId !== j0.roomId) return ERR(400, "roomId must be this job's room");
    const verdict = typeof b.verdict === 'string' && /^[a-z_]{2,24}$/.test(b.verdict) ? b.verdict : null;
    if (!verdict) return ERR(400, 'verdict required (the Reviewer Agent verdict, e.g. release or hold)');
    const reviewRef = typeof b.reviewRef === 'string' ? b.reviewRef : null;
    if (j0.revision) {
      // living rooms: stage the revision for staff (Publish / Discard); the live room, the release and the shelf stay
      const rv = j0.revision;
      const want = `writers/rooms/${roomId}/${reviewDoc(rv.version)}`;
      if (reviewRef !== null && reviewRef !== want) return ERR(400, `reviewRef must be ${want}`);
      const staged = parseManifestText(await d.readRoomDoc(roomId, NEXT_DOC), roomId);
      if (!staged) return ERR(409, `the staged manifest (${NEXT_DOC}) is not uploaded yet`);
      if (staged.revision?.version !== rv.version) return ERR(409, `the staged manifest is not ${rv.version}`);
      if (reviewRef && !(await d.reviewExists(reviewRef))) return ERR(409, `${reviewDoc(rv.version)} is not uploaded yet`);
      const summary = cleanSummary(staged.revision.summary) || `Revision ${rv.version}`;
      const acc = await mutate(j0.accountId, d, (a) => {
        const p = a.projects.find((x) => x.projectId === j0.projectId);
        if (!p || p.jobId !== jobId) return 'project';
        if (p.roomId !== roomId) return 'linked';
        return stageRevision(a, j0.projectId, { version: rv.version, base: rv.base, jobId, at: new Date(nowMs).toISOString(), summary }, nowMs);
      });
      if (!acc.ok) return acc.reason === 'project' ? ERR(409, 'the project no longer points at this job') : acc.reason === 'linked' ? ERR(409, 'the project is linked to a different room') : acc.reason === 'not released' ? ERR(409, 'the project is no longer released') : ERR(503, 'busy, try again');
      const res = await onLease((j) => ({
        ...j, status: 'review', verdict, reviewRef, updatedAt: new Date(nowMs).toISOString(), fixRequest: fixDone(j, nowMs),
        lease: { ...j.lease!, until: new Date(nowMs).toISOString() }, history: event(j, nowMs, 'room-ready', `${roomId} revision ${rv.version} staged, verdict ${verdict}`),
      }));
      if (!res.ok) return leaseFail(res.reason);
      return J({ ok: true, status: 'review', roomId, released: true, staged: rv.version });
    }
    if (reviewRef !== null && reviewRef !== `writers/rooms/${roomId}/REVIEW.json`) return ERR(400, `reviewRef must be writers/rooms/${roomId}/REVIEW.json`);
    if (!(await d.roomExists(roomId))) return ERR(409, 'the room manifest is not uploaded yet');
    if (reviewRef && !(await d.reviewExists(reviewRef))) return ERR(409, 'REVIEW.json is not uploaded yet');
    // shelf first (so a failure here leaves the job running and the call can simply be repeated)
    const acc = await mutate(j0.accountId, d, (a) => {
      const p = a.projects.find((x) => x.projectId === j0.projectId);
      if (!p || p.jobId !== jobId) return 'project';
      if (p.roomId && p.roomId !== roomId) return 'linked';
      return linkRoom(a, j0.projectId, roomId, nowMs);
    });
    if (!acc.ok) return acc.reason === 'project' ? ERR(409, 'the project no longer points at this job') : acc.reason === 'linked' ? ERR(409, 'the project is linked to a different room') : ERR(503, 'busy, try again');
    const res = await onLease((j) => ({
      ...j, status: 'review', step: 'table_read', verdict, reviewRef, updatedAt: new Date(nowMs).toISOString(), fixRequest: fixDone(j, nowMs),
      lease: { ...j.lease!, until: new Date(nowMs).toISOString() }, history: event(j, nowMs, 'room-ready', `${roomId} verdict ${verdict}`),
    }));
    if (!res.ok) return leaseFail(res.reason);
    const p = acc.account.projects.find((x) => x.projectId === j0.projectId)!;
    return J({ ok: true, status: 'review', roomId, released: !!p.releasedAt, shelf: p.status });
  }

  if (b.action === 'fail') {
    const reason = cleanReason(b.reason);
    if (!reason) return ERR(400, 'reason required');
    const res = await onLease((j) => ({
      ...j, status: 'failed', error: reason, updatedAt: new Date(nowMs).toISOString(),
      lease: { ...j.lease!, until: new Date(nowMs).toISOString() }, history: event(j, nowMs, 'failed', reason),
    }));
    if (!res.ok) return leaseFail(res.reason);
    return J({ ok: true, status: 'failed' });
  }

  return ERR(400, 'unknown action');
}

