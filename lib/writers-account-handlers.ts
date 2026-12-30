// Writer's Room self-serve accounts: request handlers with their I/O injected, so scripts/test-writers.mts runs the
// real quota, isolation, release-gate, move and upload-token rules on synthetic data. Routes only wire
// lib/writers-accounts-deps.ts. No server-only imports here.
//   POST /api/writers/upload-token   Vercel Blob client-upload token (signed in, own account, under quota)
//   GET  /api/writers/projects       the signed-in writer's own projects (never anyone else's)
//   POST /api/writers/projects       {action:'finalize'|'abandon', projectId} | {action:'request_upgrade'}
//   GET/POST /api/writers/accounts   staff only: list; {action:'move'|'release'|'approve'|'hold'|'publish_revision'|
//                                    'rollback_revision'|'discard_revision', ...}
//   POST /api/writers/review         Reviewer Agent (server-to-server, Bearer WRITERS_REVIEWER_TOKEN): verdict 'release'
import {
  ACCOUNT_ID, PROJECT_ID, DIRECT_UPLOAD_MAX_BYTES, DIRECT_UPLOAD_TOO_LARGE, SOURCE_CT, UPLOAD_WINDOW_MS,
  atQuota, checkSourceHead, dropProject, emailHash, jobKey, moveEmail, newAccount, normEmail, parseIntent, parseUploadPath,
  randomId, receiveProject, releaseProject, reserveProject, decideRecommendation, reviewerAuthorized, REVIEWER_ID, REVIEW_REF, validEmail, writerView, releaseGuard, type Account, type Job, type Project, type ReleaseFacts,
} from './writers-accounts.ts';
import { sameOrigin } from './writers-handlers.ts';
import { sidFromCookieHeader } from './writers-events-core.ts';
import { ROOM_ID as ROOM_ID_RE } from './writers-core.ts';
import {
  LIVE_DOC, NEXT_DOC, archiveDoc, discardRevision, parseManifestText, publishRevision, revisionsOf, rollbackRevision, rollbackTarget,
} from './writers-revisions.ts';
import type { Viewer } from './session.ts';

export type Stored<T> = { value: T; etag: string };
export type TokenOptions = {
  allowedContentTypes: string[]; maximumSizeInBytes: number; validUntil: number; addRandomSuffix: false; allowOverwrite: false; tokenPayload: string;
};
export type AccountDeps = {
  viewer: () => Promise<Viewer | null>;
  readEmail: (hash: string) => Promise<string | null>;
  /** create-only: false when the pointer already exists */
  claimEmail: (hash: string, accountId: string) => Promise<boolean>;
  dropEmail: (hash: string) => Promise<void>;
  readAccount: (accountId: string) => Promise<Stored<Account> | null>;
  /** etag null = create-only. 'conflict' when someone else wrote first (or it already exists). */
  writeAccount: (a: Account, etag: string | null) => Promise<'ok' | 'conflict'>;
  listAccounts: () => Promise<Account[]>;
  /** Vercel Blob handleUpload for a token request we have already authorised (body = the parsed request body). */
  issueToken: (req: Request, body: unknown, opts: TokenOptions) => Promise<unknown>;
  /** Stream the stored upload: real size, SHA-256 and the first 4 KB. null when it is not there. */
  inspectUpload: (pathname: string) => Promise<{ bytes: number; sha256: string; head: Uint8Array } | null>;
  deleteUpload: (pathname: string) => Promise<void>;
  putJob: (job: Job) => Promise<void>;
  roomExists: (roomId: string) => Promise<boolean>;
  /** living rooms: raw text of a room document (manifest.json | manifest.next.json | manifest.v<x.y>.json), or null */
  readRoomDoc: (roomId: string, name: string) => Promise<string | null>;
  /** overwrite a room document (staff publish / rollback only) */
  putRoomDoc: (roomId: string, name: string, text: string) => Promise<void>;
  /** delete a room document (only ever manifest.next.json; media are never deleted by this flow) */
  dropRoomDoc: (roomId: string, name: string) => Promise<void>;
  /** guarded release: the evidence a staff release is checked against (job verdict + reviewer reasons + partial-room
   *  marker). Production reads the job, its REVIEW.json and the room manifest; see releaseGuard in writers-accounts. */
  releaseFacts: (p: Project, roomId: string) => Promise<ReleaseFacts>;
  /** Reviewer Agent: its REVIEW.json must exist in Blob */
  reviewExists: (ref: string) => Promise<boolean>;
  /** WRITERS_REVIEWER_TOKEN (unset by default: the review endpoint then refuses everything) */
  reviewerToken: () => string | undefined;
  /** calibration mode (WRITERS_REVIEWER_CALIBRATION, default ON) */
  calibration: () => boolean;
  now?: () => number;
  randomBytes?: (n: number) => Uint8Array;
  /** Funnel analytics (optional; never awaited into a failure): first_script_activated with the anonymous sid only. */
  track?: (event: 'first_script_activated', sid: string | null) => Promise<void>;
  /** Quote at upload (optional, never fails a submit): the writer's estimate is recorded against the queued job. */
  recordQuote?: (q: { accountId: string; projectId: string; jobId: string; inputs: Record<string, unknown> }) => Promise<void>;
  /** Paid service (optional): may the account start one more room? Billing off = the pilot answers yes within quota. */
  canStart?: (accountId: string, used: number, quota: number) => Promise<boolean>;
  /** Automatic dispatch (optional, never fails a submit): ask the dispatcher to look at the queue now. */
  dispatch?: (jobId: string) => Promise<void>;
};

const H = { 'cache-control': 'private, no-store' };
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: H });
const ERR = (status: number, error: string, extra: Record<string, unknown> = {}) => J({ error, ...extra }, status);
export const QUOTA_MESSAGE = 'You’ve used all 3 submissions on Tier 1. Upgrade your plan to submit another script.';

export async function readJsonBody(req: Request, max = 8 * 1024): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; res: Response }> {
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return { ok: false, res: ERR(415, 'send JSON') };
  if (Number(req.headers.get('content-length') || 0) > max) return { ok: false, res: ERR(413, 'too large') };
  const text = await req.text().catch(() => '');
  if (text.length > max) return { ok: false, res: ERR(413, 'too large') };
  try {
    const b = JSON.parse(text) as unknown;
    if (!b || typeof b !== 'object' || Array.isArray(b)) return { ok: false, res: ERR(400, 'bad request') };
    return { ok: true, body: b as Record<string, unknown> };
  } catch { return { ok: false, res: ERR(400, 'bad JSON') }; }
}

// ---------------------------------------------------------------- account lookup / creation

/** The account an email belongs to (via its pointer), or null. A pointer whose document is missing is repaired. */
export async function accountForEmail(email: string, d: AccountDeps): Promise<Stored<Account> | null> {
  const e = normEmail(email);
  if (!validEmail(e)) return null;
  const id = await d.readEmail(await emailHash(e));
  if (!id || !ACCOUNT_ID.test(id)) return null;
  const a = await d.readAccount(id);
  if (a) return a.value.emails.includes(e) ? a : null;
  const fresh = newAccount(id, e, new Date((d.now ?? Date.now)()).toISOString());
  if ((await d.writeAccount(fresh, null)) === 'conflict') return d.readAccount(id);
  return d.readAccount(id);
}

/** Find or create the account for a (verified) email. The pointer is claimed first, create-only, so two racing
 *  sign-ups for one address end on the same account. */
export async function ensureAccount(email: string, d: AccountDeps): Promise<Stored<Account> | null> {
  const e = normEmail(email);
  if (!validEmail(e)) return null;
  const found = await accountForEmail(e, d);
  if (found) return found;
  const h = await emailHash(e);
  for (let i = 0; i < 3; i++) {
    const id = randomId(20, d.randomBytes);
    if (await d.readAccount(id)) continue; // id already taken (vanishingly rare): draw another
    if (!(await d.claimEmail(h, id))) return accountForEmail(e, d);
    if ((await d.writeAccount(newAccount(id, e, new Date((d.now ?? Date.now)()).toISOString()), null)) === 'ok') return d.readAccount(id);
    // lost a create race on that id: release our pointer and try a fresh id
    if ((await d.readEmail(h)) === id) await d.dropEmail(h);
  }
  return null;
}

/** Read-modify-write of any ETag-guarded JSON document (ifMatch); retries on a concurrent write. `fn` returning a
 *  string aborts with that reason. The reads go through readJson, which strips the weak-ETag prefix. */
export async function mutateDoc<T>(read: () => Promise<Stored<T> | null>, write: (v: T, etag: string) => Promise<'ok' | 'conflict'>,
  fn: (v: T) => T | string): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
  for (let i = 0; i < 6; i++) {
    // Back off a little between tries: a read right after a write can briefly return the previous copy.
    if (i) await new Promise((r) => setTimeout(r, 150 * i));
    const cur = await read();
    if (!cur) return { ok: false, reason: 'missing' };
    const next = fn(cur.value);
    if (typeof next === 'string') return { ok: false, reason: next };
    if ((await write(next, cur.etag)) === 'ok') return { ok: true, value: next };
  }
  return { ok: false, reason: 'busy' };
}

/** The account flavour of mutateDoc. */
export async function mutate(accountId: string, d: AccountDeps, fn: (a: Account) => Account | string): Promise<{ ok: true; account: Account } | { ok: false; reason: string }> {
  const r = await mutateDoc(() => d.readAccount(accountId), (a, etag) => d.writeAccount(a, etag), fn);
  return r.ok ? { ok: true, account: r.value } : r;
}

// ---------------------------------------------------------------- writer: upload token

/** POST /api/writers/upload-token: the body handleUpload expects ({type:'blob.generate-client-token', payload:{pathname,
 *  clientPayload, multipart}}). Signed in, same origin, the pathname must be this account's own upload path, and a
 *  slot is reserved (ETag-guarded) BEFORE the token is issued, so a 4th submission is refused here, server-side. */
export async function uploadTokenPOST(req: Request, d: AccountDeps): Promise<Response> {
  if (!sameOrigin(req)) return ERR(403, 'not allowed');
  const v = await d.viewer();
  if (!v || !v.email) return ERR(401, 'Your session has ended. Sign in again, then upload.');
  const r = await readJsonBody(req);
  if (!r.ok) return r.res;
  const b = r.body;
  if (b.type !== 'blob.generate-client-token') return ERR(400, 'bad request');
  const p = (b.payload ?? {}) as { pathname?: unknown; clientPayload?: unknown };
  const intent = parseIntent(typeof p.clientPayload === 'string' ? p.clientPayload : null);
  if (!intent.ok) return ERR(400, intent.error);
  const acct = await ensureAccount(v.email, d);
  if (!acct) return ERR(403, 'This account can’t submit scripts.');
  const nowMs = (d.now ?? Date.now)();
  if (atQuota(acct.value, nowMs)) return ERR(402, QUOTA_MESSAGE, { upgrade: true });
  const up = typeof p.pathname === 'string' ? parseUploadPath(p.pathname, acct.value.accountId) : null;
  if (!up) return ERR(400, 'Upload a PDF, Final Draft (.fdx), Fountain (.fountain) or Word (.docx) script.');
  const name = (() => { try { return JSON.parse(String(p.clientPayload)).name; } catch { return ''; } })();
  const fileName = typeof name === 'string' && name.trim() ? name.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 200) : `script.${up.ext}`;
  const res = await mutate(acct.value.accountId, d, (a) => {
    const x = reserveProject(a, { projectId: up.projectId, ext: up.ext, name: fileName, intent: intent.v, nowMs, pathname: p.pathname as string });
    return x.ok ? x.account : x.reason;
  });
  if (!res.ok) return res.reason === 'quota' ? ERR(402, QUOTA_MESSAGE, { upgrade: true }) : res.reason === 'exists' ? ERR(409, 'That upload already started. Refresh and try again.') : ERR(503, 'We couldn’t start the upload. Please try again.');
  try {
    const out = await d.issueToken(req, b, {
      allowedContentTypes: [SOURCE_CT[up.ext]], maximumSizeInBytes: DIRECT_UPLOAD_MAX_BYTES, validUntil: nowMs + UPLOAD_WINDOW_MS,
      addRandomSuffix: false, allowOverwrite: false, tokenPayload: JSON.stringify({ accountId: acct.value.accountId, projectId: up.projectId }),
    });
    return J(out);
  } catch {
    await mutate(acct.value.accountId, d, (a) => dropProject(a, up.projectId, nowMs));
    return ERR(502, 'We couldn’t start the upload. Please try again.');
  }
}

// ---------------------------------------------------------------- writer: own projects

/** GET /api/writers/projects: only the signed-in writer's own account. */
export async function projectsGET(_req: Request, d: AccountDeps): Promise<Response> {
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  const a = await accountForEmail(v.email, d);
  return J(a ? writerView(a.value, (d.now ?? Date.now)()) : { plan: 'tier1', planLabel: 'Tier 1', quota: 3, used: 0, upgradeRequested: false, projects: [] });
}

/** POST /api/writers/projects: finalize (verify the stored file, record the receipt, queue the job) | abandon | request_upgrade. */
export async function projectsPOST(req: Request, d: AccountDeps): Promise<Response> {
  if (!sameOrigin(req)) return ERR(403, 'not allowed');
  const r = await readJsonBody(req);
  if (!r.ok) return r.res;
  const v = await d.viewer();
  if (!v) return ERR(401, 'Your session has ended. Sign in again.');
  const acct = await accountForEmail(v.email, d);
  if (!acct) return ERR(404, 'not found');
  const id = acct.value.accountId;
  const nowMs = (d.now ?? Date.now)();
  const b = r.body;

  if (b.action === 'request_upgrade') {
    const res = await mutate(id, d, (a) => ({ ...a, upgradeRequestedAt: a.upgradeRequestedAt ?? new Date(nowMs).toISOString() }));
    return res.ok ? J(writerView(res.account, nowMs)) : ERR(503, 'Could not save, try again.');
  }

  const projectId = typeof b.projectId === 'string' ? b.projectId : '';
  if (!PROJECT_ID.test(projectId)) return ERR(400, 'bad project id');
  // Isolation: only a project in the signed-in writer's own account is ever looked at.
  const project = acct.value.projects.find((p) => p.projectId === projectId);
  if (!project) return ERR(404, 'not found');

  if (b.action === 'abandon') {
    if (project.status !== 'uploading') return ERR(409, 'This script was already received.');
    await d.deleteUpload(project.source.pathname).catch(() => {});
    const res = await mutate(id, d, (a) => dropProject(a, projectId, nowMs));
    return res.ok ? J(writerView(res.account, nowMs)) : ERR(503, 'Could not save, try again.');
  }
  if (b.action !== 'finalize') return ERR(400, 'unknown action');
  if (project.status !== 'uploading') return J({ project: writerView(acct.value, nowMs).projects.find((p) => p.projectId === projectId) ?? null, account: writerView(acct.value, nowMs) });

  const up = parseUploadPath(project.source.pathname, id);
  if (!up) return ERR(400, 'bad upload');
  const info = await d.inspectUpload(project.source.pathname).catch(() => null);
  if (!info) return ERR(409, 'We haven’t received the file yet. Please try the upload again.');
  const refuse = async (status: number, error: string, extra: Record<string, unknown> = {}) => {
    await d.deleteUpload(project.source.pathname).catch(() => {});
    await mutate(id, d, (a) => dropProject(a, projectId, nowMs));
    return ERR(status, error, extra);
  };
  // The server re-verifies what was stored: real size (not what the browser claimed) and the file's first bytes.
  if (info.bytes > DIRECT_UPLOAD_MAX_BYTES) return refuse(413, DIRECT_UPLOAD_TOO_LARGE);
  const chk = checkSourceHead(up.ext, info.head, info.bytes);
  if (!chk.ok) return refuse(chk.status, chk.error);
  // Quota again at finalize: received projects other than this one must leave room for it.
  const received = acct.value.projects.filter((p) => p.status !== 'uploading' && p.projectId !== projectId).length;
  if (received >= acct.value.quota) return refuse(402, QUOTA_MESSAGE, { upgrade: true });
  // Paid service (off in the pilot): no room paid for = keep the file, ask for checkout (nothing is read until paid).
  const can = d.canStart ? await d.canStart(id, received, acct.value.quota).catch(() => null) : true;
  if (can === null) return ERR(503, 'Your file arrived, but we couldn’t confirm your room just now. Please press Try again.');
  if (!can) return ERR(402, 'Your room is ready to reserve. Complete checkout, then press Try again.', { checkout: true });

  const jobId = randomId(16, d.randomBytes);
  const job: Job = {
    schema: 'writers.job/1', jobId, accountId: id, projectId, status: 'queued', title: project.title, format: project.format,
    source: { pathname: project.source.pathname, name: project.source.name, bytes: info.bytes, sha256: info.sha256, contentType: project.source.contentType },
    createdAt: new Date(nowMs).toISOString(),
  };
  try { await d.putJob(job); } catch { return ERR(502, 'Your file arrived, but we couldn’t queue it. Please press Try again.'); }
  const res = await mutate(id, d, (a) => {
    const p = a.projects.find((x) => x.projectId === projectId);
    if (!p) return 'missing';
    if (p.status !== 'uploading') return a;
    const others = a.projects.filter((x) => x.status !== 'uploading' && x.projectId !== projectId).length;
    if (others >= a.quota) return 'quota';
    return receiveProject(a, projectId, { bytes: info.bytes, sha256: info.sha256, jobId, nowMs });
  });
  if (!res.ok) return res.reason === 'quota' ? refuse(402, QUOTA_MESSAGE, { upgrade: true }) : ERR(503, 'Your file arrived, but we couldn’t save the receipt. Please press Try again.');
  // Funnel: the account's FIRST script became "received". Anonymous session id only, never the title or file.
  if (d.track && res.account.projects.filter((p) => p.status !== 'uploading').length === 1) {
    await d.track('first_script_activated', sidFromCookieHeader(req.headers.get('cookie'))).catch(() => {});
  }
  // Quote + dispatch: recorded and started after the receipt is safe; neither can fail the writer's submit.
  const qi = b.quote && typeof b.quote === 'object' ? (b.quote as Record<string, unknown>) : {};
  if (d.recordQuote) await d.recordQuote({ accountId: id, projectId, jobId, inputs: { ...qi, format: project.format } }).catch(() => {});
  if (d.dispatch) await d.dispatch(jobId).catch(() => {});
  const view = writerView(res.account, nowMs);
  return J({ project: view.projects.find((p) => p.projectId === projectId) ?? null, account: view });
}

// ---------------------------------------------------------------- staff

/** GET /api/writers/accounts (staff): every account, newest first. */
export async function accountsGET(_req: Request, d: AccountDeps): Promise<Response> {
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  if (!v.staff) return ERR(403, 'staff only');
  const list = await d.listAccounts();
  list.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  return J({ accounts: list });
}

/** POST /api/writers/accounts (staff): {action:'move', accountId, from, to} | {action:'release', accountId, projectId, roomId}. */
export async function accountsPOST(req: Request, d: AccountDeps): Promise<Response> {
  if (!sameOrigin(req)) return ERR(403, 'not allowed');
  const r = await readJsonBody(req, 128 * 1024); // staff only: a long script can need a waiver for every flag
  if (!r.ok) return r.res;
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  if (!v.staff) return ERR(403, 'staff only');
  const b = r.body;
  const accountId = typeof b.accountId === 'string' ? b.accountId : '';
  if (!ACCOUNT_ID.test(accountId)) return ERR(400, 'bad account id');
  const cur = await d.readAccount(accountId);
  if (!cur) return ERR(404, 'account not found');
  const nowMs = (d.now ?? Date.now)();

  if (b.action === 'release') {
    const projectId = typeof b.projectId === 'string' ? b.projectId : '';
    const roomId = typeof b.roomId === 'string' ? b.roomId.trim() : '';
    if (!PROJECT_ID.test(projectId)) return ERR(400, 'bad project id');
    if (!ROOM_ID_RE.test(roomId)) return ERR(400, 'Enter the room id (10-32 lowercase letters or digits).');
    if (!(await d.roomExists(roomId))) return ERR(404, 'No published room with that id.');
    const proj = cur.value.projects.find((x) => x.projectId === projectId);
    if (!proj || proj.status === 'uploading') return ERR(404, 'project not found or still uploading');
    const facts: ReleaseFacts = d.releaseFacts ? await d.releaseFacts(proj, roomId) : { verdict: null, reasons: [], preview: null };
    const by = `staff:${v.email}`;
    const g = releaseGuard(facts, b.waivers, by, nowMs);
    if (!g.ok) return ERR(409, g.error, { open: g.open, verdict: facts.verdict });
    const res = await mutate(accountId, d, (a) => releaseProject(a, projectId, roomId, nowMs, { releasedBy: by, reviewRef: null, reviewVerdict: facts.verdict, waivers: g.waivers }) ?? 'missing');
    return res.ok ? J({ account: res.account }) : ERR(res.reason === 'missing' ? 404 : 503, res.reason === 'missing' ? 'project not found or still uploading' : 'busy, try again');
  }

  if (b.action === 'approve' || b.action === 'hold') {
    const projectId = typeof b.projectId === 'string' ? b.projectId : '';
    if (!PROJECT_ID.test(projectId)) return ERR(400, 'bad project id');
    const res = await mutate(accountId, d, (a) => decideRecommendation(a, projectId, b.action as 'approve' | 'hold', `staff:${v.email}`, nowMs) ?? 'none');
    return res.ok ? J({ account: res.account }) : ERR(res.reason === 'none' ? 409 : 503, res.reason === 'none' ? 'There is no agent recommendation waiting on this project.' : 'busy, try again');
  }

  // ---- living rooms (operator 2026-12-13): revisions of a RELEASED room, staff-gated. Each step is safe to repeat after a
  // crash: the live manifest is detected as already promoted / restored, and the archive copy is written before it.
  if (b.action === 'publish_revision' || b.action === 'rollback_revision' || b.action === 'discard_revision') {
    const projectId = typeof b.projectId === 'string' ? b.projectId : '';
    if (!PROJECT_ID.test(projectId)) return ERR(400, 'bad project id');
    const p = cur.value.projects.find((x) => x.projectId === projectId);
    if (!p) return ERR(404, 'project not found');
    if (!p.releasedAt || !p.roomId || !ROOM_ID_RE.test(p.roomId)) return ERR(409, 'Revisions are for released rooms.');
    const roomId = p.roomId, r = revisionsOf(p), by = `staff:${v.email}`;
    const done = (res: { ok: true; account: Account } | { ok: false; reason: string }) =>
      res.ok ? J({ account: res.account }) : ERR(res.reason === 'none' ? 409 : 503, res.reason === 'none' ? 'Nothing to do for this project.' : 'busy, try again');

    if (b.action === 'discard_revision') {
      if (!r.staged) return ERR(409, 'There is no staged revision.');
      await d.dropRoomDoc(roomId, NEXT_DOC);
      return done(await mutate(accountId, d, (a) => discardRevision(a, projectId, by, nowMs)));
    }

    const liveTxt = await d.readRoomDoc(roomId, LIVE_DOC);
    const live = parseManifestText(liveTxt, roomId);
    if (!live || !liveTxt) return ERR(409, 'The live manifest could not be read.');

    if (b.action === 'publish_revision') {
      const s = r.staged;
      if (!s) return ERR(409, 'There is no staged revision.');
      const nextTxt = await d.readRoomDoc(roomId, NEXT_DOC);
      if (live.revision?.version !== s.version) {          // not promoted yet (a repeat after a crash skips this)
        const next = parseManifestText(nextTxt, roomId);
        if (!next || !nextTxt) return ERR(409, 'The staged manifest is missing. Discard it and run the revision again.');
        if (next.revision?.version !== s.version) return ERR(409, `The staged manifest is not ${s.version}.`);
        await d.putRoomDoc(roomId, archiveDoc(r.live), liveTxt);   // archive first
        await d.putRoomDoc(roomId, LIVE_DOC, nextTxt);              // then the one write the writer sees
      }
      if (nextTxt) await d.dropRoomDoc(roomId, NEXT_DOC);
      return done(await mutate(accountId, d, (a) => publishRevision(a, projectId, by, nowMs)));
    }

    // rollback_revision
    const to = rollbackTarget(r);
    if (!to) return ERR(409, 'There is no earlier version to roll back to.');
    const oldTxt = await d.readRoomDoc(roomId, archiveDoc(to));
    if (!parseManifestText(oldTxt, roomId) || !oldTxt) return ERR(409, `The archived manifest for ${to} is missing.`);
    if (liveTxt !== oldTxt) {
      await d.putRoomDoc(roomId, archiveDoc(r.live), liveTxt);
      await d.putRoomDoc(roomId, LIVE_DOC, oldTxt);
    }
    return done(await mutate(accountId, d, (a) => rollbackRevision(a, projectId, by, nowMs)));
  }

  if (b.action === 'move') {
    const from = typeof b.from === 'string' ? normEmail(b.from) : '';
    const to = typeof b.to === 'string' ? normEmail(b.to) : '';
    const chk = moveEmail(cur.value, from, to, nowMs);
    if (!chk.ok) return ERR(400, chk.error);
    const toHash = await emailHash(to);
    const owner = await d.readEmail(toHash);
    if (owner && owner !== accountId) return ERR(409, 'That email already has its own Writer’s Room account.');
    // 1) claim the real address, 2) re-point the account, 3) remove the stand-in. A crash between steps leaves both
    // addresses pointing at this account (never an orphan), and rerunning the move finishes it.
    if (!owner && !(await d.claimEmail(toHash, accountId)) && (await d.readEmail(toHash)) !== accountId) return ERR(409, 'That email already has its own Writer’s Room account.');
    const res = await mutate(accountId, d, (a) => { const m = moveEmail(a, from, to, nowMs); return m.ok ? m.account : m.error; });
    if (!res.ok) return ERR(503, typeof res.reason === 'string' ? res.reason : 'busy, try again');
    const fromHash = await emailHash(from);
    if ((await d.readEmail(fromHash)) === accountId) await d.dropEmail(fromHash);
    return J({ account: res.account });
  }
  return ERR(400, 'unknown action');
}

// ---------------------------------------------------------------- Reviewer Agent (server to server)

/** POST /api/writers/review  Authorization: Bearer <WRITERS_REVIEWER_TOKEN>
 *  {accountId, projectId, roomId, verdict:'release', reviewRef:'writers/.../REVIEW.json', reviewer:'reviewer@<version>'}
 *  Refuses everything when no token is configured. Only verdict 'release' is accepted (a hold needs no call: the room
 *  simply stays hidden). In calibration mode (default ON) the release is recorded as a recommendation that staff
 *  Approve or Hold in /console/writers; with calibration off it opens the room for the writer directly. */
export async function reviewPOST(req: Request, d: AccountDeps): Promise<Response> {
  const token = d.reviewerToken();
  if (!token) return ERR(503, 'reviewer release is not configured');
  if (!reviewerAuthorized(req.headers.get('authorization'), token)) return ERR(401, 'not authorized');
  const r = await readJsonBody(req);
  if (!r.ok) return r.res;
  const b = r.body;
  if (b.verdict !== 'release') return ERR(400, "only verdict 'release' is accepted");
  const reviewRef = typeof b.reviewRef === 'string' ? b.reviewRef : '';
  if (!REVIEW_REF.test(reviewRef)) return ERR(400, 'reviewRef must be the Blob path of a REVIEW.json');
  const reviewer = typeof b.reviewer === 'string' ? b.reviewer : '';
  if (!REVIEWER_ID.test(reviewer)) return ERR(400, "reviewer must look like 'reviewer@<version>'");
  const accountId = typeof b.accountId === 'string' ? b.accountId : '';
  const projectId = typeof b.projectId === 'string' ? b.projectId : '';
  const roomId = typeof b.roomId === 'string' ? b.roomId : '';
  if (!ACCOUNT_ID.test(accountId) || !PROJECT_ID.test(projectId) || !ROOM_ID_RE.test(roomId)) return ERR(400, 'bad accountId / projectId / roomId');
  if (!(await d.reviewExists(reviewRef))) return ERR(404, 'reviewRef not found');
  if (!(await d.roomExists(roomId))) return ERR(404, 'room not found');
  const cur = await d.readAccount(accountId);
  if (!cur) return ERR(404, 'account not found');
  const p = cur.value.projects.find((x) => x.projectId === projectId);
  if (!p || p.status === 'uploading') return ERR(404, 'project not found');
  if (p.releasedAt) return J({ state: 'released', already: true });
  if (p.release?.state === 'held') return ERR(409, 'staff placed this project on hold');
  const recommend = d.calibration();
  const nowMs = (d.now ?? Date.now)();
  const res = await mutate(accountId, d, (a) => releaseProject(a, projectId, roomId, nowMs, { releasedBy: `agent:${reviewer}`, reviewRef }, recommend) ?? 'missing');
  if (!res.ok) return ERR(res.reason === 'missing' ? 404 : 503, res.reason === 'missing' ? 'project not found' : 'busy, try again');
  return J({ state: recommend ? 'recommended' : 'released', calibration: recommend });
}

export { DIRECT_UPLOAD_MAX_BYTES, jobKey };
