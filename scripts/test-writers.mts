// Tests for the Writer's Room pilot API: media path allowlisting + Range pass-through, state validation and merging,
// CSRF (Origin + JSON), the upload invite gate, byte-level type checks, SHA-256 and the receipt (ET time, no email out),
// and the staff inbox. Synthetic room and viewers; no server, no network, no Blob.
//   node scripts/test-writers.mts
import { listedPaths, emailInAccess, parseScript, activeLineIndex, WRITER_UPLOAD_MAX_BYTES, WRITER_UPLOAD_TOO_LARGE, type RoomManifest, type AccessDoc } from '../lib/writers-core.ts';
import {
  resolveMediaPath, validateAction, applyAction, formatET, makeUploadId, checkScript, sha256Hex, buildReceipt, publicReceipt, sameOrigin, cleanRange,
  mediaGET, stateGET, statePOST, uploadPOST, inboxGET, UPLOAD_ID, appendNote, readNotes, NOTES_CAP, NOTES_FULL, NOTE_MAX_CHARS, type Deps, type Receipt, type RoomState, type Note,
} from '../lib/writers-handlers.ts';
import type { Viewer } from '../lib/session.ts';
import {
  ACCOUNT_ID, PROJECT_ID, DIRECT_UPLOAD_MAX_BYTES, accountKey, emailHash, checkSourceHead, landingRule, roomOpenRule, stepsFor, uploadKey,
  newAccount, reserveProject, writerView, parseUploadPath, sendThrottle, verifyThrottle, calibrationOn, reviewerAuthorized, type Account, type Job,
} from '../lib/writers-accounts.ts';
import { uploadTokenPOST, projectsGET, projectsPOST, accountsGET, accountsPOST, reviewPOST, ensureAccount, accountForEmail, type AccountDeps, type TokenOptions } from '../lib/writers-account-handlers.ts';
import { signUpCore, verifyCore, type SignupDeps } from '../lib/writers-signup-core.ts';
import { workerPOST, writerKey, roomObjectPath, advanceProject, claimJob, retainParts, WORKER_STEPS, MAX_ATTEMPTS, type WorkerDeps } from '../lib/writers-worker.ts';
import { JOB_LABEL, JOB_STATUSES, STEP_IDS } from '../lib/writers-accounts.ts';
import { validateDirection, parseDirectInput, directSchema, bannedVoice, DEFAULT_VOICE, DEFAULT_NARRATOR, type StoredDirection, type DirectInput } from '../lib/writers-direction.ts';
import { homeFor } from '../lib/home.ts';
import { readFileSync } from 'node:fs';
import { writersEntry, landingFlagOn, previewParam, afterJoin, JOIN_LANDING } from '../lib/writers-landing-core.ts';
import { sanitizeClientEvent, serverEvent, sidFromCookieHeader, eventKey, makeThrottle, EVENT_MAX_BYTES } from '../lib/writers-events-core.ts';
import { safeNext } from '../lib/safe-next.ts';
import { bumpVersion, cmpVersion, manifestVariant, nextRevisionVersion, revisionsOf, rollbackTarget, roomVersionLabel, type Revisions } from '../lib/writers-revisions.ts';
import { revisionObjectPath } from '../lib/writers-worker.ts';

let ok = true, n = 0;
const check = (c: boolean, what: string) => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); ok &&= c; };

const ROOM = 'abc123def456';
const ref = (path: string, type = 'audio/mp4') => ({ path, type });
const M: RoomManifest = {
  schema: 'writers.room/1', roomId: ROOM, title: 'T', kind: 'stage play', pages: 90, received_et: '', receipt_sha256: '', generated_at: '', tier: 'page',
  summary: '', setting: '', acts: [], scenes: [],
  characters: [{ id: 'c1', name: 'A', note: '', lines: 3, voice: 'v', sample: ref('voices/a.m4a') }],
  read: { title: 'r', duration_s: 10, narration: true, full: ref('read/full.m4a'), chapters: [{ scene: 1, media: ref('read/s01.m4a') }] },
  foley: [{ scene: 1, version: 'v1', media: ref('foley/s01.m4a'), note: '' }],
  covers: [{ id: 'cv1', label: 'One', media: ref('covers/cv1.png', 'image/png'), thumb: ref('covers/cv1_t.webp', 'image/webp') }, { id: 'cv2', label: 'Two', media: ref('covers/cv2.png', 'image/png') }],
  corrections: [{ line: 42, scene: 1, who: ['A'], script: 'x', read_as: 'y', why: 'z', writer_to_confirm: true }],
  press: [], copilot: [],
};

// ---------------------------------------------------------------- pure: allowlist
const lp = listedPaths(M);
check(lp.size === 7 && lp.has('covers/cv1_t.webp') && lp.has('read/s01.m4a'), 'listedPaths: every manifest media ref (7)');
// read.script (read-along) is optional: an older manifest without it still lists exactly its 7 paths (above)
const MS = { ...M, read: { ...M.read, script: ref('read/script.json', 'application/json') } } as RoomManifest;
const lps = listedPaths(MS);
check(lps.size === 8 && lps.get('read/script.json')?.type === 'application/json', 'listedPaths: read.script listed when present (8)');
check(resolveMediaPath(MS, 'read/script.json')?.key === `writers/rooms/${ROOM}/media/read/script.json` && resolveMediaPath(M, 'read/script.json') === null, 'read.script: served only when the manifest lists it');
check(listedPaths({ ...M, read: { ...M.read, script: undefined } } as RoomManifest).size === 7, 'listedPaths: read.script undefined -> ignored');

// ---------------------------------------------------------------- pure: read-along finder + script parsing
const st = [0.4, 3.43, 21.18, 27.57, 27.57, 30.12];
check(activeLineIndex([], 5) === -1 && activeLineIndex(st, NaN) === -1 && activeLineIndex(st, Infinity) === -1, 'activeLineIndex: empty / NaN / Infinity -> -1');
check(activeLineIndex(st, 0) === -1 && activeLineIndex(st, 0.39) === -1, 'activeLineIndex: before the first line -> -1');
check(activeLineIndex(st, 0.4) === 0 && activeLineIndex(st, 21.18) === 2, 'activeLineIndex: exactly on a start -> that line');
check(activeLineIndex(st, 20.9) === 1, 'activeLineIndex: in the gap between lines -> holds the previous line');
check(activeLineIndex(st, 27.57) === 4 && activeLineIndex(st, 28) === 4, 'activeLineIndex: equal starts -> the last of them');
check(activeLineIndex(st, 9999) === 5 && activeLineIndex([7], 7) === 0 && activeLineIndex([7], 6.99) === -1, 'activeLineIndex: after the last / single line');
const many = Array.from({ length: 1032 }, (_, k) => k * 4.79);
check(many.every((t, k) => activeLineIndex(many, t + 0.01) === k && activeLineIndex(many, t - 0.01) === k - 1), 'activeLineIndex: matches a linear scan on 1,032 lines');
check(parseScript(null) === null && parseScript({ schema: 'writers.script/2', lines: [] }) === null && parseScript({ schema: 'writers.script/1', lines: [] }) === null, 'parseScript: wrong schema / no lines -> null');
const ps = parseScript({
  schema: 'writers.script/1',
  characters: [{ id: 'a', name: 'Ann', color: '#7cc4ff' }, { id: 'b', name: 'Bo', color: 'red' }, { name: 'no id' }],
  lines: [
    { i: 2, scene: 1, kind: 'line', who: ['a'], text: 'Second', start: 5, end: 6 },
    { i: 1, scene: 1, kind: 'heading', who: ['narrator'], text: 'Act One. Scene One.', start: 0.4, end: 2 },
    { i: 3, scene: 1, kind: 'line', who: ['b', 7], text: 'Do what ,Barb?', start: 7, end: 8, read_as: 'Do what, Barb?' },
    { i: 4, scene: 1, kind: 'line', who: ['a'], text: 'Same', start: 9, end: 10, read_as: 'Same' },
    { i: 5, text: '  ', start: 11 }, { i: 6, text: 'bad time', start: 'x' }, 'junk',
  ],
});
check(!!ps && ps.lines.length === 4 && ps.lines.map((l) => l.i).join() === '1,2,3,4', 'parseScript: bad rows dropped, rows sorted by start');
check(!!ps && ps.characters.length === 2 && ps.characters[1].color === '#a9aeb8' && ps.lines[2].who.join() === 'b', 'parseScript: bad colour -> neutral, non-string ids dropped');
check(!!ps && ps.lines[2].read_as === 'Do what, Barb?' && ps.lines[2].text === 'Do what ,Barb?' && !('read_as' in ps.lines[3]), "parseScript: writer's text kept, read_as only when it differs");

check(resolveMediaPath(M, 'covers/cv1.png')?.key === `writers/rooms/${ROOM}/media/covers/cv1.png` && resolveMediaPath(M, 'covers/cv1.png')?.type === 'image/png', 'listed path -> media key + manifest type');
check(resolveMediaPath(M, 'covers/cv9.png') === null, 'unlisted path -> null');
check(resolveMediaPath(M, '../manifest.json') === null && resolveMediaPath(M, '/covers/cv1.png') === null && resolveMediaPath(M, '') === null, 'traversal / absolute / empty -> null');
const evil = { ...M, covers: [{ id: 'e', label: 'e', media: ref('../state/cover.json', 'application/json') }] } as RoomManifest;
check(resolveMediaPath(evil, '../state/cover.json') === null, 'a traversal path in a bad manifest still refused');
const A: AccessDoc = { schema: 'writers.access/1', rooms: [{ roomId: ROOM, emails: ['Writer@Example.com'] }] };
check(emailInAccess(A, 'writer@example.com') && !emailInAccess(A, '') && !emailInAccess(A, 'x@example.com'), 'emailInAccess: case-insensitive, empty never matches');
check(cleanRange('bytes=0-99') === 'bytes=0-99' && cleanRange('bytes=0-1,5-9') === null && cleanRange('junk') === null, 'cleanRange: single range only');

// ---------------------------------------------------------------- pure: state validation
check(validateAction({ action: 'choose_cover', coverId: 'cv2' }, M).ok, 'choose_cover: known cover ok');
check(!validateAction({ action: 'choose_cover', coverId: 'cv9' }, M).ok, 'choose_cover: unknown cover refused');
check(validateAction({ action: 'confirm_correction', line: 42, decision: 'ok' }, M).ok, 'confirm_correction: listed line ok');
check(!validateAction({ action: 'confirm_correction', line: 41, decision: 'ok' }, M).ok, 'confirm_correction: unlisted line refused');
check(!validateAction({ action: 'confirm_correction', line: '42', decision: 'ok' }, M).ok, 'confirm_correction: string line refused');
check(!validateAction({ action: 'confirm_correction', line: 42, decision: 'maybe' }, M).ok, 'confirm_correction: bad decision refused');
check(!validateAction({ action: 'confirm_correction', line: 42, decision: 'change', note: 'x'.repeat(501) }, M).ok, 'confirm_correction: 501-char note refused');
const v500 = validateAction({ action: 'confirm_correction', line: 42, decision: 'change', note: ' ' + 'x'.repeat(500) + '\u0007 ' }, M);
check(v500.ok && v500.a.action === 'confirm_correction' && v500.a.note?.length === 500, 'confirm_correction: 500-char note ok (trimmed, control chars stripped)');
check(!validateAction({ action: 'confirm_correction', line: 42, decision: 'ok', note: 5 }, M).ok, 'confirm_correction: non-text note refused');
check(validateAction({ action: 'request', item: 'listening_room' }, M).ok && !validateAction({ action: 'request', item: 'buy_everything' }, M).ok, 'request: allowlisted items only');
check(!validateAction({ action: 'delete_room' }, M).ok && !validateAction(null, M).ok && !validateAction([], M).ok, 'unknown action / non-object refused');

const S0: RoomState = { cover: null, corrections: {}, requests: [], notes: [] };
const s1 = applyAction(S0, { action: 'confirm_correction', line: 42, decision: 'ok' }, 'w@x.com', 't1').state;
const s2 = applyAction({ ...s1, corrections: { ...s1.corrections, '7': { decision: 'ok', by: 'o', at: 't0' } } }, { action: 'confirm_correction', line: 42, decision: 'change', note: 'n' }, 'w@x.com', 't2').state;
check(s2.corrections['42'].decision === 'change' && s2.corrections['42'].note === 'n' && s2.corrections['7']?.by === 'o', 'corrections merge: line replaced, other lines kept');
const r1 = applyAction(S0, { action: 'request', item: 'foley_all' }, 'a', 't1').state;
const r2 = applyAction(r1, { action: 'request', item: 'foley_all' }, 'b', 't2').state;
check(r2.requests.length === 1 && r2.requests[0].by === 'a', 'requests: deduplicated per item, first ask kept');

// ---------------------------------------------------------------- pure: receipt
check(formatET(Date.parse('2026-12-12T05:30:00Z')) === '2026-12-12 00:30 ET', 'formatET: December (EST, UTC-5), midnight hour is 00');
check(formatET(Date.parse('2026-07-04T16:05:00Z')) === '2026-07-04 12:05 ET', 'formatET: July (EDT, UTC-4)');
const id = makeUploadId();
check(UPLOAD_ID.test(id) && makeUploadId() !== id, 'uploadId: 16 lowercase letters/digits, random');
let calls = 0;
const biased = makeUploadId((k) => { calls++; return calls === 1 ? new Uint8Array(k).fill(253) : new Uint8Array(k).fill(0); });
check(biased === 'a'.repeat(16) && calls === 2, 'uploadId: bytes >= 252 rejected (no modulo bias)');
const enc = (s: string) => new TextEncoder().encode(s);
check(checkScript('play.PDF', enc('%PDF-1.7\n...')).ok, 'checkScript: PDF magic ok (extension case-insensitive)');
check(!checkScript('play.pdf', enc('<html>')).ok, 'checkScript: fake PDF refused');
check(checkScript('play.fdx', enc('﻿<?xml version="1.0"?><FinalDraft>')).ok && !checkScript('play.fdx', enc('%PDF-')).ok, 'checkScript: fdx must be XML');
check(checkScript('play.fountain', enc('INT. HOUSE - DAY\n\nBOB\nHi.')).ok, 'checkScript: fountain text ok');
check(!checkScript('play.fountain', new Uint8Array([73, 0, 78])).ok && !checkScript('play.fountain', new Uint8Array([0xff, 0xfe, 0x41])).ok, 'checkScript: fountain with NUL / invalid UTF-8 refused');
check(!checkScript('play.docx', enc('PK')).ok && !checkScript('play', enc('%PDF-')).ok, 'checkScript: other types refused');
check(!checkScript('play.pdf', new Uint8Array()).ok, 'checkScript: empty refused');
check((await sha256Hex(enc('abc'))) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'sha256Hex: known vector');
const rc = buildReceipt({ uploadId: id, title: 'Pass', filename: 'p.pdf', bytes: 3, sha256: 'h', nowMs: Date.parse('2026-12-12T17:00:00Z'), email: 'w@x.com' });
check(rc.status === 'queued' && rc.terms_version === 'pilot-2026-12' && rc.received_utc === '2026-12-12T17:00:00.000Z' && rc.received_et === '2026-12-12 12:00 ET', 'buildReceipt: fields');
check(!('email' in publicReceipt(rc)) && rc.email === 'w@x.com', 'publicReceipt: email stripped (stored receipt keeps it)');

// ---------------------------------------------------------------- handlers with injected I/O
const viewer = (email: string, staff = false): Viewer => ({ userId: 'u-' + email, email, staff: staff ? { role: 'operator', name: 'S' } : null, memberships: [], networks: [] });
const writer = viewer('writer@example.com'), stranger = viewer('x@example.com'), staff = viewer('s@genovus.io', true);
let store: Record<string, unknown> = {};
// ETag-guarded state (notes): a version per key; `raceOnce` makes the next guarded write lose to a concurrent one.
let tags: Record<string, number> = {};
let raceOnce: (() => void) | null = null;
let guardedWrites = 0;
const files: Record<string, { body: Uint8Array | string; ct: string }> = {};
let lastRange: string | null = null;
const deps = (v: Viewer | null): Deps => ({
  viewer: async () => v,
  canOpen: async (vv, r) => r === ROOM && (vv.staff !== null || emailInAccess(A, vv.email)),
  isWriter: async (vv) => vv.staff !== null || emailInAccess(A, vv.email),
  manifest: async (r) => (r === ROOM ? M : null),
  blob: async (key, range) => {
    lastRange = range;
    if (!key.endsWith('covers/cv1.png')) return null;
    const h = new Headers({ 'content-length': range ? '10' : '100', 'x-blob-url': 'https://secret.private.blob.vercel-storage.com/x' });
    if (range) h.set('content-range', 'bytes 0-9/100');
    return { statusCode: 200, stream: new Response('0123456789').body, headers: h };
  },
  readState: async <T,>(_r: string, k: string) => (store[k] ?? null) as T | null,
  writeState: async (_r, k, val) => { store[k] = JSON.parse(JSON.stringify(val)); tags[k] = (tags[k] ?? 0) + 1; },
  readStateTagged: async <T,>(_r: string, k: string) => (k in store ? { value: store[k] as T, etag: `e${tags[k] ?? 0}` } : null),
  writeStateIf: async (_r, k, val, etag) => {
    guardedWrites++;
    if (raceOnce) { const f = raceOnce; raceOnce = null; f(); }
    const cur = k in store ? `e${tags[k] ?? 0}` : null;
    if (cur !== etag) return 'conflict';
    store[k] = JSON.parse(JSON.stringify(val)); tags[k] = (tags[k] ?? 0) + 1;
    return 'ok';
  },
  putFile: async (key, body, ct) => { if (files[key]) throw new Error('exists'); files[key] = { body, ct }; },
  receipts: async () => Object.entries(files).filter(([k]) => k.endsWith('/receipt.json')).map(([, f]) => JSON.parse(String(f.body)) as Receipt),
  now: () => Date.parse('2026-12-12T15:04:00Z'),
});
const U = (p: string, q: string) => `https://genovus.io/api/writers/${p}?${q}`;

// media
check((await mediaGET(new Request(U('media', `r=${ROOM}&f=covers/cv1.png`)), deps(null))).status === 401, 'media: signed out -> 401');
check((await mediaGET(new Request(U('media', `r=${ROOM}&f=covers/cv1.png`)), deps(stranger))).status === 404, 'media: not in room -> 404');
check((await mediaGET(new Request(U('media', `r=${ROOM}&f=covers/cv9.png`)), deps(writer))).status === 404, 'media: unlisted path -> 404');
check((await mediaGET(new Request(U('media', `r=BAD&f=covers/cv1.png`)), deps(staff))).status === 404, 'media: bad room id -> 404');
const full = await mediaGET(new Request(U('media', `r=${ROOM}&f=covers/cv1.png`)), deps(writer));
check(full.status === 200 && full.headers.get('content-type') === 'image/png' && full.headers.get('cache-control') === 'private, no-store' && full.headers.get('accept-ranges') === 'bytes' && lastRange === null, 'media: 200, manifest content-type, private no-store, accept-ranges');
check(full.headers.get('x-blob-url') === null && !(await full.text()).includes('blob.vercel-storage'), 'media: blob URL never exposed');
const part = await mediaGET(new Request(U('media', `r=${ROOM}&f=covers/cv1.png`), { headers: { range: 'bytes=0-9' } }), deps(writer));
check(part.status === 206 && part.headers.get('content-range') === 'bytes 0-9/100' && part.headers.get('content-length') === '10' && lastRange === 'bytes=0-9', 'media: Range passed through -> 206 + Content-Range');
await mediaGET(new Request(U('media', `r=${ROOM}&f=covers/cv1.png`), { headers: { range: 'bytes=0-1,4-5' } }), deps(writer));
check(lastRange === null, 'media: multi-range not forwarded');
check((await mediaGET(new Request(U('media', `r=${ROOM}&f=read/full.m4a`)), deps(writer))).status === 404, 'media: listed but missing in Blob -> 404');

// state
const post = (v: Viewer | null, body: unknown, h: Record<string, string> = {}) => statePOST(new Request(U('state', ''), {
  method: 'POST', headers: { origin: 'https://genovus.io', 'content-type': 'application/json', ...h }, body: typeof body === 'string' ? body : JSON.stringify(body),
}), deps(v));
check((await post(writer, { roomId: ROOM, action: 'choose_cover', coverId: 'cv1' }, { origin: 'https://evil.example' })).status === 403, 'state POST: foreign Origin -> 403');
const noOrigin = await statePOST(new Request(U('state', ''), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roomId: ROOM, action: 'choose_cover', coverId: 'cv1' }) }), deps(writer));
check(noOrigin.status === 403, 'state POST: missing Origin -> 403');
check((await post(writer, { roomId: ROOM, action: 'choose_cover', coverId: 'cv1' }, { 'content-type': 'text/plain' })).status === 415, 'state POST: non-JSON content-type -> 415');
check((await post(writer, '{bad')).status === 400, 'state POST: bad JSON -> 400');
check((await post(null, { roomId: ROOM, action: 'choose_cover', coverId: 'cv1' })).status === 401, 'state POST: signed out -> 401');
check((await post(stranger, { roomId: ROOM, action: 'choose_cover', coverId: 'cv1' })).status === 404, 'state POST: not in room -> 404');
check((await post(writer, { roomId: ROOM, action: 'choose_cover', coverId: 'nope' })).status === 400 && store.cover === undefined, 'state POST: unknown cover -> 400, nothing stored');
check((await post(writer, { roomId: ROOM, action: 'confirm_correction', line: 42, decision: 'change', note: 'y'.repeat(600) })).status === 400, 'state POST: long note -> 400');
check((await post(writer, { roomId: ROOM, action: 'choose_cover', coverId: 'x'.repeat(9000) })).status === 413, 'state POST: oversized body -> 413');
const pc = await post(writer, { roomId: ROOM, action: 'choose_cover', coverId: 'cv2' });
const pcj = await pc.json() as RoomState;
check(pc.status === 200 && pcj.cover?.coverId === 'cv2' && pcj.cover.by === 'writer@example.com' && pcj.cover.at === '2026-12-12T15:04:00.000Z' && (store.cover as { coverId: string }).coverId === 'cv2', 'state POST: choose_cover stored {coverId, by, at}, returns full state');
await post(writer, { roomId: ROOM, action: 'confirm_correction', line: 42, decision: 'change', note: 'Read it as "gonna"' });
await post(staff, { roomId: ROOM, action: 'request', item: 'request_teaser' });
const dup = await (await post(writer, { roomId: ROOM, action: 'request', item: 'request_teaser' })).json() as RoomState;
check(dup.requests.length === 1 && dup.requests[0].by === 's@genovus.io', 'state POST: duplicate request ignored');
const g = await stateGET(new Request(U('state', `r=${ROOM}`)), deps(writer));
const gj = await g.json() as RoomState;
check(g.status === 200 && gj.cover?.coverId === 'cv2' && gj.corrections['42']?.note === 'Read it as "gonna"' && gj.requests[0].item === 'request_teaser', 'state GET: {cover, corrections, requests}');
check((await stateGET(new Request(U('state', `r=${ROOM}`)), deps(stranger))).status === 404 && (await stateGET(new Request(U('state', `r=${ROOM}`)), deps(null))).status === 401, 'state GET: stranger 404, signed out 401');
store = {};
const empty = await (await stateGET(new Request(U('state', `r=${ROOM}`)), deps(writer))).json() as RoomState;
check(empty.cover === null && JSON.stringify(empty.corrections) === '{}' && Array.isArray(empty.requests) && empty.requests.length === 0 && Array.isArray(empty.notes) && empty.notes.length === 0, 'state GET: defaults null / {} / [] / notes []');

// notes to the studio
const MSC = { ...M, scenes: [{ n: 1, act: 1, title: 'Kitchen', start_s: 0, end_s: 10, lines: 4 }, { n: 3, act: 1, title: 'Porch', start_s: 10, end_s: 20, lines: 2 }] } as RoomManifest;
const vn = validateAction({ action: 'note', text: '  Love \u0007Barb.  ', id: 'mine', by: 'x', at: 'y' }, M);
check(vn.ok && vn.a.action === 'note' && vn.a.text === 'Love Barb.' && !('scene' in vn.a) && !('id' in vn.a) && !('by' in vn.a), 'note: valid (trimmed, control chars stripped, client id/by/at ignored)');
check(!validateAction({ action: 'note', text: '' }, M).ok && !validateAction({ action: 'note', text: ' \n\t ' }, M).ok && !validateAction({ action: 'note' }, M).ok, 'note: empty / whitespace / missing refused');
check(!validateAction({ action: 'note', text: 5 }, M).ok && !validateAction({ action: 'note', text: ['a'] }, M).ok, 'note: non-text refused');
const v1000 = validateAction({ action: 'note', text: 'x'.repeat(NOTE_MAX_CHARS) }, M);
check(NOTE_MAX_CHARS === 1000 && v1000.ok && !validateAction({ action: 'note', text: 'x'.repeat(1001) }, M).ok, 'note: 1000 chars ok, 1001 refused');
const vs = validateAction({ action: 'note', text: 'Scene note', scene: 3 }, MSC);
check(vs.ok && vs.a.action === 'note' && vs.a.scene === 3, 'note: scene listed in the manifest ok');
check(!validateAction({ action: 'note', text: 'n', scene: 2 }, MSC).ok && !validateAction({ action: 'note', text: 'n', scene: '3' }, MSC).ok && !validateAction({ action: 'note', text: 'n', scene: 1.5 }, MSC).ok && !validateAction({ action: 'note', text: 'n', scene: 1 }, M).ok, 'note: unknown / string / fractional scene refused (no scenes = none allowed)');
const vnull = validateAction({ action: 'note', text: 'n', scene: null }, MSC);
check(vnull.ok && vnull.a.action === 'note' && !('scene' in vnull.a), 'note: scene null = no scene');
const l1 = appendNote([], { text: 'a' }, 'w', 't1', 'id1') as Note[];
const l2 = appendNote(l1, { text: 'b', scene: 3 }, 'w', 't2', 'id2') as Note[];
check(l1.length === 1 && l2.length === 2 && l2[0] === l1[0] && l2[1].scene === 3 && l2[1].id === 'id2' && !('scene' in l2[0]), 'appendNote: appends, earlier notes untouched');
const full200 = Array.from({ length: NOTES_CAP }, (_, k) => ({ id: `n${k}`, text: 't', by: 'w', at: 'a' }));
check(NOTES_CAP === 200 && appendNote(full200, { text: 'x' }, 'w', 't', 'z') === NOTES_FULL && appendNote(full200.slice(1), { text: 'x' }, 'w', 't', 'z').length === 200, 'appendNote: 200 is the cap, 201st refused');
check(readNotes(null).length === 0 && readNotes([{ id: 'a', text: 't', at: 'x', by: 'w' }, { id: 1, text: 't', at: 'x' }, 'junk', null]).length === 1, 'readNotes: malformed entries dropped');

store = {}; tags = {};
check((await post(writer, { roomId: ROOM, action: 'note', text: 'hi' }, { origin: 'https://evil.example' })).status === 403 && store.notes === undefined, 'note POST: foreign Origin -> 403 (same CSRF gate as request)');
check((await statePOST(new Request(U('state', ''), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roomId: ROOM, action: 'note', text: 'hi' }) }), deps(writer))).status === 403, 'note POST: missing Origin -> 403');
check((await post(writer, { roomId: ROOM, action: 'note', text: 'hi' }, { 'content-type': 'text/plain' })).status === 415, 'note POST: non-JSON -> 415');
check((await post(null, { roomId: ROOM, action: 'note', text: 'hi' })).status === 401 && (await post(stranger, { roomId: ROOM, action: 'note', text: 'hi' })).status === 404 && store.notes === undefined, 'note POST: signed out 401, not in room 404, nothing stored');
check((await post(writer, { roomId: ROOM, action: 'note', text: '   ' })).status === 400 && (await post(writer, { roomId: ROOM, action: 'note', text: 'y'.repeat(1001) })).status === 400 && (await post(writer, { roomId: ROOM, action: 'note', text: 'hi', scene: 1 })).status === 400 && store.notes === undefined, 'note POST: empty / too long / unknown scene -> 400, nothing stored');
const n1 = await post(writer, { roomId: ROOM, action: 'note', text: 'First thought', id: 'forged', by: 'boss@x.com' });
const n1j = await n1.json() as RoomState;
check(n1.status === 200 && n1j.notes.length === 1 && n1j.notes[0].text === 'First thought' && n1j.notes[0].by === 'writer@example.com' && n1j.notes[0].at === '2026-12-12T15:04:00.000Z' && /^[a-z0-9]{16}$/.test(n1j.notes[0].id) && n1j.notes[0].id !== 'forged', 'note POST: saved {id, text, by, at}; server id/by, client values ignored');
check(Array.isArray(n1j.requests) && n1j.cover === null && (store.notes as Note[]).length === 1, 'note POST: returns full state, stored under notes');
const firstNote = JSON.stringify((store.notes as Note[])[0]);
const n2 = await (await post(staff, { roomId: ROOM, action: 'note', text: 'Staff reply' })).json() as RoomState;
check(n2.notes.length === 2 && JSON.stringify(n2.notes[0]) === firstNote && n2.notes[1].by === 's@genovus.io' && n2.notes[0].id !== n2.notes[1].id, 'note POST: append-only (first note unchanged), staff may write too');
guardedWrites = 0;
raceOnce = () => { store.notes = [...(store.notes as Note[]), { id: 'concurrent', text: 'Saved at the same moment', by: 'other@x.com', at: 't' }]; tags.notes = (tags.notes ?? 0) + 1; };
const n3 = await (await post(writer, { roomId: ROOM, action: 'note', text: 'Racing note' })).json() as RoomState;
check(guardedWrites === 2 && n3.notes.length === 4 && n3.notes[2].id === 'concurrent' && n3.notes[3].text === 'Racing note', 'note POST: concurrent save -> ETag conflict, retried, both notes kept');
const gn = await (await stateGET(new Request(U('state', `r=${ROOM}`)), deps(writer))).json() as RoomState;
check(gn.notes.length === 4 && gn.notes[0].text === 'First thought', 'state GET: notes listed oldest first as stored');
store.notes = full200; tags.notes = 9;
const capRes = await post(writer, { roomId: ROOM, action: 'note', text: 'one too many' });
check(capRes.status === 409 && (await capRes.json() as { error: string }).error === NOTES_FULL && (store.notes as Note[]).length === 200, 'note POST: at 200 notes -> 409 with a clear message, list unchanged');
store = {}; tags = {};

// upload
const up = (v: Viewer | null, fields: Record<string, string | File>, h: Record<string, string> = { origin: 'https://genovus.io' }) => {
  const fd = new FormData();
  for (const [k, val] of Object.entries(fields)) fd.append(k, val);
  return uploadPOST(new Request(U('upload', ''), { method: 'POST', headers: h, body: fd }), deps(v));
};
const pdf = () => new File([enc('%PDF-1.7\nhello')], 'Pass the Matzo.pdf', { type: 'application/pdf' });
check((await up(writer, { file: pdf(), title: 'P', accept_terms: 'yes' }, {})).status === 403, 'upload: missing Origin -> 403');
check((await up(null, { file: pdf(), title: 'P', accept_terms: 'yes' })).status === 401, 'upload: signed out -> 401');
check((await up(stranger, { file: pdf(), title: 'P', accept_terms: 'yes' })).status === 403, 'upload: not invited -> 403');
check((await up(writer, { file: pdf(), title: 'P' })).status === 400, 'upload: terms not accepted -> 400');
check((await up(writer, { file: pdf(), title: '   ', accept_terms: 'yes' })).status === 400, 'upload: empty title -> 400');
check((await up(writer, { title: 'P', accept_terms: 'yes' })).status === 400, 'upload: no file -> 400');
check((await up(writer, { file: new File([enc('<html>')], 'x.pdf'), title: 'P', accept_terms: 'yes' })).status === 415, 'upload: fake PDF -> 415');
const big = new Uint8Array(WRITER_UPLOAD_MAX_BYTES + 1); big.set(enc('%PDF-1.7 '));
const bigRes = await up(writer, { file: new File([big], 'big.pdf'), title: 'Big', accept_terms: 'yes' });
check(WRITER_UPLOAD_MAX_BYTES === 4 * 1024 * 1024 && bigRes.status === 413 && (await bigRes.json() as { error: string }).error === WRITER_UPLOAD_TOO_LARGE, 'upload: over 4 MB -> 413 with the plain-words message');
const edge = new Uint8Array(WRITER_UPLOAD_MAX_BYTES); edge.set(enc('%PDF-1.7 '));
check(checkScript('edge.pdf', edge).ok && !checkScript('edge.pdf', big).ok, 'checkScript: exactly 4 MB ok, 4 MB + 1 byte refused');
check(WRITER_UPLOAD_TOO_LARGE === 'Scripts up to 4 MB for now. Export as PDF without images, or send Final Draft (.fdx) or Fountain.', 'upload: 413 message text');
check(Object.keys(files).length === 0, 'upload: nothing stored on refusals');
const ok1 = await up(writer, { file: pdf(), title: '  Pass the  Matzo ', accept_terms: 'yes' });
const r1j = await ok1.json() as Record<string, unknown>;
const srcKey = `writers/inbox/${r1j.uploadId}/source.pdf`, rcKey = `writers/inbox/${r1j.uploadId}/receipt.json`;
check(ok1.status === 200 && UPLOAD_ID.test(String(r1j.uploadId)) && r1j.title === 'Pass the Matzo' && r1j.original_filename === 'Pass the Matzo.pdf' && r1j.bytes === 14, 'upload: ok, title normalized, receipt fields');
check(r1j.sha256 === (await sha256Hex(enc('%PDF-1.7\nhello'))) && r1j.received_et === '2026-12-12 10:04 ET' && r1j.status === 'queued' && r1j.terms_version === 'pilot-2026-12', 'upload: server-side sha256, ET time, queued, terms version');
check(!('email' in r1j), 'upload: response has no email');
check(files[srcKey]?.ct === 'application/pdf' && JSON.parse(String(files[rcKey]?.body)).email === 'writer@example.com', 'upload: source.<ext> + receipt.json (with email) stored');
await up(staff, { file: new File([enc('INT. A\n')], 'b.fountain'), title: 'B', accept_terms: 'yes' });

// inbox
let later = Date.parse('2026-12-12T15:04:00Z');
const dLater = { ...deps(staff), now: () => (later += 60_000) };
await uploadPOST(new Request(U('upload', ''), { method: 'POST', headers: { origin: 'https://genovus.io' }, body: (() => { const f = new FormData(); f.append('file', pdf()); f.append('title', 'Newest'); f.append('accept_terms', 'yes'); return f; })() }), dLater);
check((await inboxGET(new Request(U('inbox', '')), deps(writer))).status === 403 && (await inboxGET(new Request(U('inbox', '')), deps(null))).status === 401, 'inbox: writer 403, signed out 401');
const ib = await (await inboxGET(new Request(U('inbox', '')), deps(staff))).json() as { receipts: Receipt[] };
check(ib.receipts.length === 3 && ib.receipts[0].title === 'Newest' && typeof ib.receipts[0].email === 'string', 'inbox: staff sees all receipts newest first, with email');

// CSRF helper
check(sameOrigin(new Request('http://localhost:3000/x', { headers: { origin: 'http://localhost:3000' } })) && !sameOrigin(new Request('http://localhost:3000/x', { headers: { origin: 'null' } })), 'sameOrigin: same host ok, "null" refused');


// ================================================================ self-serve accounts (Tier 1, isolation, move, release)
// In-memory Blob with ETags: create-only and ifMatch behave like Vercel Blob (allowOverwrite:false / ifMatch).
const blob = new Map<string, { body: string; etag: string }>();
// living rooms: room documents (manifest.json / manifest.next.json / manifest.v<x>.json) by `<roomId>/<name>`
const roomDocs = new Map<string, string>();
const droppedDocs: string[] = [];
const REVIEW_OK = 'writers/reviews/roomforgamma001/REVIEW.json', REVIEW_OK2 = 'writers/reviews/roomforgamma001/v2/REVIEW.json';
let reviewerToken: string | undefined = undefined;
let calibration = true;
let etagN = 0;
const uploads = new Map<string, Uint8Array>();
const jobs: Job[] = [];
const tracked: { event: string; sid: string | null }[] = [];
const tokens: TokenOptions[] = [];
let clock = Date.parse('2026-12-12T18:00:00Z');
const rnd = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const ad = (v: Viewer | null, over: Partial<AccountDeps> = {}): AccountDeps => ({
  viewer: async () => v,
  readEmail: async (h) => { const b = blob.get(`writers/emails/${h}.json`); return b ? JSON.parse(b.body).accountId : null; },
  claimEmail: async (h, id) => { const k = `writers/emails/${h}.json`; if (blob.has(k)) return false; blob.set(k, { body: JSON.stringify({ accountId: id }), etag: `e${++etagN}` }); return true; },
  dropEmail: async (h) => { blob.delete(`writers/emails/${h}.json`); },
  readAccount: async (id) => { const b = blob.get(accountKey(id)); return b ? { value: JSON.parse(b.body) as Account, etag: b.etag } : null; },
  writeAccount: async (a, etag) => {
    const k = accountKey(a.accountId), cur = blob.get(k);
    if (etag === null ? !!cur : !cur || cur.etag !== etag) return 'conflict';
    blob.set(k, { body: JSON.stringify(a), etag: `e${++etagN}` }); return 'ok';
  },
  listAccounts: async () => [...blob.entries()].filter(([k]) => k.startsWith('writers/accounts/')).map(([, b]) => JSON.parse(b.body) as Account),
  issueToken: async (_req, _body, opts) => { tokens.push(opts); return { type: 'blob.generate-client-token', clientToken: `tok-${tokens.length}` }; },
  inspectUpload: async (pn) => { const u = uploads.get(pn); return u ? { bytes: u.byteLength, sha256: await sha256Hex(u), head: u.subarray(0, 4096) } : null; },
  deleteUpload: async (pn) => { uploads.delete(pn); },
  putJob: async (j) => { jobs.push(j); },
  roomExists: async (r) => r === ROOM || r === 'roomforbeta0001' || r === 'roomforgamma001',
  readRoomDoc: async (r, name) => roomDocs.get(`${r}/${name}`) ?? null,
  putRoomDoc: async (r, name, text) => { roomDocs.set(`${r}/${name}`, text); },
  dropRoomDoc: async (r, name) => { droppedDocs.push(`${r}/${name}`); roomDocs.delete(`${r}/${name}`); },
  reviewExists: async (ref) => ref === REVIEW_OK || ref === REVIEW_OK2,
  reviewerToken: () => reviewerToken,
  calibration: () => calibration,
  now: () => clock,
  randomBytes: rnd,
  track: async (event, sid) => { tracked.push({ event, sid }); },
  ...over,
});
const W = 'https://genovus.io/api/writers/';
const jpost = (path: string, body: unknown, v: Viewer | null, d: (v: Viewer | null) => AccountDeps = ad, h: Record<string, string> = {}) =>
  new Request(W + path, { method: 'POST', headers: { origin: 'https://genovus.io', 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });
const tokenReq = (v: Viewer | null, pathname: string, intent: Record<string, unknown> = { title: 'The Long Rehearsal', format: 'feature', accept_terms: 'yes', name: 'rehearsal.pdf' }, h: Record<string, string> = {}) =>
  uploadTokenPOST(jpost('upload-token', { type: 'blob.generate-client-token', payload: { pathname, multipart: false, clientPayload: JSON.stringify(intent) } }, v, ad, h), ad(v));
const fin = (v: Viewer | null, projectId: string, action = 'finalize') => projectsPOST(jpost('projects', { action, projectId }, v), ad(v));

// a self-serve writer: no staff, no agency, no network (all fake addresses)
const alice = viewer('alice.writer@example.test'), bob = viewer('bob.writer@example.test');
const aliceAcct = await ensureAccount(alice.email, ad(alice));
const aid = aliceAcct!.value.accountId;
check(!!aliceAcct && ACCOUNT_ID.test(aid) && aliceAcct.value.plan === 'tier1' && aliceAcct.value.quota === 3 && aliceAcct.value.projects.length === 0 && aliceAcct.value.emails.join() === alice.email, 'account: created {plan tier1, quota 3, no projects}, keyed by accountId');
check((await ensureAccount('ALICE.writer@example.test ', ad(alice)))!.value.accountId === aid, 'account: same email (any case) -> same account');
check(![...blob.keys()].some((k) => k.includes('alice')), 'account: no raw email in any Blob pathname (pointer key = SHA-256)');
check(blob.has(`writers/emails/${await emailHash(alice.email)}.json`), 'account: email -> accountId pointer stored');
// racing sign-ups: the second claim loses and lands on the first account
const raceD = ad(alice);
const raceA = await Promise.all([ensureAccount('race@example.test', raceD), ensureAccount('race@example.test', raceD)]);
let lostOnce = true;
const collide = await ensureAccount('collide@example.test', ad(null, { writeAccount: async (a, e) => { if (lostOnce && e === null) { lostOnce = false; return 'conflict'; } return ad(null).writeAccount(a, e); } }));
check(!!collide && collide.value.emails.join() === 'collide@example.test' && (await accountForEmail('collide@example.test', ad(null)))?.value.accountId === collide.value.accountId, 'account: an id collision never binds an email to another account');
check(raceA[0]!.value.accountId === raceA[1]!.value.accountId, 'account: two racing sign-ups for one email end on one account');

// upload token
const pathFor = (accountId: string, pid: string, ext: 'pdf' | 'fdx' | 'fountain' | 'docx' = 'pdf') => uploadKey(accountId, pid, ext);
const PIDS = ['aaaaaaaaaaaaaaa1', 'aaaaaaaaaaaaaaa2', 'aaaaaaaaaaaaaaa3', 'aaaaaaaaaaaaaaa4'];
check((await tokenReq(null, pathFor(aid, PIDS[0]))).status === 401, 'token: signed out -> 401, no token');
check((await tokenReq(alice, pathFor(aid, PIDS[0]), undefined, { origin: 'https://evil.example' })).status === 403, 'token: foreign Origin -> 403');
check((await tokenReq(alice, pathFor(aid, PIDS[0]), { title: 'X', format: 'feature' })).status === 400, 'token: terms not accepted -> 400');
check((await tokenReq(alice, pathFor(aid, PIDS[0]), { title: 'X', format: 'sitcom', accept_terms: 'yes' })).status === 400, 'token: unknown format -> 400');
const bobAcct = await ensureAccount(bob.email, ad(bob));
const bid = bobAcct!.value.accountId;
check((await tokenReq(alice, pathFor(bid, PIDS[0]))).status === 400, "token: another account's upload path -> refused");
check((await tokenReq(alice, `writers/rooms/${ROOM}/manifest.json`)).status === 400 && (await tokenReq(alice, pathFor(aid, PIDS[0]).replace('.pdf', '.exe'))).status === 400, 'token: any other pathname / type -> refused');
check(tokens.length === 0, 'token: nothing issued on any refusal');
const t1 = await tokenReq(alice, pathFor(aid, PIDS[0]));
const t1j = await t1.json() as { clientToken: string };
check(t1.status === 200 && t1j.clientToken === 'tok-1' && tokens[0].maximumSizeInBytes === DIRECT_UPLOAD_MAX_BYTES && tokens[0].allowedContentTypes.join() === 'application/pdf' && tokens[0].allowOverwrite === false && tokens[0].addRandomSuffix === false, 'token: issued to a signed-in writer under quota (50 MB, PDF only, no overwrite)');
check(DIRECT_UPLOAD_MAX_BYTES === 50 * 1024 * 1024, 'direct upload cap: 50 MB');
const reserved = (await ad(alice).readAccount(aid))!.value.projects;
check(reserved.length === 1 && reserved[0].status === 'uploading' && !!reserved[0].expiresAt, 'token: a slot is reserved before the token exists');
check((await tokenReq(alice, pathFor(aid, PIDS[0]))).status === 409, 'token: same project id twice -> 409');

// finalize: the server re-checks the stored file
check((await fin(alice, PIDS[0])).status === 409, 'finalize: file not in storage yet -> 409 (slot kept for a retry)');
uploads.set(pathFor(aid, PIDS[0]), enc('<html>not a pdf'));
const fake = await fin(alice, PIDS[0]);
check(fake.status === 415 && !uploads.has(pathFor(aid, PIDS[0])) && (await ad(alice).readAccount(aid))!.value.projects.length === 0, 'finalize: fake PDF -> 415, stored file deleted, slot freed');
// oversize: the browser's claim is not trusted; the stored size is
const bigPid = 'bigbigbigbigbig1';
await tokenReq(alice, pathFor(aid, bigPid));
const huge = new Uint8Array(DIRECT_UPLOAD_MAX_BYTES + 1); huge.set(enc('%PDF-1.7 '));
uploads.set(pathFor(aid, bigPid), huge);
const hugeRes = await fin(alice, bigPid);
check(hugeRes.status === 413 && !uploads.has(pathFor(aid, bigPid)), 'finalize: stored file over 50 MB -> 413 and deleted');

// three real submissions
const submit = async (v: Viewer, accountId: string, pid: string, ext: 'pdf' | 'fdx' | 'fountain' | 'docx', bytes: Uint8Array, title: string) => {
  const t = await tokenReq(v, pathFor(accountId, pid, ext), { title, format: ext === 'fountain' ? 'pilot' : ext === 'docx' ? 'stage play' : 'feature', accept_terms: 'yes', name: `${title}.${ext}` });
  if (t.status !== 200) return t;
  uploads.set(pathFor(accountId, pid, ext), bytes);
  return fin(v, pid);
};
const sub1 = await submit(alice, aid, PIDS[0], 'pdf', enc('%PDF-1.7\nThe Long Rehearsal'), 'The Long Rehearsal');
const sub1j = await sub1.json() as { project: { status: string; steps: { id: string; state: string }[]; version: number; source: { sha256: string; bytes: number } } };
check(sub1.status === 200 && sub1j.project.status === 'received' && sub1j.project.version === 1 && sub1j.project.steps[0].state === 'current' && sub1j.project.source.sha256 === (await sha256Hex(enc('%PDF-1.7\nThe Long Rehearsal'))), 'submit #1: received, steps start at Received, sha256 of the stored bytes, v1');
check(jobs.length === 1 && jobs[0].status === 'queued' && jobs[0].accountId === aid && jobs[0].projectId === PIDS[0] && jobs[0].source.sha256 === sub1j.project.source.sha256, 'submit #1: writers/queue job recorded (status queued)');
check((await fin(alice, PIDS[0])).status === 200 && jobs.length === 1, 'finalize: idempotent (a second call queues nothing new)');
check((await submit(alice, aid, PIDS[1], 'fountain', enc('INT. STAGE - NIGHT\n\nMARA\nAgain.'), 'Night Shift')).status === 200, 'submit #2 (Fountain): ok');
check((await submit(alice, aid, PIDS[2], 'docx', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), 'Kitchen Table')).status === 200, 'submit #3 (Word .docx): ok');
check(tracked.length === 1 && tracked[0].event === 'first_script_activated' && tracked[0].sid === null, 'funnel: first_script_activated fires once, on the FIRST received script only (not #2, #3, or an idempotent re-finalize)');
const fourth = await tokenReq(alice, pathFor(aid, PIDS[3]));
const fourthJ = await fourth.json() as { error: string; upgrade: boolean };
check(fourth.status === 402 && fourthJ.upgrade === true && /3 submissions/.test(fourthJ.error) && tokens.length === 5, 'QUOTA: 4th submission refused server-side (402 + upgrade), no token issued');
check((await ad(alice).readAccount(aid))!.value.projects.length === 3, 'QUOTA: still exactly 3 projects');
// a forged finalize for a project that was never reserved cannot add a 4th
uploads.set(pathFor(aid, PIDS[3]), enc('%PDF-1.7 sneaky'));
check((await fin(alice, PIDS[3])).status === 404 && (await ad(alice).readAccount(aid))!.value.projects.length === 3, 'QUOTA: finalize without a reserved slot -> 404, still 3');
// concurrent token requests at 2 of 3 used: only one may win the last slot (ETag-guarded reservation)
const carol = viewer('carol.writer@example.test');
const cid = (await ensureAccount(carol.email, ad(carol)))!.value.accountId;
await submit(carol, cid, 'ccccccccccccccc1', 'pdf', enc('%PDF-1 a'), 'One');
await submit(carol, cid, 'ccccccccccccccc2', 'pdf', enc('%PDF-1 b'), 'Two');
const race = await Promise.all([tokenReq(carol, pathFor(cid, 'ccccccccccccccc3')), tokenReq(carol, pathFor(cid, 'ccccccccccccccc4'))]);
check(race.map((r) => r.status).sort().join() === '200,402', 'QUOTA: two racing requests for the last slot -> one token, one 402');
// an abandoned upload frees its slot; an expired reservation does too
const winner = race[0].status === 200 ? 'ccccccccccccccc3' : 'ccccccccccccccc4';
check((await fin(carol, winner, 'abandon')).status === 200 && (await tokenReq(carol, pathFor(cid, 'ccccccccccccccc5'))).status === 200, 'abandon: frees the slot for the next submission');
clock += 31 * 60 * 1000;
check((await tokenReq(carol, pathFor(cid, 'ccccccccccccccc6'))).status === 200, 'reservation: an expired (never finished) upload no longer holds a slot');
const pure = reserveProject(newAccount('x'.repeat(20), 'p@example.test', 't'), { projectId: PIDS[0], ext: 'pdf', name: 'a.pdf', intent: { title: 'A', format: 'feature' }, nowMs: 0, pathname: 'p' });
check(pure.ok && pure.project.status === 'uploading' && writerView(pure.account, 0).projects.length === 0 && writerView(pure.account, 0).used === 1, 'writerView: uploading reservations hidden from the shelf but counted');

// isolation
const aliceView = await (await projectsGET(new Request(W + 'projects'), ad(alice))).json() as { projects: { projectId: string; title: string }[]; used: number };
const bobView = await (await projectsGET(new Request(W + 'projects'), ad(bob))).json() as { projects: unknown[] };
check(aliceView.projects.length === 3 && aliceView.used === 3 && bobView.projects.length === 0, "ISOLATION: each writer's GET returns only their own projects");
check(!JSON.stringify(aliceView).includes('writers/uploads') && !JSON.stringify(aliceView).includes('jobId'), 'ISOLATION: no storage paths or job ids in the writer view');
check((await fin(bob, PIDS[0])).status === 404 && (await fin(bob, PIDS[0], 'abandon')).status === 404, "ISOLATION: B cannot finalize or abandon A's project");
check((await projectsGET(new Request(W + 'projects'), ad(null))).status === 401, 'projects: signed out -> 401');

// release gate + room isolation (media / state go through the same rule)
const releaseRoom = 'roomforbeta0001';
const accountOfV = async (vv: Viewer) => (await accountForEmail(vv.email, ad(vv)))?.value ?? null;
const openDeps = (v: Viewer | null): Deps => ({
  ...deps(v),
  canOpen: async (vv, r) => roomOpenRule({ staff: !!vv.staff, roomId: r, accessGrant: emailInAccess(A, vv.email) && r === ROOM, account: await accountOfV(vv) }),
  manifest: async (r) => (r === ROOM || r === releaseRoom || r === 'roomforgamma001' ? { ...M, roomId: r } : null),
});
const mediaFor = (v: Viewer | null, r: string) => mediaGET(new Request(U('media', `r=${r}&f=covers/cv1.png`)), openDeps(v));
check((await mediaFor(alice, releaseRoom)).status === 404 && (await stateGET(new Request(U('state', `r=${releaseRoom}`)), openDeps(alice))).status === 404, 'RELEASE GATE: before release the writer cannot open the room (media/state 404)');
check(writerView((await accountOfV(alice))!, clock).projects.every((p) => !p.released && p.roomId === null), 'RELEASE GATE: cards show In production with no room link');
check((await accountsPOST(jpost('accounts', { action: 'release', accountId: aid, projectId: PIDS[0], roomId: releaseRoom }, alice), ad(alice))).status === 403, 'release: writer -> 403 (staff only)');
check((await accountsPOST(jpost('accounts', { action: 'release', accountId: aid, projectId: PIDS[0], roomId: 'nosuchroom0000' }, staff), ad(staff))).status === 404, 'release: unknown room -> 404');
const rel = await accountsPOST(jpost('accounts', { action: 'release', accountId: aid, projectId: PIDS[0], roomId: releaseRoom }, staff), ad(staff));
const relP = (await accountOfV(alice))!.projects.find((p) => p.projectId === PIDS[0])!;
check(rel.status === 200 && relP.status === 'room_ready' && !!relP.releasedAt && relP.roomId === releaseRoom && relP.steps.every((s) => s.state === 'done') && relP.release?.releasedBy === 'staff:s@genovus.io' && relP.release.state === 'released' && relP.release.reviewRef === null, 'release: staff release -> Room ready, every step done, record {releasedBy staff:<email>, verdict, at}');
check((await mediaFor(alice, releaseRoom)).status === 200 && (await stateGET(new Request(U('state', `r=${releaseRoom}`)), openDeps(alice))).status === 200, 'RELEASE GATE: after release the writer opens their room (media + state)');
check((await mediaFor(bob, releaseRoom)).status === 404 && (await stateGET(new Request(U('state', `r=${releaseRoom}`)), openDeps(bob))).status === 404, "ISOLATION: B cannot read A's released room, its media or its state");
check((await mediaFor(alice, ROOM)).status === 404 && (await mediaFor(writer, ROOM)).status === 200 && (await mediaFor(staff, ROOM)).status === 200, 'room 001: access.json grant still works, staff still opens it, a self-serve writer cannot');
check(roomOpenRule({ staff: false, roomId: 'r1', accessGrant: false, account: { ...newAccount('y'.repeat(20), 'z@example.test', 't'), projects: [{ ...relP, roomId: 'r1', releasedAt: null }] } }) === false, 'roomOpenRule: a roomId without release never opens');

// Reviewer Agent release: server-to-server, token-gated, calibration mode (default ON) routes it through staff
const TOKEN = 'test-reviewer-token-0123456789abcdef';
const gammaRoom = 'roomforgamma001';
const rv = (body: Record<string, unknown>, auth: string | null = `Bearer ${TOKEN}`) => reviewPOST(new Request(W + 'review', {
  method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body),
}), ad(null));
const agentBody = (over: Record<string, unknown> = {}) => ({ accountId: aid, projectId: PIDS[1], roomId: gammaRoom, verdict: 'release', reviewRef: REVIEW_OK, reviewer: 'reviewer@1.4.0', ...over });
const aliceP = async (pid: string) => (await accountOfV(alice))!.projects.find((p) => p.projectId === pid)!;
check((await rv(agentBody())).status === 503, 'REVIEWER: no WRITERS_REVIEWER_TOKEN configured -> every call refused (503)');
reviewerToken = 'short';
check((await rv(agentBody(), 'Bearer short')).status === 401, 'REVIEWER: a token under 24 characters is never accepted');
reviewerToken = TOKEN;
check((await rv(agentBody(), null)).status === 401 && (await rv(agentBody(), 'Bearer wrong-token-0123456789abcdefXX')).status === 401 && (await rv(agentBody(), TOKEN)).status === 401, 'REVIEWER: missing / wrong / non-Bearer token -> 401');
check((await rv(agentBody({ verdict: 'hold' }))).status === 400 && (await rv(agentBody({ verdict: 'approve' }))).status === 400, "REVIEWER: only verdict 'release' accepted");
check((await rv(agentBody({ reviewRef: undefined }))).status === 400 && (await rv(agentBody({ reviewRef: 'writers/reviews/../access.json' }))).status === 400 && (await rv(agentBody({ reviewRef: 'writers/reviews/x/notes.json' }))).status === 400, 'REVIEWER: reviewRef required and must be a REVIEW.json Blob path');
check((await rv(agentBody({ reviewRef: 'writers/reviews/nope/REVIEW.json' }))).status === 404, 'REVIEWER: reviewRef that does not exist -> 404');
check((await rv(agentBody({ reviewer: 'staff@x' }))).status === 400, "REVIEWER: reviewer id must be 'reviewer@<version>'");
check((await rv(agentBody({ roomId: 'nosuchroom0000' }))).status === 404 && (await rv(agentBody({ projectId: 'zzzzzzzzzzzzzzzz' }))).status === 404, 'REVIEWER: unknown room / project -> 404');
// calibration ON (default): recorded as a recommendation; the writer still cannot open the room
check(calibrationOn(undefined) && calibrationOn('') && calibrationOn('on') && !calibrationOn('off') && !calibrationOn('FALSE') && !calibrationOn('0'), 'calibration: default ON; only off / false / 0 / no turn it off');
const recRes = await rv(agentBody());
const recP = await aliceP(PIDS[1]);
check(recRes.status === 200 && ((await recRes.json()) as { state: string }).state === 'recommended' && recP.release?.state === 'recommended' && recP.release.releasedBy === 'agent:reviewer@1.4.0' && recP.release.reviewRef === REVIEW_OK && recP.release.verdict === 'release' && !!recP.release.at, 'CALIBRATION: agent release recorded as recommended {releasedBy agent:reviewer@<v>, reviewRef, verdict, at}');
check(recP.releasedAt === null && recP.status !== 'room_ready' && (await mediaFor(alice, gammaRoom)).status === 404 && !writerView((await accountOfV(alice))!, clock).projects.find((p) => p.projectId === PIDS[1])!.released, 'CALIBRATION: room NOT visible to the writer until staff approve');
check(!JSON.stringify(writerView((await accountOfV(alice))!, clock)).includes('REVIEW.json') && !JSON.stringify(writerView((await accountOfV(alice))!, clock)).includes('agent:'), 'CALIBRATION: the writer view never shows the review record');
const dec = (action: string, pid: string, v: Viewer | null = staff) => accountsPOST(jpost('accounts', { action, accountId: aid, projectId: pid }, v), ad(v));
check((await dec('approve', PIDS[1], alice)).status === 403, 'approve: writer -> 403 (staff only)');
check((await dec('approve', PIDS[2])).status === 409, 'approve: nothing recommended on that project -> 409');
const appr = await dec('approve', PIDS[1]);
const apprP = await aliceP(PIDS[1]);
check(appr.status === 200 && !!apprP.releasedAt && apprP.roomId === gammaRoom && apprP.release?.state === 'released' && apprP.release.decidedBy === 'staff:s@genovus.io' && apprP.release.releasedBy === 'agent:reviewer@1.4.0' && (await mediaFor(alice, gammaRoom)).status === 200, 'CALIBRATION: staff Approve -> room opens for the writer; agent kept as reviewer, staff as approver');
check(((await (await rv(agentBody())).json()) as { already?: boolean }).already === true, 'REVIEWER: repeat release of an open room is a no-op');
// Hold
await rv(agentBody({ projectId: PIDS[2], reviewRef: REVIEW_OK2 }));
const held = await dec('hold', PIDS[2]);
const heldP = await aliceP(PIDS[2]);
check(held.status === 200 && heldP.release?.state === 'held' && heldP.releasedAt === null && (await rv(agentBody({ projectId: PIDS[2] }))).status === 409, 'CALIBRATION: staff Hold keeps the room hidden; the agent cannot override a hold');
// calibration OFF: agent release goes straight through
calibration = false;
const cAid = cid;
const carolPid = (await ad(carol).readAccount(cAid))!.value.projects.find((p) => p.status === 'received')!.projectId;
const direct = await reviewPOST(new Request(W + 'review', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(agentBody({ accountId: cAid, projectId: carolPid })) }), ad(null));
const directP = (await ad(carol).readAccount(cAid))!.value.projects.find((p) => p.projectId === carolPid)!;
check(direct.status === 200 && !!directP.releasedAt && directP.release?.state === 'released' && directP.release.releasedBy === 'agent:reviewer@1.4.0' && !directP.release.decidedBy, 'CALIBRATION OFF: agent release opens the room directly (no staff approval recorded)');
calibration = true;
check(reviewerAuthorized(`Bearer ${TOKEN}`, TOKEN) && !reviewerAuthorized(`Bearer ${TOKEN}x`, TOKEN) && !reviewerAuthorized(`Bearer ${TOKEN}`, undefined), 'reviewerAuthorized: exact match only; unset token never matches');

// staff: move an account from a stand-in address to the writer's real email
const standIn = viewer('standin.for.dana@example.test'), dana = viewer('dana.real@example.test');
const did = (await ensureAccount(standIn.email, ad(standIn)))!.value.accountId;
await submit(standIn, did, 'ddddddddddddddd1', 'pdf', enc('%PDF-1 dana'), 'Dana Draft');
const mv = (body: Record<string, string>, v: Viewer | null = staff) => accountsPOST(jpost('accounts', { action: 'move', accountId: did, ...body }, v), ad(v));
check((await mv({ from: standIn.email, to: dana.email }, alice)).status === 403 && (await mv({ from: standIn.email, to: dana.email }, null)).status === 401, 'move: writer 403, signed out 401 (staff only)');
check((await mv({ from: 'nobody@example.test', to: dana.email })).status === 400 && (await mv({ from: standIn.email, to: 'not-an-email' })).status === 400, 'move: unknown stand-in / bad new email -> 400');
check((await mv({ from: standIn.email, to: alice.email })).status === 409, "move: refused when the new email already has its own account");
const moved = await mv({ from: standIn.email, to: dana.email });
const afterMove = (await ad(staff).readAccount(did))!.value;
check(moved.status === 200 && afterMove.emails.join() === dana.email && afterMove.projects.length === 1 && afterMove.projects[0].title === 'Dana Draft' && afterMove.accountId === did, 'MOVE: account re-pointed to the real email, same accountId, every project kept');
check((await accountForEmail(dana.email, ad(dana)))?.value.accountId === did && (await accountForEmail(standIn.email, ad(standIn))) === null, 'MOVE: real email finds the account; the stand-in no longer does');
check(((await (await projectsGET(new Request(W + 'projects'), ad(standIn))).json()) as { projects: unknown[] }).projects.length === 0 && ((await (await projectsGET(new Request(W + 'projects'), ad(dana))).json()) as { projects: unknown[] }).projects.length === 1, 'MOVE: the stand-in sees nothing; the writer sees their project');
check((await accountsGET(new Request(W + 'accounts'), ad(alice))).status === 403 && ((await (await accountsGET(new Request(W + 'accounts'), ad(staff))).json()) as { accounts: unknown[] }).accounts.length >= 4, 'accounts list: staff only');

// landing rules: a self-serve writer lands ONLY on /writers and gains no other surface
check(homeFor(alice) === '/signin?e=no-access', 'LANDING: a self-serve writer has no home of their own (no console, agency or network)');
check(landingRule(homeFor(alice), true) === '/writers' && landingRule(homeFor(alice), false) === '/signin?e=no-access', 'LANDING: writer -> /writers; role-less non-writer -> no-access');
check(landingRule(homeFor(staff), true) === '/console', 'LANDING: staff keep the console even with a writer account');
const agent: Viewer = { ...viewer('agent@example.test'), memberships: [{ tenantId: 't', slug: 'sample-agency', name: 'S', role: 'owner', isSample: true, plan: null }] };
check(landingRule(homeFor(agent), true) === '/app/sample-agency', 'LANDING: an agency member keeps their dashboard even with a writer account');
check(!alice.staff && alice.memberships.length === 0 && alice.networks.length === 0, 'LANDING: requireStaff / requireTenant / requireNetwork gates see no role on a self-serve writer');
const srcs = ['lib/writers-signup.ts', 'lib/writers-signup-core.ts', 'lib/writers-account-handlers.ts', 'lib/writers-accounts-deps.ts'].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
check(!/from\('(staff|memberships|network_members|tenants)'\)/.test(srcs) && !/password\s*:/.test(srcs) && !/app_metadata|user_metadata/.test(srcs), 'LANDING: sign-up code never writes staff/memberships/networks, never sets a password or role metadata');

// sign-up + verify (rate limited server-side; user created without a password)
const sent: string[] = [], created: string[] = [], rows: { kind: string; email: string; ip: string; at: number }[] = [];
let suNow = Date.parse('2026-12-12T20:00:00Z');
const users = new Set<string>(['existing@example.test']);
const sd = (over: Partial<SignupDeps> = {}): SignupDeps => ({
  recent: async (kind, email, ip, since) => {
    const r = rows.filter((x) => x.kind === kind && x.at >= since);
    const mine = r.filter((x) => x.email === email);
    return { lastMs: mine.length ? Math.max(...mine.map((x) => x.at)) : 0, perEmail: mine.length, perIp: r.filter((x) => x.ip === ip).length };
  },
  record: async (kind, email, ip) => { rows.push({ kind, email, ip, at: suNow }); },
  userIdByEmail: async (e) => (users.has(e) ? `u-${e}` : null),
  createUser: async (e) => { created.push(e); users.add(e); return `u-${e}`; },
  sendCode: async (e) => { sent.push(e); },
  verifyOtp: async (_e, c) => c === '123456',
  ensureAccount: async (e) => !!(await ensureAccount(e, ad(null))),
  now: () => suNow,
  ...over,
});
check((await signUpCore('not an email', '1.1.1.1', sd())) === 'invalid' && !sent.length, 'signup: invalid email -> nothing sent');
check((await signUpCore('New.Writer@Example.test', '1.1.1.1', sd())) === 'sent' && created.join() === 'new.writer@example.test' && sent.join() === 'new.writer@example.test', 'signup: first-time writer -> passwordless user created, code emailed');
check((await signUpCore('new.writer@example.test', '1.1.1.1', sd())) === 'wait' && sent.length === 1, 'signup RATE LIMIT: a second request within 25 s -> wait, no email');
for (let i = 0; i < 7; i++) { suNow += 30_000; await signUpCore('new.writer@example.test', '1.1.1.1', sd()); }
suNow += 30_000;
check((await signUpCore('new.writer@example.test', '1.1.1.1', sd())) === 'slow' && sent.length === 8 && created.length === 1, 'signup RATE LIMIT: 8 per address per hour, user created once');
for (let i = 0; i < 40; i++) rows.push({ kind: 'wsignup', email: `x${i}@example.test`, ip: '9.9.9.9', at: suNow });
check((await signUpCore('fresh@example.test', '9.9.9.9', sd())) === 'slow' && !created.includes('fresh@example.test'), 'signup RATE LIMIT: 40 per network per hour');
check((await signUpCore('existing@example.test', '2.2.2.2', sd())) === 'sent' && !created.includes('existing@example.test'), 'signup: an existing user is not re-created (same answer, code sent)');
check((await verifyCore('', '123456', '1.1.1.1', sd())) === 'expired', 'verify: no pending email -> expired');
check((await verifyCore('new.writer@example.test', '000000', '3.3.3.3', sd())) === 'code' && !(await accountForEmail('new.writer@example.test', ad(null))), 'verify: wrong code -> refused, no account yet');
for (let i = 0; i < 9; i++) await verifyCore('new.writer@example.test', '000000', '3.3.3.3', sd());
check((await verifyCore('new.writer@example.test', '123456', '3.3.3.3', sd())) === 'slow', 'verify RATE LIMIT: 10 failed codes per address per 15 min -> even the right code is held');
suNow += 16 * 60 * 1000;
check((await verifyCore('new.writer@example.test', '123456', '3.3.3.3', sd())) === 'ok' && !!(await accountForEmail('new.writer@example.test', ad(null))), 'verify: right code after the window -> ok, empty Tier 1 account created');
check(sendThrottle({ lastMs: 0, perEmail: 0, perIp: 0, nowMs: 1e12 }) === 'ok' && verifyThrottle({ perEmail: 9, perIp: 49 }) === 'ok' && verifyThrottle({ perEmail: 0, perIp: 50 }) === 'slow', 'throttle rules: boundaries');

// pure helpers
check(checkSourceHead('pdf', enc('%PDF-1.4'), 8).ok && !checkSourceHead('docx', enc('%PDF-'), 5).ok && checkSourceHead('fdx', enc('<?xml version="1.0"?>'), 21).ok && !checkSourceHead('fountain', new Uint8Array([65, 0, 66]), 3).ok, 'checkSourceHead: PDF / DOCX / FDX / Fountain by first bytes');
check(!checkSourceHead('pdf', new Uint8Array(), 0).ok && checkSourceHead('pdf', enc('%PDF-'), DIRECT_UPLOAD_MAX_BYTES + 1).ok === false, 'checkSourceHead: empty / over 50 MB refused');
const multi = new TextEncoder().encode('INT. CAFÉ – DAY ' + 'é'.repeat(3000));
check(checkSourceHead('fountain', multi.subarray(0, 4096), multi.byteLength).ok, 'checkSourceHead: a UTF-8 character cut at the 4 KB sample edge is not a false refusal');
check(parseUploadPath(pathFor(aid, PIDS[0]), aid)?.projectId === PIDS[0] && parseUploadPath(pathFor(aid, PIDS[0]), bid) === null && PROJECT_ID.test(PIDS[0]), 'parseUploadPath: own account only');
check(stepsFor('casting').map((s) => s.state).join() === 'done,done,current,todo,todo', 'stepsFor: Received -> Reading -> [Casting] -> Table read -> Room ready');


// ================================================================ cloud worker endpoint (/api/writers/worker)
{
  const erin = viewer('erin.writer@example.test');
  const eid = (await ensureAccount(erin.email, ad(erin)))!.value.accountId;
  const EP = ['eeeeeeeeeeeeeee1', 'eeeeeeeeeeeeeee2'];
  await submit(erin, eid, EP[0], 'pdf', enc('%PDF-1.7 Bag'), 'The Bag');
  await submit(erin, eid, EP[1], 'pdf', enc('%PDF-1.7 Lee'), 'Lee');
  const jobDocs = new Map<string, { body: string; etag: string }>();
  for (const j of jobs) jobDocs.set(j.jobId, { body: JSON.stringify(j), etag: `j${++etagN}` });
  const erinJobs = jobs.filter((j) => j.accountId === eid);
  const WTOK = 'test-worker-token-0123456789abcdefghij';
  let workerToken: string | undefined;
  const signed: string[] = [], upTok: { pathname: string; contentType: string; maximumSizeInBytes: number }[] = [];
  const rooms = new Set<string>(), reviews = new Set<string>();
  const directions = new Map<string, StoredDirection>();
  const retainedStore = new Map<string, number>();
  let claudeCalls = 0;
  let claudeAnswer: unknown | null = null;
  const directSeen: DirectInput[] = [];
  const wd = (over: Partial<WorkerDeps> = {}): WorkerDeps => ({
    ...ad(null), workerToken: () => workerToken,
    readJob: async (id) => { const b = jobDocs.get(id); return b ? { value: JSON.parse(b.body) as Job, etag: b.etag } : null; },
    writeJob: async (j, etag) => { const cur = jobDocs.get(j.jobId); if (!cur || cur.etag !== etag) return 'conflict'; jobDocs.set(j.jobId, { body: JSON.stringify(j), etag: `j${++etagN}` }); return 'ok'; },
    listJobIds: async () => [...jobDocs.keys()],
    signGet: async (pn, until) => { signed.push(pn); return `https://signed.example/${pn}?until=${until}`; },
    uploadToken: async (pn, o) => { upTok.push({ pathname: pn, ...o }); return `ct-${upTok.length}`; },
    roomExists: async (r) => rooms.has(r) || r === ROOM,
    reviewExists: async (ref) => reviews.has(ref),
    direct: async (x) => { claudeCalls++; directSeen.push(x); return { raw: claudeAnswer, usage: { model: 'claude-opus-5-5', served_by: 'claude-opus-5-5', fallback: false, stop_reason: claudeAnswer === null ? 'refusal' : 'end_turn', input_tokens: 30000, output_tokens: 6000, usd_est: 0.24 } }; },
    listRetained: async (id) => [...retainedStore].filter(([k]) => k.startsWith(`writers/retained/${id}/`)).map(([pathname, bytes]) => ({ pathname, bytes })),
    deleteRetained: async (pns) => { for (const k of pns) retainedStore.delete(k); },
    readDirection: async (id) => directions.get(id) ?? null,
    writeDirection: async (rec) => { if (directions.has(rec.jobId)) return 'conflict'; directions.set(rec.jobId, JSON.parse(JSON.stringify(rec))); return 'ok'; },
    ...over,
  });
  const wk = (body: Record<string, unknown>, auth: string | null = `Bearer ${WTOK}`, d = wd()) => workerPOST(new Request(W + 'worker', {
    method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body),
  }), d);
  const wj = async (body: Record<string, unknown>) => { const r = await wk(body); return { status: r.status, j: await r.json() as Record<string, any> }; };
  const jobOf = (id: string) => JSON.parse(jobDocs.get(id)!.body) as Job;
  const erinP = async (pid: string) => (await ad(erin).readAccount(eid))!.value.projects.find((p) => p.projectId === pid)!;
  const shelfJob = (id: string) => JOB_LABEL[jobOf(id).status];

  check((await wk({ action: 'claim', worker: 'pod:a1' })).status === 503, 'WORKER: no WRITERS_WORKER_TOKEN -> every call refused (503)');
  workerToken = WTOK;
  check((await wk({ action: 'claim', worker: 'pod:a1' }, null)).status === 401 && (await wk({ action: 'claim', worker: 'pod:a1' }, 'Bearer nope-nope-nope-nope-nope-nope')).status === 401 && (await wk({ action: 'claim', worker: 'pod:a1' }, `Bearer ${TOKEN}`)).status === 401, 'WORKER: missing / wrong / reviewer token -> 401');
  check((await wk({ action: 'claim', worker: 'x' })).status === 400 && (await wk({ action: 'claim', worker: 'pod:a1', jobId: '../x' })).status === 400, 'WORKER: bad worker id / job id -> 400');

  const J1 = erinJobs[0].jobId, J2 = erinJobs[1].jobId;
  const c1 = await wj({ action: 'claim', worker: 'pod:a1', jobId: J1 });
  const L1 = c1.j.claimed?.leaseId as string;
  check(c1.status === 200 && c1.j.claimed.attempt === 1 && /^[a-z0-9]{20}$/.test(c1.j.claimed.roomId) && /^[a-z0-9]{24}$/.test(L1) && c1.j.claimed.title === 'The Bag' && !JSON.stringify(c1.j).includes('writers/uploads') && !JSON.stringify(c1.j).includes(eid), 'claim: lease + attempt 1 + server-minted roomId; no account id or storage path to the pod');
  check(jobOf(J1).status === 'running' && shelfJob(J1) === 'Being read now' && (await erinP(EP[0])).status === 'reading' && stepsFor('reading').map((s) => s.state).join() === (await erinP(EP[0])).steps.map((s) => s.state).join(), "claim: job 'running' (card: Being read now), shelf at Reading the script");
  const c1b = await wj({ action: 'claim', worker: 'pod:a1', jobId: J1 });
  check(/^[0-9a-f]{12}$/.test(c1.j.claimed.writerKey) && c1.j.claimed.writerKey === writerKey(eid) && !JSON.stringify(c1.j).includes(eid), 'claim: opaque per-writer writerKey (one-way from the account id; the id itself never reaches the pod)');
  check(c1b.status === 200 && c1b.j.claimed.leaseId === L1 && c1b.j.claimed.attempt === 1, 'claim: idempotent (same worker, live lease -> same lease, no new attempt)');
  check((await wk({ action: 'claim', worker: 'pod:b2', jobId: J1 })).status === 409, 'claim: another worker while the lease is live -> 409');

  // status -> shelf steps, forward only
  const st1 = await wj({ action: 'status', jobId: J1, leaseId: L1, step: 'casting' });
  check(st1.status === 200 && st1.j.shelf === 'casting' && (await erinP(EP[0])).steps.map((s) => s.state).join() === 'done,done,current,todo,todo', 'status casting: shelf Received -> Reading -> [Casting]');

  // direct: the ONE Claude call, server side (the key never leaves Vercel), validated, stored once per job
  const BODY = 'INT. KITCHEN - NIGHT\nANN: Pass me the kneydlekh, please.\n' + 'BO: The pot is still warm on the stove. '.repeat(10);
  const ROLES = [{ id: 'ann', name: 'ANN', lines: 2 }, { id: 'bo', name: 'BO', lines: 1 }];
  claudeAnswer = {
    genre: 'drama', setting: 'A kitchen.', summary: 'Two people and a pot.', narrator_prompt: 'A calm narrator who sounds like a famous anchor, studio quality, no music.',
    roles: [{ id: 'ann', label: 'Warm alto', note: 'The cook.', voice_prompt: 'A low voice of a woman in her fifties, warm and dry, studio quality, no music.' },
      { id: 'bo', label: 'x', note: 'y', voice_prompt: 'Sounds like Denzel Washington, studio quality, no music.' }],
    pronounce: [{ word: 'kneydlekh', say: 'KNAYD-lekh' }, { word: 'notinthescript', say: 'NOT-in' }],
    cover: { heart: 'h', palette: 'p', avoid: 'a', concepts: [{ id: 'A', name: 'The Pot', why: 'w', plate_prompt: 'A dented pot steaming on an old stove at night, calm dark space above.', title_position: 'top', title_font: 'Comic Sans.ttf', title_color: [250, 240, 220, 999], wash: [1, 2] }] },
  };
  const dBad = await wj({ action: 'direct', jobId: J1, leaseId: L1, body: 'short', roles: ROLES, kind: 'screenplay', title: 'The Bag' });
  check(dBad.status === 400 && claudeCalls === 0, 'direct: a malformed request is refused before any Claude call');
  check((await wj({ action: 'direct', jobId: J1, leaseId: 'x'.repeat(24), body: BODY, roles: ROLES, kind: 'screenplay', title: 'The Bag' })).status === 409 && claudeCalls === 0, 'direct: a stale lease is refused before any Claude call');
  const d1 = await wj({ action: 'direct', jobId: J1, leaseId: L1, body: BODY, roles: ROLES, kind: 'screenplay', title: 'The Bag' });
  const dir = d1.j.direction;
  check(d1.status === 200 && d1.j.already === false && claudeCalls === 1 && directSeen[0].body === BODY, 'direct: one Claude call with the posted body');
  check(dir.roles.find((r: any) => r.id === 'ann').voice_prompt.startsWith('A low voice of a woman') && dir.roles.find((r: any) => r.id === 'bo').voice_prompt === DEFAULT_VOICE && dir.narrator.prompt === DEFAULT_NARRATOR,
    'direct: designed voices kept; a real-person voice ("sounds like", a famous anchor) is replaced by the default');
  check(JSON.stringify(dir.pronounce) === JSON.stringify({ kneydlekh: 'KNAYD-lekh' }), 'direct: a respelling whose word is not in the script is dropped');
  const lt = dir.cover.concepts[0].lettering;
  check(lt.sub === 'A SCREENPLAY' && lt.title_font.file === 'DMSerifDisplay-Regular.ttf' && JSON.stringify(lt.title_color) === '[250,240,220,255]' && JSON.stringify(lt.wash) === '[10,12,20,190]' && dir.cover.concepts[0].plate_prompt.endsWith('No text, no letters.'),
    'direct: cover sub line set in code (no writer name), fonts from the list, colours clamped, plates say no text');
  check(d1.j.usage.input_tokens === 30000 && d1.j.usage.usd_est === 0.24 && jobOf(J1).direct?.usd_est === 0.24 && jobOf(J1).direct?.output_tokens === 6000, 'direct: tokens and cost in the response and on the job record');
  check(!JSON.stringify(jobOf(J1)).includes('kneydlekh') && !JSON.stringify(directions.get(J1)).includes('pot is still warm'), 'direct: no script text on the job record or in the stored direction');
  const d2 = await wj({ action: 'direct', jobId: J1, leaseId: L1, body: BODY, roles: ROLES, kind: 'screenplay', title: 'The Bag' });
  check(d2.status === 200 && d2.j.already === true && claudeCalls === 1 && JSON.stringify(d2.j.direction) === JSON.stringify(dir), 'direct: idempotent per job (a repeat returns the stored direction, no second Claude call)');
  const dFail = await wk({ action: 'direct', jobId: J1, leaseId: L1, body: BODY, roles: ROLES, kind: 'screenplay', title: 'x' }, `Bearer ${WTOK}`, wd({ readDirection: async () => null, direct: async () => { throw new Error('overloaded'); } }));
  check(dFail.status === 503, 'direct: an API failure is a retryable 503 (nothing stored)');
  const vRef = validateDirection(null as unknown as object, { body: BODY, roles: ROLES, kind: 'stage play', title: '' });
  check(vRef.roles.every((r) => r.voice_prompt === DEFAULT_VOICE) && vRef.checks.length === 2 && vRef.cover.concepts.length === 0, 'validateDirection: a refused call still yields designed default voices, flagged');
  check(typeof parseDirectInput({ body: BODY, roles: [{ id: '../x', name: 'A' }], kind: 'screenplay' }) === 'string' && typeof parseDirectInput({ body: BODY, roles: ROLES, kind: 'novel' }) === 'string', 'parseDirectInput: bad role ids and kinds refused');
  check(!bannedVoice('A low voice of a woman in her fifties') && bannedVoice('the voice of Oprah') && bannedVoice('a la Denzel') && bannedVoice('an impression of a star'), 'bannedVoice: plain descriptions pass, real-person phrasing is refused');
  check(JSON.stringify(directSchema(['ann'])).includes('"additionalProperties":false') && !JSON.stringify(directSchema(['ann'])).includes('patternProperties'), 'directSchema: strict objects only (structured-output safe)');

  // retention: the pod keeps the work until the room is released, then records the deletion on the job
  const rt1 = await wj({ action: 'retention', jobId: J1 });
  check(rt1.status === 200 && rt1.j.known === true && rt1.j.released === false, 'retention: an unreleased room -> keep the work');
  check((await wj({ action: 'purged', jobId: J1 })).status === 409 && !jobOf(J1).purge, 'purged: refused while the room is not released (nothing recorded)');
  check((await wj({ action: 'retention', jobId: 'zzzzzzzzzzzzzzzz' })).j.released === false && (await wj({ action: 'retention', jobId: '../x' })).status === 400, 'retention: unknown job -> never purge; bad id -> 400');
  check((await wk({ action: 'retention', jobId: J1 }, null)).status === 401, 'retention: bearer required');
  check((await wk({ action: 'status', jobId: J1, leaseId: L1, step: 'casting' })).status === 200 && (await wk({ action: 'status', jobId: J1, leaseId: L1, step: 'reading' })).status === 200 && (await erinP(EP[0])).status === 'casting', 'status: repeat is a no-op; an earlier step never regresses the shelf');
  check((await wk({ action: 'status', jobId: J1, leaseId: L1, step: 'room_ready' })).status === 400 && (await wk({ action: 'status', jobId: J1, leaseId: L1, step: 'received' })).status === 400, 'status: Room ready / Received cannot be set by the worker');
  check(WORKER_STEPS.every((s) => (STEP_IDS as readonly string[]).includes(s)) && JOB_STATUSES.every((s) => typeof JOB_LABEL[s] === 'string' && JOB_LABEL[s].length > 0), 'status strings: every worker step is a stepsFor step; every job status has a shelf label');

  // source-url
  const su = await wj({ action: 'source-url', jobId: J1, leaseId: L1 });
  check(su.status === 200 && signed.join() === erinJobs[0].source.pathname && su.j.sha256 === erinJobs[0].source.sha256 && Date.parse(su.j.expiresAt) - clock === 10 * 60 * 1000, 'source-url: signed GET of exactly the job source, 10 min, with its sha256');

  // uploads: confined to writers/rooms/<the job room>/
  const R1 = c1.j.claimed.roomId as string;
  const ut = await wj({ action: 'upload-tokens', jobId: J1, leaseId: L1, files: [{ path: 'media/read/full.m4a', bytes: 140e6, contentType: 'audio/mp4' }, { path: 'manifest.json', bytes: 9000, contentType: 'application/json' }, { path: 'REVIEW.json', bytes: 900, contentType: 'application/json' }] });
  check(ut.status === 200 && ut.j.tokens.length === 3 && upTok.every((t) => t.pathname.startsWith(`writers/rooms/${R1}/`)) && upTok[0].maximumSizeInBytes === 140e6, 'upload-tokens: one token per object, all under writers/rooms/<job roomId>/');
  const badPaths = ['../access.json', 'media/../../x.m4a', '/media/a.m4a', 'media/a.m4a', 'state/cover.json', 'media/read/.hidden', `writers/rooms/${ROOM}/manifest.json`, 'media\\a\\b.m4a'];
  const refused = await Promise.all(badPaths.map((p) => wk({ action: 'upload-tokens', jobId: J1, leaseId: L1, files: [{ path: p, bytes: 10, contentType: 'audio/mp4' }] }).then((r) => r.status)));
  check(refused.every((s) => s === 400) && badPaths.every((p) => roomObjectPath(p) === null), 'upload-tokens: traversal, absolute, state/, other rooms and bare files refused');
  check((await wk({ action: 'upload-tokens', jobId: J1, leaseId: L1, files: [{ path: 'media/x/a.exe', bytes: 10, contentType: 'application/x-msdownload' }] })).status === 400 && (await wk({ action: 'upload-tokens', jobId: J1, leaseId: L1, files: [{ path: 'manifest.json', bytes: 10, contentType: 'audio/mp4' }] })).status === 400, 'upload-tokens: only room media types; manifest must be JSON');

  // retained work (region-portable jobs): the pod's working files go to private Blob, confined to the job, until release
  const upBefore = upTok.length;
  const rtk = await wj({ action: 'retain-tokens', jobId: J1, leaseId: L1, files: [{ name: 'work.tar.gz.000', bytes: 500e6 }, { name: 'work.tar.gz.001', bytes: 120e6 }] });
  check(rtk.status === 200 && rtk.j.tokens.length === 2 && upTok.slice(upBefore).every((t) => t.pathname.startsWith(`writers/retained/${J1}/`) && t.contentType === 'application/gzip'), 'retain-tokens: one token per part, confined to writers/retained/<jobId>/, gzip only');
  const badParts = [[{ name: '../x', bytes: 1 }], [{ name: 'work.tar.gz/../../a', bytes: 1 }], [{ name: 'manifest.json', bytes: 1 }], [{ name: 'work.tar.gz', bytes: 0 }], [{ name: 'work.tar.gz', bytes: 9e9 }], [{ name: 'work.tar.gz', bytes: 5 }, { name: 'work.tar.gz', bytes: 5 }], []];
  check((await Promise.all(badParts.map((f) => wk({ action: 'retain-tokens', jobId: J1, leaseId: L1, files: f }).then((r) => r.status)))).every((x) => x === 400) && badParts.every((f) => typeof retainParts(f) === 'string'), 'retain-tokens: traversal, other names, empty, oversize and duplicate parts refused');
  check((await wk({ action: 'retain-tokens', jobId: J1, leaseId: 'x'.repeat(24), files: [{ name: 'work.tar.gz', bytes: 5 }] })).status === 409, 'retain-tokens: a stale lease is refused');
  check((await wj({ action: 'retained', jobId: J1, leaseId: L1, files: [{ name: 'work.tar.gz.000', bytes: 500e6 }] })).status === 409 && !jobOf(J1).retained, 'retained: refused until the part is actually in storage');
  retainedStore.set(`writers/retained/${J1}/work.tar.gz.000`, 500e6); retainedStore.set(`writers/retained/${J1}/work.tar.gz.001`, 120e6);
  check((await wj({ action: 'retained', jobId: J1, leaseId: L1, files: [{ name: 'work.tar.gz.000', bytes: 499e6 }] })).status === 409, 'retained: a size mismatch is refused');
  const rtd = await wj({ action: 'retained', jobId: J1, leaseId: L1, files: [{ name: 'work.tar.gz.000', bytes: 500e6 }, { name: 'work.tar.gz.001', bytes: 120e6 }] });
  check(rtd.status === 200 && jobOf(J1).retained?.bytes === 620e6 && jobOf(J1).retained?.parts.length === 2 && jobOf(J1).history!.some((h) => h.event === 'retained'), 'retained: parts + bytes recorded on the job (names and sizes only)');
  const signedBefore = signed.length;
  const rtu = await wj({ action: 'retained-url', jobId: J1, leaseId: L1 });
  check(rtu.status === 200 && rtu.j.parts.length === 2 && signed.slice(signedBefore).every((pn) => pn.startsWith(`writers/retained/${J1}/`)) && Date.parse(rtu.j.expiresAt) - clock === 10 * 60 * 1000, 'retained-url: signed GETs of exactly the job parts, 10 min (a resume / re-render)');
  const reclaimView = await wj({ action: 'claim', worker: 'pod:a1', jobId: J1 });
  check(reclaimView.j.claimed.retained?.bytes === 620e6 && !JSON.stringify(reclaimView.j.claimed.retained).includes('writers/'), 'claim view: tells the pod retained work exists (sizes only, no storage paths)');

  // room-ready: links, never releases
  check((await wk({ action: 'room-ready', jobId: J1, leaseId: L1, roomId: R1, verdict: 'release', reviewRef: `writers/rooms/${R1}/REVIEW.json` })).status === 409, 'room-ready: refused until the manifest is uploaded');
  rooms.add(R1); reviews.add(`writers/rooms/${R1}/REVIEW.json`);
  check((await wk({ action: 'room-ready', jobId: J1, leaseId: L1, roomId: ROOM, verdict: 'release' })).status === 400, "room-ready: another room's id (room 001) -> 400");
  const rr = await wj({ action: 'room-ready', jobId: J1, leaseId: L1, roomId: R1, verdict: 'release', reviewRef: `writers/rooms/${R1}/REVIEW.json` });
  const rp = await erinP(EP[0]);
  check(rr.status === 200 && rr.j.released === false && rp.roomId === R1 && rp.releasedAt === null && !rp.release && rp.status === 'table_read' && jobOf(J1).status === 'review' && jobOf(J1).verdict === 'release' && shelfJob(J1) === 'Final listen by our team', 'ROOM-READY: project linked to the room, NOT released (no releasedAt, no release record), shelf at Table read, job review');
  check(!writerView((await ad(erin).readAccount(eid))!.value, clock).projects.find((p) => p.projectId === EP[0])!.released && writerView((await ad(erin).readAccount(eid))!.value, clock).projects.find((p) => p.projectId === EP[0])!.roomId === null && roomOpenRule({ staff: false, roomId: R1, accessGrant: false, account: (await ad(erin).readAccount(eid))!.value }) === false, 'ROOM-READY: the writer still cannot see or open the room');
  const rr2 = await wj({ action: 'room-ready', jobId: J1, leaseId: L1, roomId: R1, verdict: 'release', reviewRef: `writers/rooms/${R1}/REVIEW.json` });
  check(rr2.status === 200 && rr2.j.already === true, 'room-ready: idempotent repeat');
  check((await wk({ action: 'status', jobId: J1, leaseId: L1, step: 'table_read' })).status === 409 && (await wk({ action: 'claim', worker: 'pod:a1', jobId: J1 })).status === 409 && jobOf(J1).attempt === 1, 'a finished (review) job: no more status calls, never re-claimed, no new attempt');
  // fix (operator 2026-12-13): reopen a built, unreleased room by name to re-voice flagged lines
  check((await wk({ action: 'claim', worker: 'fix:a1', fix: true })).status === 400, 'fix: must name the job');
  const fx = await wj({ action: 'claim', worker: 'fix:a1', jobId: J1, fix: true });
  const LF = fx.j.claimed?.leaseId as string;
  check(fx.status === 200 && fx.j.claimed.attempt === 2 && fx.j.claimed.roomId === R1 && jobOf(J1).status === 'running' && jobOf(J1).history!.some((h) => h.event === 'reopened for fixes') && (await erinP(EP[0])).status === 'table_read' && !(await erinP(EP[0])).releasedAt, 'fix: an unreleased room reopens (attempt 2, same room, shelf kept, still unreleased)');
  check(fx.j.claimed.retained?.bytes === 620e6 && (await wj({ action: 'retained-url', jobId: J1, leaseId: LF })).status === 200, 'fix: the retained work is fetchable on the fix lease');
  check(fx.j.claimed.released === false && fx.j.claimed.revision === null && fx.j.claimed.live === null && !jobOf(J1).revision && (await wk({ action: 'upload-tokens', jobId: J1, leaseId: LF, files: [{ path: 'manifest.json', bytes: 9000, contentType: 'application/json' }] })).status === 200 && (await wk({ action: 'upload-tokens', jobId: J1, leaseId: LF, files: [{ path: 'manifest.next.json', bytes: 9000, contentType: 'application/json' }] })).status === 400, 'LIVING: an UNRELEASED room is unchanged (no revision, manifest.json uploads as today, no staged manifest)');
  const rr3 = await wj({ action: 'room-ready', jobId: J1, leaseId: LF, roomId: R1, verdict: 'release', reviewRef: `writers/rooms/${R1}/REVIEW.json` });
  check(rr3.status === 200 && jobOf(J1).status === 'review' && rr3.j.released === false, 'fix: room-ready returns the job to review, still unreleased');
  const staffRel = await accountsPOST(jpost('accounts', { action: 'release', accountId: eid, projectId: EP[0], roomId: R1 }, staff), ad(staff, { roomExists: async (r) => rooms.has(r) }));
  check(staffRel.status === 200 && !!(await erinP(EP[0])).releasedAt && (await erinP(EP[0])).status === 'room_ready', 'release stays with staff: their release of the linked room then opens it');
  check((await wk({ action: 'claim', worker: 'pod:a1', jobId: J1 })).status === 409 && jobOf(J1).status === 'review', 'a released room is never reopened by a plain claim (only as a fix / revision)');

  // ---------------------------------------------------------------- living rooms (operator 2026-12-13)
  const sha = (p: string) => ({ 'read/full.m4a': 'a1', 'voices/a.m4a': 'a2', 'read/s01.m4a': 'a3', 'foley/s01.m4a': 'a4', 'covers/cv1.png': 'a5', 'covers/cv1_t.webp': 'a6', 'covers/cv2.png': 'a7' } as Record<string, string>)[p];
  const withSha = (m: RoomManifest): RoomManifest => JSON.parse(JSON.stringify(m), (k, v) => (v && typeof v === 'object' && typeof v.path === 'string' && sha(v.path) ? { ...v, sha256: sha(v.path) } : v));
  const ML = withSha({ ...M, roomId: R1, read: { ...M.read, title: 'Full-cast table read v0.1' } });
  const MLT = JSON.stringify(ML);
  roomDocs.set(`${R1}/manifest.json`, MLT);
  const rv = await wj({ action: 'claim', worker: 'fix:a1', jobId: J1, fix: true });
  const LR = rv.j.claimed?.leaseId as string;
  const ep0 = await erinP(EP[0]);
  check(rv.status === 200 && rv.j.claimed.released === true && rv.j.claimed.revision?.version === 'v0.2' && rv.j.claimed.revision?.base === 'v0.1' && jobOf(J1).revision?.version === 'v0.2' && jobOf(J1).history!.some((h) => h.event === 'reopened for revision v0.2'), 'LIVING: claim fix on a RELEASED room ok -> revision v0.2 of v0.1');
  check(rv.j.claimed.live.length === 7 && rv.j.claimed.live.some((x: any) => x.path === 'read/full.m4a' && x.sha256 === 'a1') && !JSON.stringify(rv.j.claimed).includes('writers/'), 'LIVING: the claim carries the live media map (path + sha256, no storage paths) so unchanged files are reused');
  check(!!ep0.releasedAt && ep0.status === 'room_ready' && ep0.roomId === R1 && writerView((await ad(erin).readAccount(eid))!.value, clock).projects.find((p) => p.projectId === EP[0])!.released && roomOpenRule({ staff: false, roomId: R1, accessGrant: false, account: (await ad(erin).readAccount(eid))!.value }), 'LIVING: during a revision the writer keeps the room (still released, shelf Room ready, still opens)');
  check((await wk({ action: 'status', jobId: J1, leaseId: LR, step: 'reading' })).status === 200 && (await erinP(EP[0])).status === 'room_ready', 'LIVING: status calls never move a released shelf');
  check((await wk({ action: 'purged', jobId: J1 })).status === 409 && !jobOf(J1).purge, 'LIVING: the working files cannot be purged while a revision runs');
  const badRev = ['manifest.json', 'REVIEW.json', 'media/read/full.m4a', 'media/v0.1/read/full.m4a', 'media/v0.3/read/full.m4a', 'REVIEW.v0.3.json', 'manifest.v0.1.json', 'media/v0.2/../x.m4a'];
  const badRevS = await Promise.all(badRev.map((p) => wk({ action: 'upload-tokens', jobId: J1, leaseId: LR, files: [{ path: p, bytes: 10, contentType: p.endsWith('.json') ? 'application/json' : 'audio/mp4' }] }).then((r) => r.status)));
  check(badRevS.every((x) => x === 400) && badRev.every((p) => revisionObjectPath(p, 'v0.2') === null), 'LIVING: a revision can NEVER upload manifest.json, REVIEW.json, a live media key or another version');
  const upB = upTok.length;
  const rut = await wj({ action: 'upload-tokens', jobId: J1, leaseId: LR, files: [{ path: 'media/v0.2/read/full.m4a', bytes: 140e6, contentType: 'audio/mp4' }, { path: 'REVIEW.v0.2.json', bytes: 900, contentType: 'application/json' }, { path: 'manifest.next.json', bytes: 9000, contentType: 'application/json' }] });
  check(rut.status === 200 && upTok.slice(upB).map((t) => t.pathname).join() === [`writers/rooms/${R1}/media/v0.2/read/full.m4a`, `writers/rooms/${R1}/REVIEW.v0.2.json`, `writers/rooms/${R1}/manifest.next.json`].join(), 'LIVING: revision uploads go to version-scoped media keys + REVIEW.v0.2.json + manifest.next.json');
  check((await wk({ action: 'upload-tokens', jobId: J1, leaseId: LR, files: [{ path: 'manifest.next.json', bytes: 9, contentType: 'audio/mp4' }] })).status === 400, 'LIVING: the staged manifest must be JSON');
  // a run that started UNRELEASED and found the room released mid-run is fenced off the live manifest
  { const cur = jobDocs.get(J1)!; const jj = JSON.parse(cur.body) as Job; jobDocs.set(J1, { body: JSON.stringify({ ...jj, revision: null }), etag: cur.etag });
    check((await wk({ action: 'upload-tokens', jobId: J1, leaseId: LR, files: [{ path: 'manifest.json', bytes: 9, contentType: 'application/json' }] })).status === 409, 'LIVING: a run released mid-way can no longer upload manifest.json (409, claim again as a revision)');
    jobDocs.set(J1, { body: JSON.stringify(jj), etag: cur.etag }); }
  const NEXT = withSha({ ...ML, read: { ...ML.read, title: 'Full-cast table read v0.2', full: { path: 'v0.2/read/full.m4a', type: 'audio/mp4', sha256: 'b1' } }, revision: { version: 'v0.2', summary: 'Re-voiced 3 lines <for Avery>', at: '2026-12-13T12:00:00Z' } } as RoomManifest);
  const NEXTT = JSON.stringify(NEXT);
  check((await wk({ action: 'room-ready', jobId: J1, leaseId: LR, roomId: R1, verdict: 'release', reviewRef: `writers/rooms/${R1}/REVIEW.v0.2.json` })).status === 409, 'LIVING: room-ready refused until manifest.next.json is uploaded (the live manifest does not count)');
  roomDocs.set(`${R1}/manifest.next.json`, NEXTT); reviews.add(`writers/rooms/${R1}/REVIEW.v0.2.json`);
  check((await wk({ action: 'room-ready', jobId: J1, leaseId: LR, roomId: R1, verdict: 'release', reviewRef: `writers/rooms/${R1}/REVIEW.json` })).status === 400, 'LIVING: a revision reviewRef must be its own REVIEW.v0.2.json (the release evidence is kept)');
  const rrv = await wj({ action: 'room-ready', jobId: J1, leaseId: LR, roomId: R1, verdict: 'release', reviewRef: `writers/rooms/${R1}/REVIEW.v0.2.json` });
  const ep1 = await erinP(EP[0]);
  check(rrv.status === 200 && rrv.j.staged === 'v0.2' && jobOf(J1).status === 'review' && ep1.revisions?.staged?.version === 'v0.2' && ep1.revisions?.staged?.summary === 'Re-voiced 3 lines for Avery' && ep1.revisions?.live === 'v0.1' && ep1.releasedAt === ep0.releasedAt && ep1.status === 'room_ready', 'LIVING: room-ready STAGES v0.2 on the project (live v0.1, release and shelf untouched)');
  check(roomDocs.get(`${R1}/manifest.json`) === MLT, 'LIVING: the live manifest is untouched by the whole revision run');
  // staged manifest never served to the writer
  const okBlob = async () => ({ statusCode: 200, stream: new Response('x').body, headers: new Headers({ 'content-length': '1' }) });
  const livingDeps = (vv: Viewer): Deps => ({ ...deps(vv), canOpen: async () => true, manifest: async () => ML, stagedManifest: async () => NEXT, blob: okBlob });
  const mreq = (f: string) => new Request(U('media', `r=${R1}&f=${f}`));
  check((await mediaGET(mreq('v0.2/read/full.m4a'), livingDeps(erin))).status === 404 && (await mediaGET(mreq('read/full.m4a'), livingDeps(erin))).status === 200, "LIVING: a writer never gets the staged revision's media (404); the live media plays");
  check((await mediaGET(mreq('v0.2/read/full.m4a'), livingDeps(staff))).status === 200 && (await mediaGET(mreq('v0.9/read/full.m4a'), livingDeps(staff))).status === 404, 'LIVING: staff preview streams staged media (only what the staged manifest lists)');
  check(manifestVariant(false, 'next') === 'live' && manifestVariant(true, 'next') === 'next' && manifestVariant(true, 'x') === 'live' && manifestVariant(true, ['next']) === 'live', 'LIVING: ?rev=next opens the staged manifest for staff only; a writer always gets the live room');
  // non-staff cannot publish / discard / roll back
  const rpost = (vv: Viewer, action: string) => accountsPOST(jpost('accounts', { action, accountId: eid, projectId: EP[0] }, vv), ad(vv));
  check((await Promise.all(['publish_revision', 'discard_revision', 'rollback_revision'].map((a) => rpost(erin, a).then((r) => r.status)))).every((x) => x === 403) && (await accountsPOST(jpost('accounts', { action: 'publish_revision', accountId: eid, projectId: EP[0] }, staff, ad, { origin: 'https://evil.example' }), ad(staff))).status === 403 && (await erinP(EP[0])).revisions?.staged?.version === 'v0.2', 'LIVING: writers (and cross-origin posts) cannot publish, discard or roll back');
  check((await rpost(staff, 'rollback_revision')).status === 409, 'LIVING: no earlier version yet -> nothing to roll back');
  // publish
  const pub = await rpost(staff, 'publish_revision');
  const ep2 = await erinP(EP[0]);
  check(pub.status === 200 && roomDocs.get(`${R1}/manifest.json`) === NEXTT && roomDocs.get(`${R1}/manifest.v0.1.json`) === MLT && !roomDocs.has(`${R1}/manifest.next.json`), 'LIVING: publish archives live as manifest.v0.1.json and promotes next -> live');
  const h0 = ep2.revisions?.history.at(-1);
  check(ep2.revisions?.live === 'v0.2' && ep2.revisions.staged === null && JSON.stringify(ep2.revisions.archived) === '["v0.1"]' && h0?.action === 'publish' && h0.version === 'v0.2' && h0.from === 'v0.1' && h0.by === 'staff:s@genovus.io' && h0.summary === 'Re-voiced 3 lines for Avery' && !!h0.at, 'LIVING: publish records {version, at, by, summary} on the project');
  check(roomVersionLabel(NEXT) === 'v0.2' && roomVersionLabel(ML) === 'v0.1' && NEXT.revision?.summary.startsWith('Re-voiced'), 'LIVING: the room shows its version (and the one-time Updated note) from the manifest');
  check((await rpost(staff, 'publish_revision')).status === 409 && roomDocs.get(`${R1}/manifest.json`) === NEXTT, 'LIVING: publish again -> 409, nothing changes');
  // rollback
  check(rollbackTarget(ep2.revisions!) === 'v0.1', 'LIVING: Roll back offers the previous archived version (v0.1)');
  const rb = await rpost(staff, 'rollback_revision');
  const ep3 = await erinP(EP[0]);
  check(rb.status === 200 && roomDocs.get(`${R1}/manifest.json`) === MLT && roomDocs.get(`${R1}/manifest.v0.2.json`) === NEXTT && roomDocs.get(`${R1}/manifest.v0.1.json`) === MLT && ep3.revisions?.live === 'v0.1' && ep3.revisions.history.at(-1)?.action === 'rollback' && ep3.revisions.history.at(-1)?.from === 'v0.2', 'LIVING: rollback restores v0.1 live, archives v0.2, records it');
  check((await rpost(staff, 'rollback_revision')).status === 409 && rollbackTarget(ep3.revisions!) === null, 'LIVING: nothing older than v0.1 -> no further rollback');
  // the next revision after a rollback never reuses v0.2's media keys
  const rv3 = await wj({ action: 'claim', worker: 'fix:a1', jobId: J1, fix: true });
  const L3R = rv3.j.claimed?.leaseId as string;
  check(rv3.status === 200 && rv3.j.claimed.revision?.version === 'v0.3' && rv3.j.claimed.revision?.base === 'v0.1' && (await wk({ action: 'upload-tokens', jobId: J1, leaseId: L3R, files: [{ path: 'media/v0.2/read/full.m4a', bytes: 9, contentType: 'audio/mp4' }] })).status === 400, 'LIVING: after a rollback the next revision is v0.3 (v0.2 keys stay untouched)');
  roomDocs.set(`${R1}/manifest.next.json`, JSON.stringify({ ...NEXT, revision: { ...NEXT.revision, version: 'v0.3' } }));
  check((await wj({ action: 'room-ready', jobId: J1, leaseId: L3R, roomId: R1, verdict: 'release', reviewRef: null })).status === 200 && (await erinP(EP[0])).revisions?.staged?.version === 'v0.3', 'LIVING: v0.3 staged');
  // discard
  const dropsBefore = droppedDocs.length;
  const ds = await rpost(staff, 'discard_revision');
  const ep4 = await erinP(EP[0]);
  check(ds.status === 200 && !roomDocs.has(`${R1}/manifest.next.json`) && roomDocs.get(`${R1}/manifest.json`) === MLT && ep4.revisions?.staged === null && ep4.revisions?.live === 'v0.1' && ep4.revisions.history.at(-1)?.action === 'discard' && ep4.revisions.history.at(-1)?.version === 'v0.3', 'LIVING: discard drops the staged manifest; the writer keeps v0.1');
  check(droppedDocs.slice(dropsBefore).every((k) => k.endsWith('/manifest.next.json')) && droppedDocs.every((k) => k.endsWith('/manifest.next.json')) && roomDocs.has(`${R1}/manifest.v0.2.json`), 'LIVING: only staged manifests are ever deleted (archives and media are kept)');
  check((await rpost(staff, 'discard_revision')).status === 409, 'LIVING: discard with nothing staged -> 409');
  const afterRb: Revisions = { live: 'v0.3', staged: null, archived: ['v0.1', 'v0.2'], history: [
    { version: 'v0.2', at: 't1', by: 's', summary: '', action: 'publish', from: 'v0.1' }, { version: 'v0.1', at: 't2', by: 's', summary: '', action: 'rollback', from: 'v0.2' },
    { version: 'v0.3', at: 't3', by: 's', summary: '', action: 'publish', from: 'v0.1' }] };
  check(rollbackTarget(afterRb) === 'v0.1', 'LIVING: publish v0.2, roll back, publish v0.3 -> Roll back offers v0.1 (the version live before), never the rejected v0.2');
  const pr: Revisions = { live: 'v0.2', staged: null, archived: ['v0.1', 'v0.10', 'v0.9'], history: [] };
  check(bumpVersion('v0.9') === 'v0.10' && cmpVersion('v0.10', 'v0.9') > 0 && rollbackTarget({ ...pr, live: 'v0.11' }) === 'v0.10' && nextRevisionVersion({ ...ep4, revisions: pr }) === 'v0.11' && revisionsOf({ ...ep4, revisions: undefined }).live === 'v0.1', 'LIVING: version arithmetic (v0.9 -> v0.10, never reuses the highest seen)');
  const rt2 = await wj({ action: 'retention', jobId: J1 });
  check(rt2.j.released === true && rt2.j.roomId === R1 && rt2.j.purged === null && rt2.j.retained?.bytes === 620e6, 'retention: once released, the retained work is due for deletion');
  const due = await wj({ action: 'retention' });
  check(due.status === 200 && JSON.stringify(due.j.due) === '[]', 'LIVING: by default a released room KEEPS its working files (nothing auto-due), so it can take revisions');
  const dueOn = await (await wk({ action: 'retention' }, `Bearer ${WTOK}`, wd({ purgeAfterRelease: () => true }))).json() as { due: string[] };
  check(JSON.stringify(dueOn.due) === JSON.stringify([J1]), 'retention (WRITERS_PURGE_AFTER_RELEASE=on): lists exactly the released jobs still holding work');
  retainedStore.set(`writers/retained/${J2}/work.tar.gz`, 7);
  const pg = await wj({ action: 'purged', jobId: J1 });
  check(pg.status === 200 && jobOf(J1).purge?.files === 2 && jobOf(J1).purge?.bytes === 620e6 && jobOf(J1).purge?.where.includes(`writers/retained/${J1}/`) && jobOf(J1).history!.some((h) => h.event === 'purged'), 'purged: the server deletes the retained parts and records it on the job (counts only)');
  check(![...retainedStore.keys()].some((k) => k.includes(J1)) && retainedStore.has(`writers/retained/${J2}/work.tar.gz`), "purged: only this job's parts are deleted");
  const pg2 = await wj({ action: 'purged', jobId: J1 });
  check(pg2.j.already === true && jobOf(J1).purge?.files === 2 && JSON.stringify((await wj({ action: 'retention' })).j.due) === '[]', 'purged: idempotent (the first record stands); nothing left due');
  check((await wj({ action: 'retained-url', jobId: J1, leaseId: L1 })).status !== 200, 'retained-url: nothing to fetch after the purge');
  const rvp = await wj({ action: 'claim', worker: 'fix:a1', jobId: J1, fix: true });
  check(rvp.status === 409 && /fresh build/.test(rvp.j.error) && jobOf(J1).status === 'review', 'LIVING: a revision of a room whose working files were purged -> clear 409 before any lease');

  // expiry + reclaim + stale lease fencing
  const c2 = await wj({ action: 'claim', worker: 'pod:a1' });
  const L2 = c2.j.claimed?.leaseId as string, R2 = c2.j.claimed?.roomId as string;
  check(c2.status === 200 && c2.j.claimed.jobId !== J1, 'claim (no jobId): takes the next queued job');
  const J2c = c2.j.claimed.jobId as string;
  await wk({ action: 'status', jobId: J2c, leaseId: L2, step: 'table_read' });
  clock += 31 * 60 * 1000;
  check((await wk({ action: 'status', jobId: J2c, leaseId: L2, step: 'table_read' })).status === 409, 'lease expired -> 409 (claim again)');
  const c3 = await wj({ action: 'claim', worker: 'pod:b2', jobId: J2c });
  const L3 = c3.j.claimed?.leaseId as string;
  check(c3.status === 200 && c3.j.claimed.attempt === 2 && L3 !== L2 && c3.j.claimed.roomId === R2 && jobOf(J2c).history!.some((h) => h.event === 'reclaimed'), 'RECLAIM: an expired lease is reclaimed by a new pod (attempt 2, same roomId)');
  const shelfBefore = (await ad(null).readAccount(jobOf(J2c).accountId))!.value.projects.find((p) => p.jobId === J2c)!.status;
  check(shelfBefore === 'table_read', 'RECLAIM: the shelf does not regress to Reading on a reclaim');
  check((await wk({ action: 'status', jobId: J2c, leaseId: L2, step: 'casting' })).status === 409 && (await wk({ action: 'fail', jobId: J2c, leaseId: L2, reason: 'zombie' })).status === 409 && (await wk({ action: 'upload-tokens', jobId: J2c, leaseId: L2, files: [{ path: 'manifest.json', bytes: 9, contentType: 'application/json' }] })).status === 409 && jobOf(J2c).status === 'running', 'STALE LEASE: the old pod can no longer write anything (409)');
  const f1 = await wj({ action: 'fail', jobId: J2c, leaseId: L3, reason: 'hosted voice refused 40 lines\nin a row' });
  check(f1.status === 200 && jobOf(J2c).status === 'failed' && jobOf(J2c).error === 'hosted voice refused 40 lines in a row' && shelfJob(J2c) === 'Held for a closer look by our team', "fail: job 'failed' with the reason (card: Held for a closer look)");
  check(((await wj({ action: 'fail', jobId: J2c, leaseId: L3, reason: 'again' })).j.already === true) && (await wk({ action: 'claim', worker: 'pod:c3', jobId: J2c })).status === 409, 'fail: idempotent; a failed job is only re-claimed with retry:true');
  const c4 = await wj({ action: 'claim', worker: 'pod:c3', jobId: J2c, retry: true });
  check(c4.status === 200 && c4.j.claimed.attempt === 3 && jobOf(J2c).status === 'running' && jobOf(J2c).error === null, 'retry: a failed job runs again on attempt 3');
  // attempts cap on unattended reclaims
  const capped = claimJob({ ...jobOf(J2c), attempt: MAX_ATTEMPTS, lease: { id: 'x'.repeat(24), by: 'p', until: new Date(0).toISOString() } }, { worker: 'pod:z', nowMs: clock, leaseMs: 1, leaseId: 'y'.repeat(24), roomId: 'r'.repeat(20), retry: false });
  check(!capped.ok && capped.status === 409, `claim: an expired job past ${MAX_ATTEMPTS} attempts is not reclaimed automatically`);
  // ETag conflict on the job doc is retried, not lost
  let conflictOnce = true;
  const flaky = wd({ writeJob: async (j, e) => { if (conflictOnce) { conflictOnce = false; const cur = jobDocs.get(j.jobId)!; jobDocs.set(j.jobId, { ...cur, etag: `j${++etagN}` }); return 'conflict'; } return wd().writeJob(j, e); } });
  const L4 = c4.j.claimed.leaseId as string;
  check((await wk({ action: 'status', jobId: J2c, leaseId: L4, step: 'table_read' }, `Bearer ${WTOK}`, flaky)).status === 200 && !conflictOnce, 'job writes: an ETag conflict is re-read and retried (mutateDoc)');
  check(typeof advanceProject((await ad(erin).readAccount(eid))!.value, 'nopenopenopenope', 'casting', clock) === 'string', 'advanceProject: unknown project refused');
}

// ---------------------------------------------------------------- landing (GEN-WRITERS-021-HERO-001): routing rules
{
  const E = (signedIn: boolean, staff: boolean, flagOn: boolean, preview: boolean) => writersEntry({ signedIn, staff, flagOn, preview });
  check(E(false, false, false, false) === 'join' && E(false, false, false, true) === 'join', 'landing: signed out + flag off -> /writers/join (today), ?preview=1 does nothing signed out');
  check(E(false, false, true, false) === 'landing' && E(false, false, true, true) === 'landing', 'landing: signed out + WRITERS_LANDING=on -> the landing');
  check(E(true, false, false, false) === 'shelf' && E(true, false, true, false) === 'shelf' && E(true, false, true, true) === 'shelf' && E(true, false, false, true) === 'shelf', 'landing: a signed-in writer always gets the shelf (flag or ?preview=1 never change it)');
  check(E(true, true, false, true) === 'landing' && E(true, true, true, true) === 'landing', 'landing: staff + ?preview=1 -> the landing (flag on or off)');
  check(E(true, true, false, false) === 'shelf' && E(true, true, true, false) === 'shelf', 'landing: staff without ?preview=1 -> the shelf');
  check(landingFlagOn('on') && landingFlagOn(' ON ') && !landingFlagOn('1') && !landingFlagOn('true') && !landingFlagOn('') && !landingFlagOn(undefined) && !landingFlagOn('off'), 'landing flag: only "on" turns it on (instant rollback = unset / off)');
  check(previewParam('1') && previewParam(['1', '0']) && !previewParam('true') && !previewParam(undefined) && !previewParam(['0', '1']), 'preview param: exactly ?preview=1');
  // sign-in hand-off: staff -> /go; everyone else -> /writers
  const staffV = { userId: 's', email: 'staff@example.test', staff: { role: 'admin', name: 'S' }, memberships: [], networks: [] } as unknown as Viewer;
  const agencyV = { userId: 'a', email: 'agent@example.test', staff: null, memberships: [{ slug: 'acme' }], networks: [] } as unknown as Viewer;
  const writerV = { userId: 'w', email: 'writer@example.test', staff: null, memberships: [], networks: [] } as unknown as Viewer;
  check(afterJoin(!!staffV.staff) === '/go', 'join hand-off: staff signing in via /writers/join -> /go (their normal home), not the shelf');
  check(afterJoin(!!writerV.staff) === '/writers' && afterJoin(!!agencyV.staff) === '/writers', 'join hand-off: writers (and anyone else who is not staff) -> /writers, as before');
  check(safeNext(JOIN_LANDING) === '/writers/enter' && safeNext(encodeURIComponent(JOIN_LANDING)) === '/writers/enter', 'join hand-off: /writers/enter passes safeNext (emailed button + code step)');
  const nc = readFileSync(new URL('../next.config.ts', import.meta.url), 'utf8');
  check(/source: '\/writers-room', destination: '\/writers', permanent: true/.test(nc) && /source: '\/writers-room\/:path\*', destination: '\/writers', permanent: true/.test(nc), 'redirect: /writers-room (and below) -> /writers, permanent (308)');
  const page = readFileSync(new URL('../app/writers/page.tsx', import.meta.url), 'utf8');
  check(/robots: \{ index: false, follow: false \}/.test(page), 'landing: /writers stays noindex');
}

// ---------------------------------------------------------------- landing: analytics sanitizer
{
  const T = Date.parse('2026-12-12T20:00:00Z');
  const SID = '0123456789abcdef0123456789abcdef';
  const S = (o: unknown) => sanitizeClientEvent(JSON.stringify(o), T);
  const lv = S({ event: 'landing_view', sid: SID, props: {} });
  check(!!lv && lv.event === 'landing_view' && lv.sid === SID && lv.at === '2026-12-12T20:00:00.000Z' && Object.keys(lv.props).length === 0 && lv.schema === 'writers.event/1', 'events: landing_view accepted (server time, anonymous sid)');
  check(S({ event: 'evil', sid: SID }) === null && S({ event: 'auth_complete', sid: SID }) === null && S({ event: 'first_script_activated', sid: SID }) === null, 'events: unknown and server-only names refused from the browser');
  const ap = S({ event: 'audition_play', sid: SID, props: { context: 'Betrayal', ready: false, title: 'My Script', email: 'a@b.c', file: 'draft.pdf', text: 'INT. HOUSE' }, email: 'x@y.z', url: 'https://x' });
  check(!!ap && JSON.stringify(ap.props) === '{"context":"Betrayal","ready":false}' && !JSON.stringify(ap).includes('@') && !JSON.stringify(ap).includes('Script') && !JSON.stringify(ap).includes('pdf'), 'events: audition_play keeps context + ready only; titles, emails, file names, script text dropped');
  check(S({ event: 'audition_play', sid: SID, props: { context: 'Romance' } }) === null && S({ event: 'audition_play', sid: SID }) === null, 'events: audition_play needs a known context (Affection | Betrayal | Threat)');
  const cta = S({ event: 'cta_click', sid: SID, props: { where: 'hero', href: '/writers/join?email=a@b.c' } });
  check(!!cta && JSON.stringify(cta.props) === '{"where":"hero"}' && JSON.stringify(S({ event: 'cta_click', sid: SID, props: { where: 'a@b.c' } })!.props) === '{}', 'events: cta_click keeps an allowlisted where only');
  check(S({ event: 'landing_view', sid: 'not-a-sid' })!.sid === null && S({ event: 'landing_view', sid: 'a@b.c' })!.sid === null && S({ event: 'landing_view', sid: SID.toUpperCase() })!.sid === null, 'events: a bad sid is dropped (32 lowercase hex only)');
  check(sanitizeClientEvent('{"event":"landing_view","pad":"' + 'x'.repeat(EVENT_MAX_BYTES) + '"}', T) === null, 'events: body over 1 KB refused');
  check(sanitizeClientEvent('not json', T) === null && sanitizeClientEvent('[]', T) === null && sanitizeClientEvent('', T) === null, 'events: bad JSON / array / empty refused');
  const se = serverEvent('auth_complete', 'bad sid', T);
  check(se.sid === null && Object.keys(se.props).length === 0 && serverEvent('first_script_activated', SID, T).sid === SID, 'events: server events carry no properties, only a valid sid');
  check(sidFromCookieHeader(`a=1; gv_as=${SID}; b=2`) === SID && sidFromCookieHeader('gv_as=a@b.c') === null && sidFromCookieHeader(null) === null, 'events: sid read from the gv_as cookie, validated');
  check(/^writers\/events\/2026-12-12\/2026-12-12T20-00-00-000Z-landing_view-[0-9a-f]{16}\.json$/.test(eventKey(lv!, '0011223344556677')), 'events: one private Blob object per event, by UTC day');
  const th = makeThrottle(3, 1000);
  check(th('ip', 0) && th('ip', 1) && th('ip', 2) && !th('ip', 3) && th('other', 3) && th('ip', 1500), 'events: per-IP throttle (window rolls)');
}

console.log(ok ? `\nALL ${n} PASS` : '\nFAILURES');
process.exit(ok ? 0 : 1);
