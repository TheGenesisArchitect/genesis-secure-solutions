// Writer's Room (pilot) request handlers for /api/writers/{media,state,upload,inbox}, with their I/O injected so the
// plain-Node tests (scripts/test-writers.mts) exercise the real auth, allowlist, Range, validation and receipt paths on
// synthetic data. The route files only wire lib/writers-deps.ts. No server-only imports here.
import { WRITER_UPLOAD_MAX_BYTES, WRITER_UPLOAD_TOO_LARGE, attachmentHeader, VIEWABLE_SOURCE, inboxReceiptKey, inboxSourceKey, listedPaths, mediaKey, roomSource, ROOM_ID, type RoomManifest } from './writers-core.ts';
import type { Viewer } from './session.ts';
import { displayName, labelState } from './writers-share.ts';

type BlobRes = { statusCode: number; stream: ReadableStream<Uint8Array> | null; headers: Headers } | null;
export type Deps = {
  viewer: () => Promise<Viewer | null>;
  canOpen: (v: Viewer, roomId: string) => Promise<boolean>;
  isWriter: (v: Viewer) => Promise<boolean>;
  manifest: (roomId: string) => Promise<RoomManifest | null>;
  /** living rooms: the staged revision (manifest.next.json), consulted for STAFF media requests only */
  stagedManifest?: (roomId: string) => Promise<RoomManifest | null>;
  /** files (the original script): may this viewer download them? Absent = anyone who may open the room. */
  canDownload?: (v: Viewer, roomId: string) => Promise<boolean>;
  /** sharing: may this viewer change the room (covers, corrections, requests)? Absent = anyone who may open it.
   *  Reviewers (a room shared with them) may only leave notes. */
  canEdit?: (v: Viewer, roomId: string) => Promise<boolean>;
  /** sharing: email -> first name for the room's people (notes show who said what; no email ever reaches a page) */
  labels?: (roomId: string) => Promise<(email: string) => string>;
  blob: (key: string, range: string | null) => Promise<BlobRes>;
  readState: <T>(roomId: string, key: string) => Promise<T | null>;
  writeState: (roomId: string, key: string, value: unknown) => Promise<void>;
  /** ETag-guarded state (notes): read with its etag; write create-only (etag null) or ifMatch. */
  readStateTagged: <T>(roomId: string, key: string) => Promise<{ value: T; etag: string } | null>;
  writeStateIf: (roomId: string, key: string, value: unknown, etag: string | null) => Promise<'ok' | 'conflict'>;
  /** create-only private write (never overwrites) */
  putFile: (key: string, body: Uint8Array | string, contentType: string) => Promise<void>;
  /** every receipt.json under writers/inbox/ (order not guaranteed) */
  receipts: () => Promise<Receipt[]>;
  now?: () => number;
  randomBytes?: (n: number) => Uint8Array;
};

const H = { 'cache-control': 'private, no-store' };
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: H });
const ERR = (status: number, error: string) => J({ error }, status);

// ---------------------------------------------------------------- pure rules

export const cleanRange = (h: string | null) => (h && /^bytes=(\d{1,15}-\d{0,15}|-\d{1,15})$/.test(h.trim()) ? h.trim() : null);

/** CSRF: the Origin header must be present and name this host (x-forwarded-host / host, or the request URL's host). */
export function sameOrigin(req: Request): boolean {
  const o = req.headers.get('origin');
  if (!o || o === 'null') return false;
  let host: string;
  try { host = new URL(o).host; } catch { return false; }
  const allowed = new Set([new URL(req.url).host, req.headers.get('x-forwarded-host'), req.headers.get('host')].filter((x): x is string => !!x));
  return allowed.has(host);
}

/** A media path the room may serve: exactly a manifest-listed path, never traversal or absolute. */
export function resolveMediaPath(m: RoomManifest, f: string): { key: string; type: string } | null {
  if (!f || f.length > 300 || f.startsWith('/') || f.includes('\\') || f.split('/').some((s) => s === '..' || s === '.' || s === '')) return null;
  const ref = listedPaths(m).get(f);
  return ref ? { key: mediaKey(m.roomId, f), type: ref.type || 'application/octet-stream' } : null;
}

export const REQUEST_ITEMS = ['request_bible', 'request_teaser', 'foley_all', 'listening_room'] as const;
export type RequestItem = (typeof REQUEST_ITEMS)[number];
export type CoverState = { coverId: string; by: string; at: string };
export type CorrectionState = Record<string, { decision: 'ok' | 'change'; note?: string; by: string; at: string }>;
export type RequestState = { item: RequestItem; by: string; at: string }[];
export type Note = { id: string; text: string; scene?: number; by: string; at: string };
export type NotesState = Note[];
export type RoomState = { cover: CoverState | null; corrections: CorrectionState; requests: RequestState; notes: NotesState };
export const NOTE_MAX_CHARS = 1000;
export const NOTES_CAP = 200;
export const NOTES_FULL = `This room already holds ${NOTES_CAP} notes, the most it keeps. Please reach the studio directly with anything more.`;

export type StateAction =
  | { action: 'choose_cover'; coverId: string }
  | { action: 'confirm_correction'; line: number; decision: 'ok' | 'change'; note?: string }
  | { action: 'request'; item: RequestItem }
  | { action: 'note'; text: string; scene?: number };

const cleanText = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();

/** Validate a state POST body against the room's manifest. */
export function validateAction(body: unknown, m: RoomManifest): { ok: true; a: StateAction } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'bad request' };
  const b = body as Record<string, unknown>;
  switch (b.action) {
    case 'choose_cover': {
      if (typeof b.coverId !== 'string' || !m.covers.some((c) => c.id === b.coverId)) return { ok: false, error: 'unknown cover' };
      return { ok: true, a: { action: 'choose_cover', coverId: b.coverId } };
    }
    case 'confirm_correction': {
      if (typeof b.line !== 'number' || !Number.isInteger(b.line) || !m.corrections.some((c) => c.line === b.line)) return { ok: false, error: 'unknown line' };
      if (b.decision !== 'ok' && b.decision !== 'change') return { ok: false, error: 'decision must be ok or change' };
      let note: string | undefined;
      if (b.note !== undefined && b.note !== null) {
        if (typeof b.note !== 'string') return { ok: false, error: 'note must be text' };
        note = cleanText(b.note);
        if (note.length > 500) return { ok: false, error: 'note is over 500 characters' };
        if (!note) note = undefined;
      }
      return { ok: true, a: { action: 'confirm_correction', line: b.line, decision: b.decision, ...(note ? { note } : {}) } };
    }
    case 'request': {
      if (typeof b.item !== 'string' || !(REQUEST_ITEMS as readonly string[]).includes(b.item)) return { ok: false, error: 'unknown request' };
      return { ok: true, a: { action: 'request', item: b.item as RequestItem } };
    }
    case 'note': {
      if (typeof b.text !== 'string') return { ok: false, error: 'note must be text' };
      const text = cleanText(b.text);
      if (!text) return { ok: false, error: 'Write a note first.' };
      if (text.length > NOTE_MAX_CHARS) return { ok: false, error: `Notes are up to ${NOTE_MAX_CHARS} characters.` };
      let scene: number | undefined;
      if (b.scene !== undefined && b.scene !== null) {
        if (typeof b.scene !== 'number' || !Number.isInteger(b.scene) || !m.scenes.some((x) => x.n === b.scene)) return { ok: false, error: 'unknown scene' };
        scene = b.scene;
      }
      return { ok: true, a: { action: 'note', text, ...(scene !== undefined ? { scene } : {}) } };
    }
    default:
      return { ok: false, error: 'unknown action' };
  }
}

/** Append one note (append-only, oldest first); the cap refuses with NOTES_FULL instead of dropping old notes. */
export function appendNote(list: NotesState, a: { text: string; scene?: number }, by: string, at: string, id: string): NotesState | string {
  if (list.length >= NOTES_CAP) return NOTES_FULL;
  return [...list, { id, text: a.text, ...(a.scene !== undefined ? { scene: a.scene } : {}), by, at }];
}

/** Notes as stored, keeping only well-formed entries. */
export function readNotes(v: unknown): NotesState {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is Note => !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.text === 'string' && typeof x.at === 'string');
}

/** Apply a validated action (not 'note': notes go through the ETag-guarded append in statePOST). */
export function applyAction(s: RoomState, a: Exclude<StateAction, { action: 'note' }>, by: string, at: string): { key: 'cover' | 'corrections' | 'requests'; value: unknown; state: RoomState } {
  if (a.action === 'choose_cover') {
    const cover = { coverId: a.coverId, by, at };
    return { key: 'cover', value: cover, state: { ...s, cover } };
  }
  if (a.action === 'confirm_correction') {
    const corrections = { ...s.corrections, [String(a.line)]: { decision: a.decision, ...(a.note ? { note: a.note } : {}), by, at } };
    return { key: 'corrections', value: corrections, state: { ...s, corrections } };
  }
  // requests: one entry per item, first ask kept (idempotent)
  const requests = s.requests.some((r) => r.item === a.item) ? s.requests : [...s.requests, { item: a.item, by, at }];
  return { key: 'requests', value: requests, state: { ...s, requests } };
}

export const UPLOAD_MAX_BYTES = WRITER_UPLOAD_MAX_BYTES;
export const TERMS_VERSION = 'pilot-2026-12';
export type Receipt = {
  uploadId: string; title: string; original_filename: string; bytes: number; sha256: string;
  received_utc: string; received_et: string; email: string; terms_version: string; status: 'queued';
};
export const UPLOAD_ID = /^[a-z0-9]{16}$/;
const CT: Record<string, string> = { pdf: 'application/pdf', fdx: 'application/xml', fountain: 'text/plain; charset=utf-8' };

/** 'YYYY-MM-DD HH:MM ET' in America/New_York, independent of the host time zone. */
export function formatET(ms: number): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute} ET`;
}

/** 16 lowercase letters/digits, unbiased (rejection sampling under 252 = 7 * 36). */
export function makeUploadId(rand: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const A = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  while (out.length < 16) for (const b of rand(32)) if (b < 252 && out.length < 16) out += A[b % 36];
  return out;
}

/** Type check from the name AND the bytes: PDF magic, Final Draft XML, Fountain plain UTF-8 text. */
export function checkScript(name: string, bytes: Uint8Array): { ok: true; ext: 'pdf' | 'fdx' | 'fountain' } | { ok: false; status: number; error: string } {
  const ext = (/\.([a-z]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
  if (!bytes.byteLength) return { ok: false, status: 400, error: 'The file is empty.' };
  if (bytes.byteLength > UPLOAD_MAX_BYTES) return { ok: false, status: 413, error: WRITER_UPLOAD_TOO_LARGE };
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 512)).replace(/^﻿/, '').trimStart();
  if (ext === 'pdf') return head.startsWith('%PDF-') ? { ok: true, ext } : { ok: false, status: 415, error: 'That file is not a PDF.' };
  if (ext === 'fdx') return /^<\?xml|^<FinalDraft/i.test(head) ? { ok: true, ext } : { ok: false, status: 415, error: 'That file is not a Final Draft (.fdx) script.' };
  if (ext === 'fountain') {
    if (bytes.includes(0)) return { ok: false, status: 415, error: 'That file is not a Fountain text script.' };
    try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return { ok: false, status: 415, error: 'That file is not a Fountain text script.' }; }
    return { ok: true, ext };
  }
  return { ok: false, status: 415, error: 'Upload a PDF, Final Draft (.fdx) or Fountain (.fountain) script.' };
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildReceipt(x: { uploadId: string; title: string; filename: string; bytes: number; sha256: string; nowMs: number; email: string }): Receipt {
  return {
    uploadId: x.uploadId, title: x.title, original_filename: x.filename, bytes: x.bytes, sha256: x.sha256,
    received_utc: new Date(x.nowMs).toISOString(), received_et: formatET(x.nowMs), email: x.email,
    terms_version: TERMS_VERSION, status: 'queued',
  };
}
export const publicReceipt = (r: Receipt) => { const { email: _email, ...rest } = r; return rest; };

// ---------------------------------------------------------------- handlers

/** GET /api/writers/media?r=<roomId>&f=<path> */
export async function mediaGET(req: Request, d: Deps): Promise<Response> {
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  const q = new URL(req.url).searchParams;
  const roomId = q.get('r') ?? '', f = q.get('f') ?? '';
  if (!ROOM_ID.test(roomId) || !(await d.canOpen(v, roomId))) return ERR(404, 'not found');
  const m = await d.manifest(roomId);
  let r = m ? resolveMediaPath(m, f) : null;
  // living rooms: staff previewing a staged revision may also stream its new media (media/<version>/...); a writer only
  // ever gets what the LIVE manifest lists
  if (!r && v.staff && d.stagedManifest) {
    const sm = await d.stagedManifest(roomId).catch(() => null);
    r = sm && sm.roomId === roomId ? resolveMediaPath(sm, f) : null;
  }
  if (!r) return ERR(404, 'not found');
  const range = cleanRange(req.headers.get('range'));
  let res: BlobRes;
  try { res = await d.blob(r.key, range); } catch (e) {
    if (range && /\b416\b/.test(String((e as Error)?.message))) return new Response(null, { status: 416, headers: H });
    res = null;
  }
  if (!res || (res.statusCode !== 200 && res.statusCode !== 206) || !res.stream) return ERR(404, 'not found');
  const partial = Boolean(range && res.headers.get('content-range'));
  const headers = new Headers({ 'content-type': r.type, 'cache-control': 'private, no-store', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' });
  for (const h of ['content-length', 'content-range']) { const x = res.headers.get(h); if (x) headers.set(h, x); }
  return new Response(res.stream, { status: partial ? 206 : 200, headers });
}

/** GET /api/writers/source?r=<roomId>: the writer's original script, exactly as submitted, as a download with its
 *  original filename. Same door as the room (signed in, allowed into the room; else 404); never public, never cached. */
export async function sourceGET(req: Request, d: Deps): Promise<Response> {
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  const roomId = new URL(req.url).searchParams.get('r') ?? '';
  if (!ROOM_ID.test(roomId) || !(await d.canOpen(v, roomId))) return ERR(404, 'not found');
  if (d.canDownload && !(await d.canDownload(v, roomId))) return ERR(403, 'downloads are off for this room');
  const m = await d.manifest(roomId);
  const s = m ? roomSource(m, new URL(req.url).searchParams.get('f') === 'word') : null;
  if (!s) return ERR(404, 'not found');
  const res = await d.blob(s.key, null).catch(() => null);
  if (!res || res.statusCode !== 200 || !res.stream) return ERR(404, 'not found');
  const view = new URL(req.url).searchParams.get('view') === '1' && VIEWABLE_SOURCE(s.type);   // read in the page / a new window
  const headers = new Headers({ 'content-type': s.type, 'content-disposition': attachmentHeader(s.name, view ? 'inline' : 'attachment'), 'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' });
  const len = res.headers.get('content-length');
  if (len) headers.set('content-length', len);
  return new Response(res.stream, { status: 200, headers });
}

async function loadState(roomId: string, d: Deps): Promise<RoomState> {
  const [cover, corrections, requests, notes] = await Promise.all([
    d.readState<CoverState>(roomId, 'cover'), d.readState<CorrectionState>(roomId, 'corrections'), d.readState<RequestState>(roomId, 'requests'),
    d.readState<unknown>(roomId, 'notes'),
  ]);
  return {
    cover: cover && typeof cover === 'object' ? cover : null,
    corrections: corrections && typeof corrections === 'object' && !Array.isArray(corrections) ? corrections : {},
    requests: Array.isArray(requests) ? requests : [],
    notes: readNotes(notes),
  };
}

/** GET /api/writers/state?r=<roomId> -> RoomState */
export async function stateGET(req: Request, d: Deps): Promise<Response> {
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  const roomId = new URL(req.url).searchParams.get('r') ?? '';
  if (!ROOM_ID.test(roomId) || !(await d.canOpen(v, roomId))) return ERR(404, 'not found');
  return J(await viewState(roomId, d, v));
}

/** Room state as this viewer may see it: people by first name; a reviewer sees only their own notes and none of the
 *  writer's notes on flagged fixes (the writer's notes to the studio stay between them and the studio). */
async function viewState(roomId: string, d: Deps, v: Viewer, s?: RoomState): Promise<RoomState> {
  let st = s ?? (await loadState(roomId, d));
  if (d.canEdit && !(await d.canEdit(v, roomId))) {
    const me = v.email.toLowerCase();
    st = { ...st, notes: st.notes.filter((n) => typeof n.by === 'string' && n.by.toLowerCase() === me),
      corrections: Object.fromEntries(Object.entries(st.corrections).map(([k, c]) => { const { note: _n, ...rest } = c; return [k, rest]; })) as CorrectionState };
  }
  const label = d.labels ? await d.labels(roomId).catch(() => null) : null;
  return labelState(st, label ?? ((e: string) => displayName(e)));
}

const STATE_MAX_BODY = 8 * 1024;
/** POST /api/writers/state {roomId, action, ...} -> RoomState (after the change) */
export async function statePOST(req: Request, d: Deps): Promise<Response> {
  if (!sameOrigin(req)) return ERR(403, 'not allowed');
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return ERR(415, 'send JSON');
  if (Number(req.headers.get('content-length') || 0) > STATE_MAX_BODY) return ERR(413, 'too large');
  const text = await req.text().catch(() => '');
  if (text.length > STATE_MAX_BODY) return ERR(413, 'too large');
  let body: unknown;
  try { body = JSON.parse(text); } catch { return ERR(400, 'bad JSON'); }
  const roomId = body && typeof body === 'object' ? (body as { roomId?: unknown }).roomId : undefined;
  if (typeof roomId !== 'string' || !ROOM_ID.test(roomId)) return ERR(400, 'bad room id');
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  if (!(await d.canOpen(v, roomId))) return ERR(404, 'not found');
  const m = await d.manifest(roomId);
  if (!m) return ERR(404, 'not found');
  const chk = validateAction(body, m);
  if (!chk.ok) return ERR(400, chk.error);
  if (chk.a.action !== 'note' && d.canEdit && !(await d.canEdit(v, roomId))) return ERR(403, 'Reviewers can listen, read along and leave notes; the writer makes the choices.');
  const at = new Date((d.now ?? Date.now)()).toISOString();
  if (chk.a.action === 'note') {
    const a = chk.a, id = makeUploadId(d.randomBytes);
    // Read-modify-write guarded by the notes blob's ETag (null = first note, create-only); a concurrent save retries
    // against the fresh list, so two people saving at once both keep their note.
    for (let i = 0; i < 6; i++) {
      if (i) await new Promise((r) => setTimeout(r, 150 * i));
      let cur: { value: unknown; etag: string } | null;
      try { cur = await d.readStateTagged<unknown>(roomId, 'notes'); } catch { return ERR(502, 'could not save, try again'); }
      const next = appendNote(readNotes(cur?.value), a, v.email, at, id);
      if (typeof next === 'string') return ERR(409, next);
      let res: 'ok' | 'conflict';
      try { res = await d.writeStateIf(roomId, 'notes', next, cur ? cur.etag : null); } catch { return ERR(502, 'could not save, try again'); }
      if (res === 'ok') return J(await viewState(roomId, d, v, { ...(await loadState(roomId, d)), notes: next }));
    }
    return ERR(503, 'The room is busy, please save again.');
  }
  // Same guard as notes: answers live together in one document, so two quick saves (or two people) must not overwrite
  // each other. The document being changed is re-read with its ETag on every try.
  const a = chk.a, key = a.action === 'choose_cover' ? 'cover' : a.action === 'confirm_correction' ? 'corrections' : 'requests';
  for (let i = 0; i < 8; i++) {
    if (i) await new Promise((r) => setTimeout(r, 100 * i));
    try {
      const tagged = await d.readStateTagged<unknown>(roomId, key);
      const cur = await loadState(roomId, { ...d, readState: async <T,>(r: string, k: string) => (k === key ? (tagged?.value ?? null) as T | null : d.readState<T>(r, k)) });
      const next = applyAction(cur, a, v.email, at);
      if ((await d.writeStateIf(roomId, key, next.value, tagged ? tagged.etag : null)) === 'ok') return J(await viewState(roomId, d, v, next.state));
    } catch { return ERR(502, 'could not save, try again'); }
  }
  return ERR(503, 'The room is busy, please save again.');
}

/** POST /api/writers/upload multipart {file, title, accept_terms=yes} -> receipt without email */
export async function uploadPOST(req: Request, d: Deps): Promise<Response> {
  if (!sameOrigin(req)) return ERR(403, 'not allowed');
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  if (!(await d.isWriter(v))) return ERR(403, 'Uploads here are by invitation. Submit from your Writer’s Room instead.');
  if (Number(req.headers.get('content-length') || 0) > UPLOAD_MAX_BYTES + 256 * 1024) return ERR(413, WRITER_UPLOAD_TOO_LARGE);
  if (!/^multipart\/form-data\b/i.test(req.headers.get('content-type') ?? '')) return ERR(415, 'send multipart/form-data');
  const form = await req.formData().catch(() => null);
  if (!form) return ERR(400, 'nothing was sent');
  if (form.get('accept_terms') !== 'yes') return ERR(400, 'Please accept the terms first.');
  const rawTitle = form.get('title');
  const title = typeof rawTitle === 'string' ? cleanText(rawTitle).replace(/\s+/g, ' ') : '';
  if (!title || title.length > 200) return ERR(400, 'Give the script a title (up to 200 characters).');
  const file = form.get('file');
  if (!(file instanceof File)) return ERR(400, 'Choose a script file.');
  if (file.size > UPLOAD_MAX_BYTES) return ERR(413, WRITER_UPLOAD_TOO_LARGE);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const filename = cleanText(file.name || '').slice(0, 200) || 'script';
  const chk = checkScript(filename, bytes);
  if (!chk.ok) return ERR(chk.status, chk.error);
  const uploadId = makeUploadId(d.randomBytes);
  const receipt = buildReceipt({ uploadId, title, filename, bytes: bytes.byteLength, sha256: await sha256Hex(bytes), nowMs: (d.now ?? Date.now)(), email: v.email });
  try {
    // source first, receipt last: the inbox lists receipts only, so a half-finished upload never shows
    await d.putFile(inboxSourceKey(uploadId, chk.ext), bytes, CT[chk.ext]);
    await d.putFile(inboxReceiptKey(uploadId), JSON.stringify(receipt, null, 2), 'application/json');
  } catch {
    return ERR(502, 'Could not store the script. Please try again.');
  }
  return J(publicReceipt(receipt));
}

/** GET /api/writers/inbox -> { receipts: Receipt[] } newest first (staff only) */
export async function inboxGET(_req: Request, d: Deps): Promise<Response> {
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  if (!v.staff) return ERR(403, 'staff only');
  const list = (await d.receipts()).filter((r) => r && UPLOAD_ID.test(r.uploadId));
  list.sort((a, b) => (b.received_utc ?? '').localeCompare(a.received_utc ?? ''));
  return J({ receipts: list });
}
