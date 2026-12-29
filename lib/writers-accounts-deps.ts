// The real I/O behind the Writer's Room account handlers (server only): session + private Vercel Blob.
// Account documents are written with ETag ifMatch; email pointers and jobs are create-only (allowOverwrite: false).
import 'server-only';
import { createHash } from 'node:crypto';
import { del, get, issueSignedToken, list, presignUrl, put } from '@vercel/blob';
import { deleteRecord, listKeys, putRecord, readJson, writeJson } from '@/lib/writers-store';
import { generateClientTokenFromReadWriteToken, handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { after } from 'next/server';
import { getViewer } from '@/lib/session';
import { manifestKey } from '@/lib/writers-core';
import { ROOM_DOC, roomDocKey } from '@/lib/writers-revisions';
import { JOB_ID, REVIEW_REF, accountKey, calibrationOn, emailKey, jobKey, parseAccount, type Account, type Job } from '@/lib/writers-accounts';
import { accountForEmail, type AccountDeps, type Stored } from '@/lib/writers-account-handlers';
import type { WorkerDeps } from '@/lib/writers-worker';
import { recordServerEvent } from '@/lib/writers-events';
import { directionKey, type StoredDirection } from '@/lib/writers-direction';
import { directClaude } from '@/lib/writers-direct-claude';

// Records route through the store (database or Blob by WRITERS_STORE); room media and uploads stay in Blob.
export { readJson, writeJson } from '@/lib/writers-store';

async function readAccount(accountId: string): Promise<Stored<Account> | null> {
  const r = await readJson(accountKey(accountId));
  const a = r ? parseAccount(r.json) : null;
  return a && r && a.accountId === accountId ? { value: a, etag: r.etag } : null;
}

export const accountDeps: AccountDeps = {
  viewer: () => getViewer().catch(() => null),
  readEmail: async (hash) => {
    const r = await readJson(emailKey(hash));
    const id = r && r.json && typeof r.json === 'object' ? (r.json as { accountId?: unknown }).accountId : null;
    return typeof id === 'string' ? id : null;
  },
  claimEmail: async (hash, accountId) => (await writeJson(emailKey(hash), { schema: 'writers.email/1', accountId }, null)) === 'ok',
  dropEmail: async (hash) => { await deleteRecord(emailKey(hash)); },
  readAccount,
  writeAccount: (a, etag) => writeJson(accountKey(a.accountId), a, etag),
  listAccounts: async () => {
    const keys = (await listKeys('writers/accounts/')).filter((k) => k.endsWith('.json'));
    const docs = await Promise.all(keys.map((k) => readAccount(k.slice('writers/accounts/'.length, -'.json'.length))));
    return docs.filter((x): x is Stored<Account> => !!x).map((x) => x.value);
  },
  issueToken: (req, body, opts) => handleUpload({ request: req, body: body as HandleUploadBody, onBeforeGenerateToken: async () => opts }),
  inspectUpload: async (pathname) => {
    const r = await get(pathname, { access: 'private', useCache: false }).catch(() => null);
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    const hash = createHash('sha256');
    const head = new Uint8Array(4096);
    let bytes = 0, headLen = 0;
    const reader = r.stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (headLen < head.length) { const n = Math.min(head.length - headLen, value.byteLength); head.set(value.subarray(0, n), headLen); headLen += n; }
      hash.update(value);
      bytes += value.byteLength;
    }
    return { bytes, sha256: hash.digest('hex'), head: head.subarray(0, headLen) };
  },
  deleteUpload: async (pathname) => { await del(pathname); },
  putJob: async (job) => {
    if ((await writeJson(jobKey(job.jobId), job, null)) !== 'ok') throw new Error('job already exists');
  },
  reviewExists: async (ref) => !!(await readJson(ref)),
  // guarded release: the job's verdict, its REVIEW.json reasons and the manifest's scene-drop marker (all private Blob)
  releaseFacts: async (p, roomId) => {
    const job = p.jobId ? ((await readJson(jobKey(p.jobId)))?.json as Job | undefined) : undefined;
    const verdict = job && typeof job.verdict === 'string' && job.verdict ? job.verdict : null;
    const ref = job && typeof job.reviewRef === 'string' && REVIEW_REF.test(job.reviewRef) ? job.reviewRef : null;
    const rev = ref ? ((await readJson(ref))?.json as { reasons?: unknown; checks?: unknown } | undefined) : undefined;
    const reasons = Array.isArray(rev?.reasons) ? rev!.reasons.filter((x): x is string => typeof x === 'string').slice(0, 40) : [];
    const m = (await readJson(manifestKey(roomId)))?.json as { preview?: { scenes_ready?: unknown; scenes_total?: unknown } } | undefined;
    const pv = m?.preview;
    const preview = pv && typeof pv === 'object' ? { scenes_ready: Number(pv.scenes_ready) || 0, scenes_total: Number(pv.scenes_total) || 0 } : null;
    // v2.1: every flagged line in the "Needs your ear" queue must be Keep, fixed (re-checked) or waived
    const ev = await (await import('@/lib/writers-ear-server')).loadEarView(roomId, job ?? null, rev ?? null).catch(() => null);
    return { verdict, reasons, preview, lines: ev?.releaseLines ?? [] };
  },
  // WRITERS_REVIEWER_TOKEN: the Reviewer Agent's shared secret (>= 24 chars). Unset by default = no agent releases.
  reviewerToken: () => process.env.WRITERS_REVIEWER_TOKEN || undefined,
  // WRITERS_REVIEWER_CALIBRATION: default ON; set to 'off' to let agent releases open rooms without staff approval.
  calibration: () => calibrationOn(process.env.WRITERS_REVIEWER_CALIBRATION),
  track: (event, sid) => recordServerEvent(event, sid),
  recordQuote: async (q) => (await import('@/lib/writers-quote-server')).recordQuote(q),
  canStart: async (accountId, used, quota) => (await import('@/lib/writers-billing-server')).canStart(accountId, used, quota),
  // after the response: the writer's receipt never waits on Runpod
  dispatch: async (jobId) => { after(async () => { await (await import('@/lib/writers-dispatch-server')).kick(jobId).catch(() => {}); }); },
  roomExists: async (roomId) => { const r = await readJson(manifestKey(roomId)); return !!r && (r.json as { roomId?: unknown })?.roomId === roomId; },
  // living rooms: manifest.json | manifest.next.json | manifest.v<x.y>.json only (never media, never state)
  readRoomDoc: async (roomId, name) => {
    if (!ROOM_DOC.test(name)) throw new Error('bad room doc');
    try {
      const r = await get(roomDocKey(roomId, name), { access: 'private', useCache: false });
      return r && r.statusCode === 200 && r.stream ? await new Response(r.stream).text() : null;
    } catch { return null; }
  },
  putRoomDoc: async (roomId, name, text) => {
    if (!ROOM_DOC.test(name)) throw new Error('bad room doc');
    await put(roomDocKey(roomId, name), text, { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
  },
  dropRoomDoc: async (roomId, name) => {
    if (!ROOM_DOC.test(name)) throw new Error('bad room doc');
    await del(roomDocKey(roomId, name)).catch(() => {});
  },
};

/** The signed-in viewer's own account (null when they have none yet). */
export async function accountOf(email: string): Promise<Account | null> {
  return (await accountForEmail(email, accountDeps).catch(() => null))?.value ?? null;
}

/** A job record's status (the card shows it); null when it can't be read. */
export async function jobStatus(jobId: string): Promise<string | null> {
  const r = await readJson(jobKey(jobId));
  const s = r && r.json && typeof r.json === 'object' ? (r.json as { status?: unknown }).status : null;
  return typeof s === 'string' ? s : null;
}

/** The cloud worker endpoint's I/O: job docs with ETag ifMatch (same readJson weak-ETag strip), a signed GET for the
 *  source and one client upload token per room object. The pod never sees BLOB_READ_WRITE_TOKEN. */
export const workerDeps: WorkerDeps = {
  ...accountDeps,
  // WRITERS_WORKER_TOKEN: the cloud worker's shared secret (>= 24 chars). Unset by default = every call refused.
  workerToken: () => process.env.WRITERS_WORKER_TOKEN || undefined,
  // v2.1: queued console fix plans (writers/fixes/...) and the worker's reports (writers/costs|ear/<jobId>.json), private
  readDoc: async (key) => (/^writers\/fixes\/[a-z0-9]{16}\/fx[a-z0-9]{10}\.json$/.test(key) ? (await readJson(key))?.json ?? null : null),
  putDoc: async (key, doc) => {
    if (!/^writers\/(?:costs|ear)\/[a-z0-9]{16}\.json$/.test(key)) throw new Error('bad report key');
    await putRecord(key, doc);
  },
  // WRITERS_PURGE_AFTER_RELEASE=on restores delete-after-release; default keeps released rooms' work for revisions
  purgeAfterRelease: () => /^(on|1|true|yes)$/i.test((process.env.WRITERS_PURGE_AFTER_RELEASE ?? '').trim()),
  readJob: async (jobId) => {
    const r = await readJson(jobKey(jobId));
    const j = r?.json as Job | undefined;
    return r && j && j.schema === 'writers.job/1' && j.jobId === jobId ? { value: j, etag: r.etag } : null;
  },
  writeJob: (job, etag) => writeJson(jobKey(job.jobId), job, etag),
  listJobIds: async () => {
    const ids: string[] = [];
    for (const k of await listKeys('writers/queue/')) { const id = k.slice('writers/queue/'.length, -'.json'.length); if (k.endsWith('.json') && JOB_ID.test(id)) ids.push(id); }
    return ids;
  },
  signGet: async (pathname, validUntil) => {
    const st = await issueSignedToken({ pathname, operations: ['get'], validUntil });
    return (await presignUrl(st, { operation: 'get', pathname, access: 'private', useCache: false })).presignedUrl;
  },
  uploadToken: (pathname, o) => generateClientTokenFromReadWriteToken({
    pathname, allowedContentTypes: [o.contentType], maximumSizeInBytes: o.maximumSizeInBytes, validUntil: o.validUntil, addRandomSuffix: false, allowOverwrite: true,
  }),
  listRetained: async (jobId) => {
    const out: { pathname: string; bytes: number }[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix: `writers/retained/${jobId}/`, cursor, limit: 1000 });
      for (const b of page.blobs) out.push({ pathname: b.pathname, bytes: b.size });
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return out;
  },
  deleteRetained: async (pathnames) => { if (pathnames.length) await del(pathnames); },
  direct: directClaude,
  readDirection: async (jobId) => {
    const r = await readJson(directionKey(jobId));
    const v = r?.json as StoredDirection | undefined;
    return v && v.schema === 'writers.direction_record/1' && v.jobId === jobId ? v : null;
  },
  writeDirection: (rec) => writeJson(directionKey(rec.jobId), rec, null),       // create-only: stored once per job
};
