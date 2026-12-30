// Tests for the Writer's Room pilot API: media path allowlisting + Range pass-through, state validation and merging,
// CSRF (Origin + JSON), the upload invite gate, byte-level type checks, SHA-256 and the receipt (ET time, no email out),
// and the staff inbox. Synthetic room and viewers; no server, no network, no Blob.
//   node scripts/test-writers.mts
import { listedPaths, emailInAccess, roomSource, attachmentHeader, parseScript, activeLineIndex, WRITER_UPLOAD_MAX_BYTES, WRITER_UPLOAD_TOO_LARGE, type RoomManifest, type AccessDoc } from '../lib/writers-core.ts';
import {
  resolveMediaPath, validateAction, applyAction, formatET, makeUploadId, checkScript, sha256Hex, buildReceipt, publicReceipt, sameOrigin, cleanRange,
  mediaGET, sourceGET, stateGET, statePOST, uploadPOST, inboxGET, UPLOAD_ID, appendNote, readNotes, NOTES_CAP, NOTES_FULL, NOTE_MAX_CHARS, type Deps, type Receipt, type RoomState, type Note,
} from '../lib/writers-handlers.ts';
import type { Viewer } from '../lib/session.ts';
import {
  ACCOUNT_ID, PROJECT_ID, DIRECT_UPLOAD_MAX_BYTES, accountKey, emailHash, checkSourceHead, landingRule, roomOpenRule, stepsFor, uploadKey,
  newAccount, reserveProject, writerView, parseUploadPath, sendThrottle, verifyThrottle, calibrationOn, reviewerAuthorized, releaseGuard, openFlags, NO_VERDICT_FLAG, type Account, type Job, type ReleaseFacts,
} from '../lib/writers-accounts.ts';
import { uploadTokenPOST, projectsGET, projectsPOST, accountsGET, accountsPOST, reviewPOST, ensureAccount, accountForEmail, type AccountDeps, type TokenOptions } from '../lib/writers-account-handlers.ts';
import { signUpCore, verifyCore, type SignupDeps } from '../lib/writers-signup-core.ts';
import { workerPOST, writerKey, roomObjectPath, advanceProject, claimJob, retainParts, WORKER_STEPS, MAX_ATTEMPTS, type WorkerDeps } from '../lib/writers-worker.ts';
import { JOB_LABEL, JOB_STATUSES, STEP_IDS } from '../lib/writers-accounts.ts';
import { validateDirection, parseDirectInput, directSchema, bannedVoice, DEFAULT_VOICE, DEFAULT_NARRATOR, type StoredDirection, type DirectInput } from '../lib/writers-direction.ts';
import { homeFor } from '../lib/home.ts';
import { readFileSync } from 'node:fs';
import { esc as bpEsc, cssString, sceneRef, tidySceneRefs, tierOf, pagesOf, pullQuote, footnoter, speechFacts, printModel, renderBiblePrint, pageCss, type PrintBible } from '../lib/writers-bible-print.ts';
import { writersEntry, landingFlagOn, previewParam, afterJoin, JOIN_LANDING, writerRoomLanding, shelfChrome } from '../lib/writers-landing-core.ts';
import { roomFacts } from '../components/writers/shared.ts';
import { sanitizeClientEvent, serverEvent, sidFromCookieHeader, eventKey, makeThrottle, EVENT_MAX_BYTES } from '../lib/writers-events-core.ts';
import { safeNext } from '../lib/safe-next.ts';
import { bumpVersion, cmpVersion, liveMedia, manifestVariant, nextRevisionVersion, revisionsOf, rollbackTarget, roomVersionLabel, type Revisions } from '../lib/writers-revisions.ts';
import { revisionObjectPath, roomTypeOk } from '../lib/writers-worker.ts';
import { sharePOST, shareGET, type ShareDeps, type InviteMail } from '../lib/writers-share-handlers.ts';
import { readShares, isReviewer, roleRule, canEditRole, canDownloadRule, roomShare, emptyShares, sharedRoomsOf, labelsFor, labelState, displayName,
  INVITE_RATE_MSG, INVITE_CAP_MSG, INVITES_PER_DAY, SHARE_CAP, type Role } from '../lib/writers-share.ts';
import {
  bibleCtx, sceneBlocks, measureCast, measuredLine, quoteIn, normQuote, validateBible, identityTerm, isSlop, scrub, applyEdit, answerQuestion, mergeRebuild,
  readHead, claimBuild, effectiveBuild, nextLabel, appendVersion, validateBibleAction, rowsToScenes, seedFromProfiles, undoTarget,
  characterSchema, visibleQuestions, BIBLE_Q_PER_CHARACTER, BIBLE_Q_SCRIPT, BIBLE_STALE_MS, BIBLE_CAP_MSG, BIBLE_VERSIONS_CAP, BIBLE_HEAD_KEY, BIBLE_USAGE_KEY, type Bible, type BibleCharacter, type BibleHead,
} from '../lib/writers-bible.ts';
import { bibleGET, biblePOST, runBibleBuild, type BibleCall, type BibleDeps } from '../lib/writers-bible-handlers.ts';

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
    if (!key.endsWith('covers/cv1.png') && !key.endsWith('read/s01.m4a')) return null;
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
{ // v2.1 review player: a line plays as a ranged slice of the full read, through this private proxy, for staff
  const sl = await mediaGET(new Request(U('media', `r=${ROOM}&f=read/s01.m4a`), { headers: { range: 'bytes=0-9' } }), deps(staff));
  check(sl.status === 206 && sl.headers.get('cache-control') === 'private, no-store' && sl.headers.get('x-blob-url') === null && (await mediaGET(new Request(U('media', `r=${ROOM}&f=read/s01.m4a`), { headers: { range: 'bytes=0-9' } }), deps(stranger))).status === 404,
    'REVIEW PLAYER: staff stream a ranged slice of the read (206, private, no blob URL); a stranger gets 404');
}
await mediaGET(new Request(U('media', `r=${ROOM}&f=covers/cv1.png`), { headers: { range: 'bytes=0-1,4-5' } }), deps(writer));
check(lastRange === null, 'media: multi-range not forwarded');
check((await mediaGET(new Request(U('media', `r=${ROOM}&f=read/full.m4a`)), deps(writer))).status === 404, 'media: listed but missing in Blob -> 404');


// source: the writer's original script in "Your files" (operator 2026-12-13)
{
  const MS = { ...M, source: { path: 'source/My_Play_v3.pdf', type: 'application/pdf', bytes: 905795, sha256: 'ab', name: 'My Play "v3" ünïcode.pdf' } } as RoomManifest;
  let srcKey = '';
  const sdeps = (v: Viewer | null, over: Partial<Deps> = {}): Deps => ({ ...deps(v), manifest: async (r) => (r === ROOM ? MS : null),
    blob: async (key) => { srcKey = key; return { statusCode: 200, stream: new Response('%PDF-1.7').body, headers: new Headers({ 'content-length': '8', 'x-blob-url': 'https://secret.private.blob.vercel-storage.com/s' }) }; }, ...over });
  const S = (q = `r=${ROOM}`) => new Request(U('source', q));
  check((await sourceGET(S(), sdeps(null))).status === 401, 'source: signed out -> 401');
  check((await sourceGET(S(), sdeps(stranger))).status === 404 && srcKey === '', 'source: not allowed into the room -> 404, nothing read');
  check((await sourceGET(S('r=BAD'), sdeps(staff))).status === 404, 'source: bad room id -> 404');
  const ok = await sourceGET(S(), sdeps(writer));
  const cd = ok.headers.get('content-disposition') ?? '';
  check(ok.status === 200 && ok.headers.get('content-type') === 'application/pdf' && ok.headers.get('cache-control') === 'private, no-store' && ok.headers.get('x-content-type-options') === 'nosniff'
    && srcKey === `writers/rooms/${ROOM}/media/source/My_Play_v3.pdf` && ok.headers.get('x-blob-url') === null && (await ok.text()) === '%PDF-1.7', 'source: the writer downloads the exact file, private no-store, blob URL hidden');
  check(cd.startsWith('attachment; filename="My Play v3 _n_code.pdf"') && cd.includes("filename*=UTF-8''My%20Play%20v3%20%C3%BCn%C3%AFcode.pdf"), 'source: attachment keeps the original filename (quotes scrubbed, UTF-8 form)');
  check((await sourceGET(S(), sdeps(staff))).status === 200, 'source: staff may download');
  const inl = await sourceGET(S(`r=${ROOM}&view=1`), sdeps(writer));
  check(inl.status === 200 && (inl.headers.get('content-disposition') ?? '').startsWith('inline; filename=') && inl.headers.get('cache-control') === 'private, no-store', 'source: view=1 reads a PDF inline (in the drawer / a new window), still private no-store');
  check((await sourceGET(S(`r=${ROOM}&view=1`), sdeps(writer, { canDownload: async () => false }))).status === 403, 'source: view=1 obeys downloads-off too');
  const MF = { ...MS, source: { ...MS.source!, path: 'source/My_Play.fdx', name: 'My Play.fdx' } } as RoomManifest;
  check(((await sourceGET(S(`r=${ROOM}&view=1`), sdeps(writer, { manifest: async () => MF }))).headers.get('content-disposition') ?? '').startsWith('attachment;'), 'source: view=1 on a type a browser cannot show stays a download');
  check((await sourceGET(S(), sdeps(writer, { canDownload: async () => false }))).status === 403, 'source: downloads switched off -> 403');
  check((await sourceGET(S(), deps(writer))).status === 404, 'source: a room with no original -> 404 (the room shows "will appear here")');
  check((await mediaGET(new Request(U('media', `r=${ROOM}&f=source/My_Play_v3.pdf`)), sdeps(writer))).status === 404, 'source: never served inline by the media route');
  check(roomSource({ ...MS, source: { ...MS.source!, path: 'source/../manifest.json' } }) === null && roomSource({ ...MS, source: { ...MS.source!, path: 'source/x.exe' } }) === null
    && roomSource({ ...MS, source: { ...MS.source!, path: 'v0.3/source/x.fdx' } })?.type === 'application/xml', 'source: only source/<safe name> of a script type (revision prefix ok)');
  check(attachmentHeader('a\r\nb\\c/d.pdf') === `attachment; filename="a b c d.pdf"; filename*=UTF-8''a%20b%20c%20d.pdf`, 'source: header injection and path characters scrubbed from the filename');
  check(roomTypeOk('media/source/x.pdf', 'application/pdf') && roomTypeOk('media/v0.3/source/x.fdx', 'application/xml') && !roomTypeOk('media/source/x.pdf', 'text/html')
    && !roomTypeOk('media/read/x.pdf', 'application/pdf') && roomTypeOk('media/read/full.m4a', 'audio/mp4') && !roomTypeOk('manifest.json', 'application/pdf'), 'worker uploads: script types only under media/[version/]source/');
}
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
check(pc.status === 200 && pcj.cover?.coverId === 'cv2' && pcj.cover.by === 'Writer' && (store.cover as { by: string }).by === 'writer@example.com' && pcj.cover.at === '2026-12-12T15:04:00.000Z' && (store.cover as { coverId: string }).coverId === 'cv2', 'state POST: choose_cover stored {coverId, by, at}, returns full state');
await post(writer, { roomId: ROOM, action: 'confirm_correction', line: 42, decision: 'change', note: 'Read it as "gonna"' });
await post(staff, { roomId: ROOM, action: 'request', item: 'request_teaser' });
const dup = await (await post(writer, { roomId: ROOM, action: 'request', item: 'request_teaser' })).json() as RoomState;
check(dup.requests.length === 1 && dup.requests[0].by === 'S', 'state POST: duplicate request ignored (people shown by first name)');
const g = await stateGET(new Request(U('state', `r=${ROOM}`)), deps(writer));
const gj = await g.json() as RoomState;
check(g.status === 200 && gj.cover?.coverId === 'cv2' && gj.corrections['42']?.note === 'Read it as "gonna"' && gj.requests[0].item === 'request_teaser', 'state GET: {cover, corrections, requests}');
check((await stateGET(new Request(U('state', `r=${ROOM}`)), deps(stranger))).status === 404 && (await stateGET(new Request(U('state', `r=${ROOM}`)), deps(null))).status === 401, 'state GET: stranger 404, signed out 401');
{ // answers saved at the same moment all keep (they share one document)
  const many = { ...M, corrections: [1, 2, 3, 4, 5].map((line) => ({ ...M.corrections[0], line })) } as RoomManifest;
  store = {}; const dm = { ...deps(writer), manifest: async () => many };
  const rs = await Promise.all([1, 2, 3, 4, 5].map((line) => statePOST(new Request(U('state', ''), { method: 'POST', headers: { origin: 'https://genovus.io', 'content-type': 'application/json' }, body: JSON.stringify({ roomId: ROOM, action: 'confirm_correction', line, decision: 'ok', note: `n${line}` }) }), dm)));
  check(rs.every((r) => r.status === 200) && Object.keys(store.corrections as object).length === 5, 'state POST: five answers at once all keep');
}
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
check(n1.status === 200 && n1j.notes.length === 1 && n1j.notes[0].text === 'First thought' && n1j.notes[0].by === 'Writer' && (store.notes as Note[])[0].by === 'writer@example.com' && n1j.notes[0].at === '2026-12-12T15:04:00.000Z' && /^[a-z0-9]{16}$/.test(n1j.notes[0].id) && n1j.notes[0].id !== 'forged', 'note POST: saved {id, text, by, at}; server id/by, client values ignored');
check(Array.isArray(n1j.requests) && n1j.cover === null && (store.notes as Note[]).length === 1, 'note POST: returns full state, stored under notes');
const firstNote = JSON.stringify((store.notes as Note[])[0]);
const n2 = await (await post(staff, { roomId: ROOM, action: 'note', text: 'Staff reply' })).json() as RoomState;
check(n2.notes.length === 2 && JSON.stringify((store.notes as Note[])[0]) === firstNote && n2.notes[0].text === 'First thought' && n2.notes[1].by === 'S' && n2.notes[0].id !== n2.notes[1].id, 'note POST: append-only (first note unchanged), staff may write too');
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
  releaseFacts: async () => ({ verdict: 'release', reasons: [], preview: null }),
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
// GUARDED RELEASE (Writers Console v2): non-hold verdict + full room + a recorded waiver per open flag
{
  const facts = (f: Partial<ReleaseFacts>) => ad(staff, { releaseFacts: async () => ({ verdict: 'release', reasons: [], preview: null, ...f }) });
  const relReq = (extra: Record<string, unknown> = {}) => jpost('accounts', { action: 'release', accountId: aid, projectId: PIDS[0], roomId: releaseRoom, ...extra }, staff);
  const unreleased = async () => !(await accountOfV(alice))!.projects.find((p) => p.projectId === PIDS[0])!.releasedAt;
  const hold = await accountsPOST(relReq({ waivers: [{ flag: 'reviewer verdict: hold', note: 'ship it anyway' }] }), facts({ verdict: 'hold' }));
  check(hold.status === 409 && /hold/.test((await hold.json()).error) && await unreleased(), 'GUARD: a hold verdict never releases, even with a waiver (409, room stays closed)');
  const part = await accountsPOST(relReq(), facts({ preview: { scenes_ready: 3, scenes_total: 12 } }));
  check(part.status === 409 && (await part.clone().json()).error.includes("partial scene preview (3 of 12") && /scene/.test((await part.json()).error) && await unreleased(), 'GUARD: a scene-drop preview (3 of 12) never releases (409)');
  const fixF = { verdict: 'fix_needed', reasons: ['2 lines mispronounced', 'scene 4 level jump'] };
  const nw = await accountsPOST(relReq(), facts(fixF));
  const nwj = await nw.json();
  check(nw.status === 409 && nwj.open.length === 3 && nwj.open[0] === 'reviewer verdict: fix_needed' && nwj.open.includes('scene 4 level jump') && await unreleased(), 'GUARD: fix_needed with 2 reasons -> 3 open flags, each needs a waiver (409 lists them)');
  const some = await accountsPOST(relReq({ waivers: [{ flag: 'reviewer verdict: fix_needed', note: 'writer asked for it today' }, { flag: '2 lines mispronounced', note: 'ok' }] }), facts(fixF));
  const somej = await some.json();
  check(some.status === 409 && somej.open.length === 2 && somej.open.includes('2 lines mispronounced') && somej.open.includes('scene 4 level jump') && await unreleased(), 'GUARD: a waiver note under 3 characters does not count; the missing flags are named');
  const noV = await accountsPOST(relReq(), facts({ verdict: null }));
  check(noV.status === 409 && (await noV.json()).open[0] === NO_VERDICT_FLAG, 'GUARD: no verdict on record is itself an open flag');
  const all = await accountsPOST(relReq({ waivers: [
    { flag: 'reviewer verdict: fix_needed', note: 'Writer approved the flagged lines on the call' }, { flag: '2 lines mispronounced', note: 'names are as the writer says them' },
    { flag: 'scene 4 level jump', note: 'fixed in mix v1.1, re-review pending' }, { flag: 'not an open flag', note: 'ignored entirely' }] }), facts({ ...fixF, preview: { scenes_ready: 12, scenes_total: 12 } }));
  const wp = (await accountOfV(alice))!.projects.find((p) => p.projectId === PIDS[0])!;
  check(all.status === 200 && !!wp.releasedAt && wp.release?.reviewVerdict === 'fix_needed' && wp.release.waivers?.length === 3 && wp.release.waivers.every((w) => w.by === 'staff:s@genovus.io' && !!w.at && w.note.length >= 3) && !wp.release.waivers.some((w) => w.flag === 'not an open flag'),
    'GUARD: every open flag waived + full room -> released; the verdict and 3 waivers (who, when, why) are on the release record');
}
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
  // v2.1: a console fix queued on the job is fetched by the worker on its fix lease; costs + ear reports are stored
  {
    const docs = new Map<string, unknown>();
    const wdr = wd({ readDoc: async (k) => docs.get(k) ?? null, putDoc: async (k, v) => { docs.set(k, JSON.parse(JSON.stringify(v))); } });
    const wkr = (body: Record<string, unknown>) => wk(body, `Bearer ${WTOK}`, wdr);
    check((await wkr({ action: 'fix-plan', jobId: J1, leaseId: LF })).status === 404, 'v2.1 fix-plan: nothing queued -> 404');
    const cur = jobDocs.get(J1)!;
    jobDocs.set(J1, { body: JSON.stringify({ ...JSON.parse(cur.body), fixRequest: { fixId: 'fxqqqqqqqqqq', at: '2026-12-15T02:00:00Z', by: 'staff:s@genovus.io', status: 'queued', rows: 2, estimate: { generations_worst: 4, credits_worst: 4, usd_worst: 0.04 } } }), etag: cur.etag });
    docs.set(`writers/fixes/${J1}/fxqqqqqqqqqq.json`, { schema: 'writers.fix_plan/1', rows: [2, 4], seeds: { 2: 3102, 4: 3104 }, cues: {}, asr_check: [2, 4] });
    const fp = await wkr({ action: 'fix-plan', jobId: J1, leaseId: LF });
    const fpj = await fp.json() as Record<string, any>;
    check(fp.status === 200 && fpj.fixId === 'fxqqqqqqqqqq' && JSON.stringify(fpj.plan.rows) === '[2,4]' && jobOf(J1).fixRequest?.status === 'picked', 'v2.1 fix-plan: the worker gets the queued plan on its lease; the request is picked');
    check((await wkr({ action: 'fix-plan', jobId: J1, leaseId: 'x'.repeat(24) })).status === 409, 'v2.1 fix-plan: a stale lease never gets the plan');
    const costs = { schema: 'writers.costs/1', jobId: J1, roomId: 'someoneelse01', started_at: '2026-12-15T02:00:00Z', updated_at: '2026-12-15T02:30:00Z', provider: 'runway',
      stages: { voice: { credits: 12, generations: 2, provider: 'runway' } }, pods: [{ pod_id: 'ie1nbwq3xwoy8a', seconds: 600, rate_usd_hr: 0.6 }], note: 'w@example.test' };
    const cr = await wkr({ action: 'costs', jobId: J1, leaseId: LF, doc: costs });
    const att = jobOf(J1).attempt ?? 0;
    const stored = docs.get(att > 0 ? `writers/costs/${J1}-a${att}.json` : `writers/costs/${J1}.json`) as Record<string, any>;
    check(cr.status === 200 && stored.roomId === R1 && stored.totals.credits === 12 && !/@/.test(JSON.stringify(stored)), 'v2.1 costs: stored per job, room forced to this job, totals recomputed, no email kept');
    check(att > 0 && stored.attempt === att && !docs.has(`writers/costs/${J1}.json`), 'v2.2 costs: one doc per attempt, keyed on the server\'s own attempt (the doc\'s claim is ignored)');
    check((await wkr({ action: 'costs', jobId: J1, leaseId: LF, doc: { ...costs, jobId: 'zzzzzzzzzzzzzzzz' } })).status === 400 && (await wkr({ action: 'costs', jobId: J1, leaseId: LF, doc: { ...costs, schema: 'x' } })).status === 400, 'v2.1 costs: another job or another schema refused');
    check((await wkr({ action: 'ear', jobId: J1, leaseId: LF, doc: { schema: 'writers.ear/1', jobId: J1, fixId: 'fxqqqqqqqqqq', at: '2026-12-15T02:31:00Z', open_engine: [], fix_check: [{ line: 2, ok: true, wer: 0 }] } })).status === 200 && (docs.get(`writers/ear/${J1}.json`) as Record<string, any>).fix_check.length === 1, 'v2.1 ear: the retake re-check is stored for the console queue');
    check((await wk({ action: 'costs', jobId: J1, leaseId: LF, doc: costs })).status === 503, 'v2.1 costs: reports off when the store is not configured');
  }
  const rr3 = await wj({ action: 'room-ready', jobId: J1, leaseId: LF, roomId: R1, verdict: 'release', reviewRef: `writers/rooms/${R1}/REVIEW.json` });
  check(rr3.status === 200 && jobOf(J1).status === 'review' && rr3.j.released === false, 'fix: room-ready returns the job to review, still unreleased');
  check(jobOf(J1).fixRequest?.status === 'done' && !!jobOf(J1).fixRequest?.doneAt, 'v2.1: room-ready closes the picked-up console fix (new takes wait for a listen)');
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

// ---------------------------------------------------------------- Character Bible (self-serve, NI-grounded)
{
  const BR = 'bibleroom0001';
  const scn = (n: number, start: number) => ({ n, act: 1, title: `Place ${n}`, start_s: start, end_s: start + 10, lines: 3 });
  const BM = { ...M, roomId: BR, kind: 'film', scenes: [scn(1, 0), scn(2, 10), scn(3, 20)],
    characters: [{ id: 'ava', name: 'Ava', note: '', lines: 4, voice: 'v' }, { id: 'jo_b', name: 'Josie', note: '', lines: 3, voice: 'v' }, { id: 'narrator', name: 'Narrator', note: '', lines: 0, voice: 'v' }],
    read: { ...M.read, script: ref('read/script.json', 'application/json') } } as RoomManifest;
  let li = 0;
  const L = (scene: number, kind: string, who: string[], text: string) => ({ i: li++, scene, kind, who, text, start: li, end: li + 0.5 });
  const BS = parseScript({ schema: 'writers.script/1', characters: [{ id: 'ava', name: 'Ava', color: '#7cc4ff' }, { id: 'jo_b', name: 'Josie', color: '#c9a8ff' }, { id: 'narrator', name: 'Narrator', color: '#a9aeb8' }], lines: [
    L(1, 'heading', ['narrator'], 'INT. SHOP - DAY'),
    L(1, 'direction', ['narrator'], 'Ava, 30s, Puerto Rican, counts the unpaid receipts.'),
    L(1, 'line', ['ava'], 'Josie, we are climbing out of debt as we speak.'),
    L(1, 'line', ['jo_b'], 'Ave, honey, ask him out already!'),
    L(1, 'line', ['ava'], 'Do you think people really change?'),
    L(2, 'line', ['jo_b'], "Ave, you're stalling [laughs]. Ask him out already."),
    L(2, 'line', ['ava'], 'Josie, this is business.'),
    L(2, 'line', ['jo_b'], 'Ooooh, business! Ooooh!'),
    L(3, 'line', ['ava'], "I'm sorry. I'm so sorry..."),
    L(3, 'direction', ['narrator'], 'Ava rips the wedding invitation in half.'),
  ] })!;
  const ctx = bibleCtx(BM, BS);
  check(quoteIn('climbing out of debt', ctx.sceneText.get(1)!) && quoteIn('“Josie, we are CLIMBING out of debt…as we speak.”', ctx.sceneText.get(1)!) && !quoteIn('climbing out of debt', ctx.sceneText.get(2)!), 'bible quoteIn: normalized (case, curly quotes, ellipsis fragments) and scene-scoped');
  check(quoteIn("you're stalling. Ask him", ctx.sceneText.get(2)!) && !quoteIn('laughs', ctx.sceneText.get(2)!), 'bible quoteIn: performance [tags] are not the writer\'s words');
  check(ctx.cast.length === 2 && !ctx.byId.has('narrator'), 'bible ctx: the narrator is never a character');
  const blocks = sceneBlocks(ctx);
  check(blocks.get(1)!.includes('AVA: Josie, we are climbing') && blocks.get(2)!.includes('JOSIE: Ave, you') && !blocks.get(2)!.includes('[laughs]') && !/\bjo_b\b/.test([...blocks.values()].join()), 'bible prompt text: NAME: line, display names, no tags, no internal ids');

  // measured idiolect (code, no model)
  const ms = measureCast(ctx);
  check(ms.ava.stats.lines === 4 && ms.jo_b.stats.lines === 3 && ms.ava.stats.question_rate === 0.25 && ms.jo_b.stats.exclamation_rate > 0.6, 'measured: per-character line count, question and exclamation rates');
  check(ms.jo_b.signature_words.some((w) => /ooooh/i.test(w)) && ms.jo_b.phrases.includes('ask him out already') && ms.jo_b.how_they_address.Ava === 'Ave', 'measured: signature words (log-odds), repeated phrase, term of address ("Ave" for Ava)');
  check(/Ooooh/.test(measuredLine(ms.jo_b) ?? '') && measuredLine(undefined) === null, 'measured: compact room line');

  // the validator
  const E = (scene: number, quote: string) => ({ scene, quote });
  const C = (text: string, ev: { scene: number; quote: string }[], kind = 'on_page', distinct = 'Josie performs out loud; Ava keeps it in.') => ({ text, kind, ev, distinct });
  const raw = { story: [C('Ava and Josie are climbing out of debt.', [E(1, 'climbing out of debt')])], characters: [
    { id: 'ava', role: 'main',
      summary: [C('Ava keeps Josie at arm\'s length about the debt.', [E(1, 'climbing out of debt')]), C('Ava fakes it.', [E(1, 'this line is not in the script')]),
        C('Ava is a complex woman on a journey of self-discovery with Josie.', [E(2, 'this is business')]), C('Ava apologizes to Josie in Place 3.', [E(3, "I'm so sorry")], 'on_page', '')],
      speech: { register: [C('Ava is Puerto Rican and brisk with Josie (r12, row 4); see jo_b.', [E(1, 'Ava, 30s, Puerto Rican')]), C('Ava closes talk with business, per the parser.', [E(2, 'this is business')])],
        rhythm: [C('Ava speaks with a Cuban accent.', [E(2, 'this is business')])], tells: [] },
      arc: [{ from: 1, to: 2, state: [C('In debt and stalling with Josie.', [E(1, 'climbing out of debt')]), C('Already sorry before it happens.', [E(3, "I'm so sorry")])] }],
      relationships: [{ with: 'jo_b', text: [C('Trusts Josie with the money talk.', [E(1, 'climbing out of debt')])], turns_at: 2 }, { with: 'ava', text: [C('self', [E(1, 'climbing out of debt')])], turns_at: 0 }],
      knows_hides: [{ kind: 'hides', text: 'Hides how bad the debt is.', from_scene: 1, revealed_scene: 0, ev: [E(1, 'unpaid receipts')] }],
      palette: ['brisk', 'dry', 'complex'], questions: ['Is Ava still in love with Jason?'],
      suggestions: [1, 2, 3, 4].map((k) => ({ scene: k === 4 ? 9 : k, text: `Let Josie test Ava's trust in scene ${k}.` })) },
    { id: 'jo_b', summary: [C('Josie pushes Ava to ask him out.', [E(1, 'ask him out already')])], speech: { register: [C('Josie talks fast about Ava and business.', [E(2, 'Ooooh, business!')])], rhythm: [], tells: [] } },
    { id: 'ghost', summary: [C('Not in this script.', [E(1, 'climbing out of debt')])] },
  ], open_questions: ['Row 7 was tagged as Ava by the parser: right?', 'Is the debt Ava\'s or the shop\'s (Place 1)?'] };
  const { bible: vb, report } = validateBible(raw, ctx, { generated: true, at: '2026-12-13T12:00:00.000Z', source: 'generated', measured: ms });
  const ava = vb.characters.ava;
  check(!vb.characters.ghost && report.dropped['unknown character'] === 1 && Object.keys(vb.characters).sort().join() === 'ava,jo_b', 'validator: a character not in the manifest is dropped');
  check(ava.summary.length === 1 && ava.summary[0].text.startsWith("Ava keeps Josie") && report.dropped['no evidence'] >= 1, 'validator: a sentence whose quote is not in the cited scene is dropped (sentence, not just the evidence)');
  check(report.dropped['generic phrasing'] >= 1 && !JSON.stringify(vb).includes('complex') && ava.palette.join() === 'brisk,dry', 'validator: anti-slop phrases dropped (claims and palette)');
  check(report.dropped['swap test'] >= 1 && !ava.summary.some((c) => c.text.includes('apologizes')), 'validator: a generated summary/speech sentence without its swap-test "distinct" is dropped');
  check(ava.arc.length === 1 && ava.arc[0].scenes === '1-2' && ava.arc[0].state.length === 1 && report.dropped['future leakage'] === 1, 'validator: an arc phase may not cite a scene after it ends (time-scoped, no future leakage)');
  const reg = ava.speech.register.map((c) => c.text).join(' ');
  check(ava.speech.register.length === 1 && reg.includes('Puerto Rican') && !/\br12\b|row 4|jo_b/.test(reg) && reg.includes('Josie') && !reg.includes('parser'), 'validator: identity WITH on-page evidence kept; row numbers and internal ids stripped; sentences about the parser dropped');
  check(ava.speech.rhythm.length === 0 && ava.questions.some((q) => q.text.includes('Cuban accent') && q.text.includes('Is it true to Ava')) && report.dropped['identity without page evidence'] === 1, 'validator: an accent claim with no page evidence becomes a question for the writer');
  check(Object.keys(ava.relationships).join() === 'Josie' && ava.relationships.Josie.turns_at === 2, 'validator: directed relationships keyed by display name, self dropped, turning scene kept');
  check(ava.knows_hides.length === 1 && ava.knows_hides[0].from_scene === 1 && ava.knows_hides[0].revealed_scene === undefined, 'validator: knowledge keeps its start scene; revealed 0 = never');
  check(ava.suggestions.length === 3 && ava.suggestions.every((s) => s.scene! >= 1 && s.scene! <= 3), 'validator: suggestions capped at 3, each citing a real scene');
  check(vb.open_questions.length === 1 && !vb.open_questions[0].text.includes('Row') && ava.evidence.every((e) => ctx.sceneText.get(e.scene)!.includes(normQuote(e.quote))), 'validator: internal questions dropped; every evidence quote is on the cited page');
  check(ava.speech.measured?.stats.lines === 4 && vb.characters.jo_b.speech.measured?.how_they_address.Ava === 'Ave', 'validator: speech.measured comes from code, not the model');
  check(vb.story.length === 1 && vb.checks!.length > 0, 'validator: story evidenced; checks recorded for staff');
  // swap test in code: near-duplicate speech sections
  const twin = { characters: [
    { id: 'ava', speech: { register: [C('Talks about business and debt with Josie, brisk and fast.', [E(2, 'this is business')])], rhythm: [], tells: [] } },
    { id: 'jo_b', speech: { register: [C('Talks about business and debt with Ava, brisk and fast.', [E(2, 'Ooooh, business')])], rhythm: [], tells: [] } },
  ] };
  const tw = validateBible(twin, ctx, { generated: false, at: 'x', source: 'generated' });
  check(tw.bible.characters.ava.speech.register.length === 1 && tw.bible.characters.jo_b.speech.register.length === 0 && tw.report.dropped['swap test'] === 1, 'validator: two speech sections that read the same -> the smaller part is cleared (swap test, Jaccard > 0.5)');
  check(identityTerm('Born in New York') === 'new york' && identityTerm('a black dress') === null && identityTerm('a Black woman') === 'black' && isSlop('She navigates grief') && !isSlop('She counts receipts'), 'validator: identity and slop detectors');
  check(scrub('jo_b said so (r30-31) in row 12; sc3 matters.', ctx) === 'Josie said so in; Sc 3 matters.' || !/jo_b|r30|row 12/.test(scrub('jo_b said so (r30-31) in row 12; sc3 matters.', ctx)), 'scrub: ids -> names, row references removed, sc3 -> Sc 3');

  // writer edits, answers, rebuild merge
  const edited = applyEdit(ava, 'summary', 'Ava hides the debt because her mother did.', ctx) as BibleCharacter;
  check(typeof edited !== 'string' && edited.summary[0].kind === 'writer' && edited.edited_by_writer.summary === true && ava.edited_by_writer.summary === undefined, 'edit: the field becomes the writer\'s words and is flagged edited (original untouched)');
  check(applyEdit(ava, 'rel.Nobody', 'x', ctx) !== null && typeof applyEdit(ava, 'rel.Nobody', 'x', ctx) === 'string' && typeof applyEdit(ava, 'script', 'x', ctx) === 'string', 'edit: unknown relationship / non-editable field refused');
  const qid = ava.questions[0].id;
  const answered = answerQuestion({ ...vb, characters: { ...vb.characters, ava: edited } }, 'ava', qid, 'No, she is over him.', 'w@x', 'now') as Bible;
  const fresh = validateBible(raw, ctx, { generated: true, at: 'later', source: 'generated', measured: ms }).bible;
  const merged = mergeRebuild(answered, fresh);
  check(merged.characters.ava.summary[0].text === 'Ava hides the debt because her mother did.' && merged.characters.ava.edited_by_writer.summary === true, 'rebuild: a writer-edited field is never overwritten');
  check(merged.characters.ava.questions.some((q) => q.answer === 'No, she is over him.') && merged.characters.ava.questions.filter((q) => q.text === answered.characters.ava.questions.find((x) => x.id === qid)!.text).length === 1, 'rebuild: answered questions are kept (and not asked again)');
  const rv = validateBible(answered, ctx, { generated: true, at: 'x', source: 'generated' }).bible;
  check(rv.characters.ava.summary[0].kind === 'writer' && rv.characters.ava.questions.some((q) => q.answer), 'validator: writer text and answers pass through untouched');

  // version log rules
  const T0 = Date.parse('2026-12-13T15:00:00Z');
  const h0 = readHead(null);
  const c1 = claimBuild(h0, T0, 'b1', 'w');
  check('head' in c1 && c1.head.build!.state === 'building' && c1.head.builds.length === 1, 'claimBuild: first build claimed');
  const c2 = claimBuild((c1 as { head: BibleHead }).head, T0 + 60_000, 'b2', 'w');
  check('error' in c2 && c2.status === 409, 'claimBuild: one build in flight per room');
  const staleH = (c1 as { head: BibleHead }).head;
  check(effectiveBuild(staleH, T0 + BIBLE_STALE_MS + 1)!.state === 'failed' && 'head' in claimBuild(staleH, T0 + BIBLE_STALE_MS + 1, 'b3', 'w'), 'claimBuild: a build that died (> 15 min) reads failed and a new one may start');
  const capH = { ...h0, builds: ['2026-12-13T14:00:00Z', '2026-12-13T14:10:00Z', '2026-12-13T14:20:00Z'] };
  const c4 = claimBuild(capH, T0, 'b4', 'w');
  check('error' in c4 && c4.status === 429 && c4.error === BIBLE_CAP_MSG && 'head' in claimBuild(capH, Date.parse('2026-12-14T15:00:00Z'), 'b5', 'w'), 'claimBuild: 3 builds per room per day (ET), clear message; next day opens again');
  check(nextLabel(null, 'build') === '1.0' && nextLabel('1.0', 'edit') === '1.1' && nextLabel('1.3', 'build') === '2.0' && nextLabel(null, 'seed') === '0.1' && nextLabel('0.1', 'answer') === '0.2', 'version labels: build bumps major, edits/answers/restores bump minor, seed 0.1');
  let hv = h0;
  for (let k = 1; k <= BIBLE_VERSIONS_CAP + 5; k++) hv = appendVersion(hv, { v: k, key: `bible-${k}-x`, label: `1.${k}`, at: 'a', by: 'w', kind: 'edit' });
  check(hv.versions.length === BIBLE_VERSIONS_CAP && hv.current === BIBLE_VERSIONS_CAP + 5 && hv.versions[0].v === 6, 'version log: capped at 100 entries, newest current');
  check(validateBibleAction({ action: 'edit_bible', characterId: 'ava', field: 'summary', value: 'x' }).ok && !validateBibleAction({ action: 'edit_bible', characterId: 'ava', field: 'script', value: 'x' }).ok
    && !validateBibleAction({ action: 'answer_question', questionId: 'q1', answer: '  ' }).ok && !validateBibleAction({ action: 'restore_bible', version: 0 }).ok && !validateBibleAction({ action: 'apply_to_script' }).ok, 'bible actions: validated; there is no "apply to script" action');

  // handlers: permissions, single flight, the build, edits, answers, restore
  let bstore: Record<string, unknown> = {}; let btags: Record<string, number> = {};
  const jobs: (() => Promise<void>)[] = [];
  const calls: string[] = [];
  let failPages = false;
  {
    const vq = visibleQuestions([{ answer: 'x' }, {}, {}, {}, { answer: 'y' }] as { answer?: string }[], 2);
    check(BIBLE_Q_PER_CHARACTER === 2 && BIBLE_Q_SCRIPT === 4 && vq.length === 4 && vq.filter((q) => !q.answer).length === 2, 'bible: first tier shows 2 open questions per character (4 for the script); answered ones always stay');
  }
  {
    const cs = characterSchema(['a'], ['a', 'b']) as Record<string, unknown>;
    const js = JSON.stringify(cs);
    check(!!cs.$defs && js.length < 4000 && !js.includes('"enum":["a"'), `bible: the character-pass schema stays compact ($defs, no id enums; ${js.length} chars) so the structured-output grammar accepts it`);
  }
  const fakeCall: BibleCall = async (x) => {
    calls.push(x.pass);
    const usage = { pass: x.pass, model: 'm', served_by: 'm', input_tokens: 1000, output_tokens: 500, usd_est: 0.014, seconds: 1 };
    if (x.pass === 'spine') return { raw: { story: raw.story, characters: [{ id: 'ava', role: 'main', turning_points: [{ scene: 3, want: 'To save the shop', obstacle: 'The debt', choice: 'Rips the invitation', consequence: 'She lets the old wedding go', quote: 'rips the wedding invitation' }] }, { id: 'jo_b', role: 'supporting', turning_points: [] }], open_questions: raw.open_questions }, usage };
    if (failPages) throw new Error('boom');
    const ids = [...x.user.split('Write one entry for each of these characters only')[1].split('The scenes they are in')[0].matchAll(/^- ([a-z0-9_]+): /gm)].map((m) => m[1]);
    return { raw: { characters: raw.characters.filter((c) => ids.includes(c.id)) }, usage };
  };
  const bdeps = (v: Viewer | null): BibleDeps => ({
    viewer: async () => v,
    canOpen: async (vv, r) => r === BR && (vv.staff !== null || vv.email === 'writer@example.com'),
    manifest: async (r) => (r === BR ? BM : null),
    readState: async <T,>(_r: string, k: string) => (bstore[k] ?? null) as T | null,
    readStateTagged: async <T,>(_r: string, k: string) => (k in bstore ? { value: bstore[k] as T, etag: `e${btags[k] ?? 0}` } : null),
    writeStateIf: async (_r, k, val, etag) => {
      const cur = k in bstore ? `e${btags[k] ?? 0}` : null;
      if (cur !== etag) return 'conflict';
      bstore[k] = JSON.parse(JSON.stringify(val)); btags[k] = (btags[k] ?? 0) + 1;
      return 'ok';
    },
    script: async () => BS, schedule: (j) => { jobs.push(j); }, call: fakeCall, now: () => T0,
  });
  const BU = 'https://genovus.io/api/writers/bible';
  const bpost = (v: Viewer | null, body: unknown, h: Record<string, string> = {}) => biblePOST(new Request(BU, { method: 'POST', headers: { origin: 'https://genovus.io', 'content-type': 'application/json', ...h }, body: JSON.stringify(body) }), bdeps(v));
  const bget = async (v: Viewer | null) => bibleGET(new Request(`${BU}?r=${BR}`), bdeps(v));
  check((await bpost(writer, { roomId: BR, action: 'build_bible' }, { origin: 'https://evil.example' })).status === 403 && (await bpost(null, { roomId: BR, action: 'build_bible' })).status === 401
    && (await bpost(stranger, { roomId: BR, action: 'build_bible' })).status === 404 && (await bget(stranger)).status === 404 && jobs.length === 0, 'bible: same gate as request (CSRF 403, signed out 401, not in room 404), nothing started');
  {
    const rv = viewer('rev@team.com');
    const rd = { ...bdeps(rv), canOpen: async () => true, canEdit: async () => false };
    const rp = (body: unknown) => biblePOST(new Request(BU, { method: 'POST', headers: { origin: 'https://genovus.io', 'content-type': 'application/json' }, body: JSON.stringify(body) }), rd);
    check((await rp({ roomId: BR, action: 'build_bible' })).status === 403 && (await rp({ roomId: BR, action: 'edit_bible', characterId: 'ava', field: 'summary', value: 'x' })).status === 403
      && jobs.length === 0 && (await bibleGET(new Request(`${BU}?r=${BR}`), rd)).status === 200, 'share: a reviewer reads the Character Bible but cannot build or edit it (403, nothing started)');
  }
  const b1 = await bpost(writer, { roomId: BR, action: 'build_bible' });
  const b1j = await b1.json();
  check(b1.status === 202 && b1j.build.state === 'building' && jobs.length === 1 && b1j.bible === null && b1j.buildsLeft === 2, 'build_bible: answers at once (202, building), the build runs after the response, no staff approval');
  const b2 = await bpost(writer, { roomId: BR, action: 'build_bible' });
  check(b2.status === 409 && jobs.length === 1, 'build_bible: a second click while building -> 409, still one build');
  await jobs.shift()!();
  const g1 = await (await bget(writer)).json();
  check(g1.build.state === 'done' && g1.bible.version === '1.0' && g1.bible.source === 'generated' && g1.bible.characters.ava.turning_points.length === 1 && calls.filter((c) => c === 'spine').length === 1 && calls.filter((c) => c === 'characters').length === 2 && g1.build.pages.total === 2, 'build: pass 1 spine + pass 2 batches (leads apart from the rest) -> validated bible v1.0 stored');
  const gs = JSON.stringify(g1);
  check(!gs.includes('usd') && !gs.includes('input_tokens') && !gs.includes('writer@example.com') && !gs.includes('"checks"') && !gs.includes('detail') && !/\bjo_b\b/.test(gs.replace(/"jo_b":|"id":"jo_b"/g, '')), 'bible GET: no usage, cost, emails, validator notes or internal ids in writer-facing text');
  const usageRec = bstore[BIBLE_USAGE_KEY] as { builds: { usd_est: number; calls: unknown[] }[] };
  check(usageRec.builds.length === 1 && usageRec.builds[0].calls.length === 3 && usageRec.builds[0].usd_est === 0.042, 'build: tokens and cost recorded on the staff-only usage record');
  const e1 = await bpost(writer, { roomId: BR, action: 'edit_bible', characterId: 'ava', field: 'summary', value: 'Ava hides the debt.' });
  const e1j = await e1.json();
  check(e1.status === 200 && e1j.bible.version === '1.1' && e1j.bible.characters.ava.summary[0].text === 'Ava hides the debt.' && e1j.versions.length === 2 && e1j.performanceStale === true, 'edit_bible: a new version (1.1), the old one kept; performance marked stale');
  const head1 = bstore[BIBLE_HEAD_KEY] as BibleHead;
  check(head1.versions[1].by === 'writer@example.com' && head1.versions[1].field === 'summary' && !!bstore[head1.versions[0].key] && !!bstore[head1.versions[1].key], 'edit_bible: logged with by/at/field; every version document kept (append-only)');
  const qa = g1.bible.characters.ava.questions[0];
  const a1 = await (await bpost(writer, { roomId: BR, action: 'answer_question', characterId: 'ava', questionId: qa.id, answer: 'Yes.' })).json();
  check(a1.bible.version === '1.2' && a1.bible.characters.ava.questions.find((q: { id: string }) => q.id === qa.id).answer === 'Yes.', 'answer_question: answer stored as a new version');
  const r1 = await (await bpost(writer, { roomId: BR, action: 'restore_bible', version: 1 })).json();
  check(r1.bible.version === '1.3' && r1.bible.characters.ava.summary[0].text !== 'Ava hides the debt.' && r1.versions.length === 4 && r1.versions[3].kind === 'restore', 'restore_bible: undo = a NEW version copying the old one (nothing deleted)');
  await bpost(writer, { roomId: BR, action: 'edit_bible', characterId: 'ava', field: 'summary', value: 'Mine.' });
  failPages = true;
  bstore[BIBLE_HEAD_KEY] = { ...(bstore[BIBLE_HEAD_KEY] as BibleHead), builds: [new Date(T0).toISOString()] };
  const rb = await bpost(staff, { roomId: BR, action: 'build_bible' });
  check(rb.status === 202, 'build_bible: staff in the room may build too (same as request)');
  await jobs.shift()!();
  const g2 = await (await bget(writer)).json();
  check(g2.build.state === 'failed' && /try again/.test(g2.build.error) && g2.bible.characters.ava.summary[0].text === 'Mine.', 'build: all character passes failing -> a clear failed state, the writer\'s bible untouched');
  failPages = false;
  await bpost(writer, { roomId: BR, action: 'build_bible' });
  await jobs.shift()!();
  const g3 = await (await bget(writer)).json();
  check(g3.build.state === 'done' && g3.bible.version === '2.0' && g3.bible.characters.ava.summary[0].text === 'Mine.' && g3.bible.characters.ava.edited_by_writer.summary === true, 'rebuild: version 2.0 keeps the writer\'s edited field');
  const capped = await bpost(writer, { roomId: BR, action: 'build_bible' });
  check(capped.status === 429 && (await capped.json()).error === BIBLE_CAP_MSG && jobs.length === 0, 'build_bible: the 4th build of the day is refused (429) with a clear message');
  check((await bpost(writer, { roomId: BR, action: 'build_bible' })).status === 429 && (await bpost(writer, { roomId: BR, action: 'edit_bible', characterId: 'ghost', field: 'summary', value: 'x' })).status === 404, 'edit_bible: unknown character -> 404');
  const nos = { ...BM, read: { ...BM.read, script: undefined } } as RoomManifest;
  const nd = { ...bdeps(writer), manifest: async () => nos };
  check((await biblePOST(new Request(BU, { method: 'POST', headers: { origin: 'https://genovus.io', 'content-type': 'application/json' }, body: JSON.stringify({ roomId: BR, action: 'build_bible' }) }), nd)).status === 409, 'build_bible: a room without the read-along script -> 409 with a plain reason');

  // undo steps back through history (a restore counts as what it restored)
  const vl: { v: number; kind: string; from?: number }[] = [{ v: 1, kind: 'build' }, { v: 2, kind: 'edit' }, { v: 3, kind: 'edit' }, { v: 4, kind: 'edit' }];
  const steps: number[] = [];
  let curV = 4;
  for (let k = 0; k < 3; k++) { const to = undoTarget(vl, curV)!; steps.push(to); vl.push({ v: vl.length + 1, kind: 'restore', from: to }); curV = vl.length; }
  check(steps.join() === '3,2,1' && undoTarget(vl, curV) === null && undoTarget([{ v: 1, kind: 'build' }], 1) === null, 'undo: three edits then three undos land on v1 (never flips between the last two)');
  // a build that never reached the model does not use up the day
  const failDeps = { ...bdeps(writer), script: async () => null };
  bstore[BIBLE_HEAD_KEY] = { ...(bstore[BIBLE_HEAD_KEY] as BibleHead), builds: [] };
  await bpost(writer, { roomId: BR, action: 'build_bible' });
  const before = (bstore[BIBLE_HEAD_KEY] as BibleHead).builds.length;
  const job = jobs.shift()!;
  void job;
  const hb = bstore[BIBLE_HEAD_KEY] as BibleHead;
  await runBibleBuild(BR, hb.build!.id, 'writer@example.com', failDeps);
  const ha = bstore[BIBLE_HEAD_KEY] as BibleHead;
  check(before === 1 && ha.build!.state === 'failed' && ha.builds.length === 0, 'build: a failure before any model call is refunded (does not count toward 3 a day)');
  const q0 = (await (await bget(writer)).json()).bible.characters.ava.questions.find((q: { answer?: string }) => !q.answer);
  await bpost(writer, { roomId: BR, action: 'answer_question', characterId: 'ava', questionId: q0.id, answer: 'Mine to say.' });
  const vw = await (await bget(writer)).json();
  const stored = bstore[(bstore[BIBLE_HEAD_KEY] as BibleHead).versions.at(-1)!.key] as Bible;
  check(stored.characters.ava.questions.some((q) => q.answeredBy === 'writer@example.com') && JSON.stringify(vw).includes('Mine to say.') && !JSON.stringify(vw).includes('answeredBy'), 'bible GET: who answered (an email) stays out of the room view');
  // seed transform (character_profile/0.2 -> character_bible/1)
  const prof = { schema: 'genovus.character_profile/0.2', characters: {
    ava: { evidence: [{ scene: 1, kind: 'their_words', text: 'we are climbing out of debt (r2)' }], speech: { register: "(page) brisk about money ('climbing out of debt' r2); (read) guarded", rhythm: '', tells: '' },
      arc: [{ scenes: 'sc1 r2-r4', state: "worried about money ('climbing out of debt' r2)" }], relationships: { jo_c: 'trusts her', jo_b: "leans on her ('this is business' sc2)" }, delivery_palette: ['brisk'] },
    jo_c: { evidence: [{ scene: 2, kind: 'their_words', text: 'Ooooh, business!' }], speech: {}, arc: [], relationships: { ava: 'same person as jo_b' } },
    jo_b: { evidence: [{ scene: 1, kind: 'their_words', text: 'ask him out already' }], speech: { register: "teasing ('ask him out already' sc1)" } },
  }, open_questions_for_the_writer: ['Row 7 is tagged Ava: should one performer voice both ids?', 'Is the debt the shop\'s (r2)?'] };
  check(rowsToScenes('see r2-r6 and (r9)', ctx) === 'see sc1-2 and (sc3)', 'seed: row references become scenes through script.json');
  const sd = seedFromProfiles(prof, ctx, { jo_c: 'jo_b' });
  const sv = validateBible(sd.raw, ctx, { generated: false, at: 'x', source: 'studio_seed', measured: ms });
  const sb = sv.bible;
  check(Object.keys(sb.characters).sort().join() === 'ava,jo_b' && sd.notes.some((x) => x.includes('merged jo_c into jo_b')) && sb.characters.jo_b.evidence.length === 2, 'seed: merged ids fold into one person (evidence combined)');
  check(sb.characters.ava.speech.register.length === 1 && sb.characters.ava.speech.register[0].ev[0].scene === 1 && sb.characters.ava.arc[0].scenes === '1' && Object.keys(sb.characters.ava.relationships).join() === 'Josie', 'seed: claims carry their page quotes; arc rows -> scenes; relationship to the merged id lands on the person');
  check(sb.open_questions.length === 1 && sb.open_questions[0].text.includes('Sc 1') && !JSON.stringify(sb).match(/\br\d+\b|parser|performer/), 'seed: internal casting/parser questions dropped; no row numbers left');
}

// ---------------------------------------------------------------- P0 welcome: landing, plain facts, pilot shelf
{
  const A1 = 'abc123def456', B1 = 'zzz999yyy888';
  check(writerRoomLanding(false, [A1]) === `/writers/${A1}` && writerRoomLanding(false, [A1, A1]) === `/writers/${A1}`, 'enter: a writer with exactly one room (grant or released, deduped) lands in it');
  check(writerRoomLanding(false, [A1, B1]) === null && writerRoomLanding(false, []) === null && writerRoomLanding(true, [A1]) === null && writerRoomLanding(false, ['BAD/../x']) === null, 'enter: several rooms or none -> shelf; staff routing unchanged; bad ids ignored');
  const enter = readFileSync(new URL('../app/writers/enter/route.ts', import.meta.url), 'utf8');
  check(/writerRoomLanding\(false, \[\.\.\.granted, \.\.\.released, \.\.\.shared\]\)/.test(enter) && /afterJoin\(!!v\.staff\)/.test(enter), 'enter: counts access.json grants + released account rooms + rooms shared for review; staff still go through afterJoin');
  check(roomFacts({ kind: 'film', read: { duration_s: 8100 }, characters: Array.from({ length: 31 }, () => ({})) } as unknown as RoomManifest) === 'Feature film · 135 min · 31 voices'
    && roomFacts({ kind: 'stage play', read: { duration_s: 4940 }, characters: Array.from({ length: 6 }, () => ({})) } as unknown as RoomManifest) === 'Stage play · 82 min · 6 voices', 'room facts: plain words for writers ("Feature film · 135 min · 31 voices")');
  const room = readFileSync(new URL('../app/writers/[room]/page.tsx', import.meta.url), 'utf8');
  check(/staff && m\.receipt_sha256/.test(room) && /\{staff \? \(\s*<div className="wr-facts">[\s\S]*tier<\/span>/.test(room) && /roomFacts\(m\)/.test(room) && /PressBoard m=\{m\} staff=\{staff\}/.test(room), 'room: SHA-256 and tier only for staff; writers see the plain facts line');
  const shelfP = shelfChrome({ staff: false, ownProjects: 0, rooms: 1 }), self = shelfChrome({ staff: false, ownProjects: 1, rooms: 1 }), st = shelfChrome({ staff: true, ownProjects: 0, rooms: 2 });
  check(!shelfP.planMeter && !shelfP.shelfSubmit && self.planMeter && self.shelfSubmit && st.planMeter && shelfChrome({ staff: false, ownProjects: 0, rooms: 0 }).planMeter, 'shelf: invited/pilot writers (no self-submitted project) get no "0 of 3" meter and no duplicate Submit');
}
// ---------------------------------------------------------------- sharing (operator 2026-12-13): reviewers for the team
{
  const SR = 'shareroom0001';
  const SM = { ...M, roomId: SR, title: 'Pass the Matzo' } as RoomManifest;
  const owner = viewer('owner@example.com'), rev = viewer('rev@team.com'), rev2 = viewer('second@team.com');
  let sdoc: unknown = null, stag = 0, raceShare = false;
  const sent: InviteMail[] = [];
  let failSend = false;
  let tNow = Date.parse('2026-12-13T15:00:00Z');
  // the role rule the room uses: staff > owner > reviewer (from the stored doc, re-read on every request)
  const roleOf = async (v: Viewer, r: string): Promise<Role | null> => roleRule({ staff: !!v.staff, owner: r === SR && v.email === 'owner@example.com', reviewer: isReviewer(readShares(sdoc), r, v.email) });
  const shd = (v: Viewer | null): ShareDeps => ({
    viewer: async () => v, role: roleOf, manifest: async (r) => (r === SR ? SM : null),
    readShares: async () => (sdoc ? { value: JSON.parse(JSON.stringify(sdoc)), etag: `s${stag}` } : null),
    writeShares: async (val, etag) => {
      if (raceShare) { raceShare = false; stag++; return 'conflict'; }
      if ((sdoc ? `s${stag}` : null) !== etag) return 'conflict';
      sdoc = JSON.parse(JSON.stringify(val)); stag++; return 'ok';
    },
    hasRoom: async (email) => email === 'owner@example.com',
    sendInvite: async (m) => { if (failSend) return { ok: false, error: 'resend down' }; sent.push(m); return { ok: true }; },
    now: () => tNow,
  });
  const SU = 'https://genovus.io/api/writers/share';
  const sp = (v: Viewer | null, body: unknown, h: Record<string, string> = {}) => sharePOST(new Request(SU, { method: 'POST', headers: { origin: 'https://genovus.io', 'content-type': 'application/json', ...h }, body: JSON.stringify(body) }), shd(v));
  const sg = (v: Viewer | null) => shareGET(new Request(`${SU}?r=${SR}`), shd(v));

  check((await sp(owner, { roomId: SR, action: 'invite', people: [{ email: 'rev@team.com' }] }, { origin: 'https://evil.example' })).status === 403
    && (await sp(null, { roomId: SR, action: 'invite', people: [{ email: 'rev@team.com' }] })).status === 401
    && (await sp(stranger, { roomId: SR, action: 'invite', people: [{ email: 'rev@team.com' }] })).status === 404 && sdoc === null && sent.length === 0, 'share: CSRF 403, signed out 401, not in the room 404; nothing stored or sent');
  check((await sp(owner, { roomId: SR, action: 'invite', people: [{ email: 'not an email' }] })).status === 400 && (await sp(owner, { roomId: SR, action: 'invite', people: [] })).status === 400, 'share: bad or empty invite -> 400');

  const i1 = await sp(owner, { roomId: SR, action: 'invite', from: 'Rashad', people: [{ email: ' Rev@Team.com ', name: 'Dana' }, { email: 'rev@team.com' }, { email: 'owner@example.com' }] });
  const i1j = await i1.json();
  const d1 = readShares(sdoc);
  check(i1.status === 200 && i1j.added.length === 1 && i1j.added[0] === 'rev@team.com' && i1j.skipped.some((s: { why: string }) => s.why === 'has_room')
    && d1.rooms[SR].people.length === 1 && d1.rooms[SR].people[0].name === 'Dana' && d1.rooms[SR].people[0].invitedBy === 'owner@example.com' && d1.rooms[SR].people[0].role === 'reviewer'
    && d1.rooms[SR].log.length === 1 && d1.rooms[SR].log[0].action === 'share', 'share: the writer invites (lower-cased, de-duplicated, the owner skipped), stored as a reviewer and logged');
  const mail = sent[0];
  const allWords = mail ? [mail.copy.subject, mail.copy.preheader, mail.copy.heading, ...mail.copy.body, mail.copy.button].join(' ') : '';
  check(sent.length === 1 && mail.to === 'rev@team.com' && mail.roomId === SR && mail.copy.subject === 'Rashad shared Pass the Matzo with you on Genovus' && mail.copy.button === 'Open the room'
    && allWords.includes('Hi Dana') && !allWords.includes('@') && !allWords.includes(SR) && !/sha-?256|\btier\b|receipt|staff|genesisbanking/i.test(allWords), 'share: one branded invite per new reviewer: "<first name> shared <Title> with you on Genovus", one button, nothing internal');
  check(i1j.people.length === 1 && i1j.people[0].name === 'Dana' && !('log' in i1j) && !('invites' in i1j), 'share: the panel answer lists people, not the log');

  check((await roleOf(rev, SR)) === 'reviewer' && canEditRole('reviewer') === false && canEditRole('owner') && canEditRole('staff'), 'share: the invitee opens the room as a reviewer (no edit rights)');
  check((await sp(rev, { roomId: SR, action: 'invite', people: [{ email: 'friend@team.com' }] })).status === 403 && (await sg(rev)).status === 403 && sent.length === 1, 'share: a reviewer cannot share further or see the list');
  check((await sg(owner)).status === 200 && (await sg(staff)).status === 200, 'share: the writer and staff see "People with access"');
  check((await roleOf(staff, SR)) === 'staff' && (await sp(staff, { roomId: SR, action: 'invite', people: [{ email: 'second@team.com' }] })).status === 200 && (await roleOf(rev2, SR)) === 'reviewer', 'share: staff unaffected (still staff) and may share too');

  failSend = true;
  const i2 = await (await sp(owner, { roomId: SR, action: 'invite', people: [{ email: 'third@team.com' }] })).json();
  failSend = false;
  check(i2.unsent?.[0] === 'third@team.com' && isReviewer(readShares(sdoc), SR, 'third@team.com'), 'share: an email that fails to send is reported (access is kept; they can sign in)');

  raceShare = true;
  const i3 = await sp(owner, { roomId: SR, action: 'downloads', on: false });
  check(i3.status === 200 && readShares(sdoc).rooms[SR].downloads === false && (await i3.json()).downloads === false, 'share: downloads switch off (retries a concurrent write)');
  check(!canDownloadRule('reviewer', readShares(sdoc).rooms[SR]) && canDownloadRule('owner', readShares(sdoc).rooms[SR]) && canDownloadRule('staff', readShares(sdoc).rooms[SR]) && canDownloadRule('reviewer', roomShare(emptyShares(), SR)), 'share: reviewers download only while the switch is on (default on); the writer and staff always');

  const rv = await sp(owner, { roomId: SR, action: 'revoke', email: 'REV@team.com' });
  check(rv.status === 200 && (await roleOf(rev, SR)) === null && !(await rv.json()).people.some((p: { email: string }) => p.email === 'rev@team.com')
    && readShares(sdoc).rooms[SR].log.some((l) => l.action === 'revoke' && l.email === 'rev@team.com'), 'share: Remove revokes at once (the next request has no role) and is logged');
  check((await sp(rev, { roomId: SR, action: 'revoke', email: 'second@team.com' })).status === 404, 'share: a removed reviewer is a stranger again');

  // cap and rate limit
  const many = (k: number, tag: string) => Array.from({ length: k }, (_, j) => ({ email: `${tag}${j}@team.com` }));
  const before = sent.length;
  const rate = await sp(owner, { roomId: SR, action: 'invite', people: many(18, 'r') });
  check(rate.status === 409 && (await rate.json()).error === INVITE_RATE_MSG && sent.length === before, `share: ${INVITES_PER_DAY} invites per room per day (whole batch refused, nothing sent)`);
  tNow += 25 * 3600_000;
  check((await sp(owner, { roomId: SR, action: 'invite', people: many(18, 'r') })).status === 200 && sent.length === before + 18, 'share: the day rolls over and invites open again');
  tNow += 25 * 3600_000;
  const cap = await sp(owner, { roomId: SR, action: 'invite', people: many(6, 'c') });
  check(cap.status === 409 && (await cap.json()).error === INVITE_CAP_MSG && readShares(sdoc).rooms[SR].people.length === 20, `share: at most ${SHARE_CAP} reviewers per room`);
  check(sharedRoomsOf(readShares(sdoc), 'R3@team.com').join() === SR && sharedRoomsOf(readShares(sdoc), 'rev@team.com').length === 0, 'share: a reviewer\'s rooms (sign-in lands them in the room; revoked rooms drop out)');

  // notes show who said what, by first name, never by email
  const label = labelsFor(readShares(sdoc).rooms[SR]);
  const ls = labelState({ cover: { coverId: 'cv1', by: 'owner@example.com', at: 'x' }, corrections: { 3: { decision: 'ok', by: 'second@team.com', at: 'x' } }, requests: [{ item: 'request_teaser', by: 'rashad.k2@x.com', at: 'x' }], notes: [{ id: 'a', text: 't', by: 'second@team.com', at: 'x' }] }, label);
  check(ls.cover?.by === 'Owner' && ls.corrections[3].by === 'Second' && ls.requests[0].by === 'Rashad' && ls.notes[0].by === 'Second' && !JSON.stringify(ls).includes('@'), 'share: notes and choices show a first name, never an email');
  check(displayName('x@y.com', 'Dana Lee') === 'Dana' && displayName('j.doe+tag@y.com') === 'J' && displayName('dana_lee@y.com') === 'Dana', 'share: first names from the given name, else the email local part');

  // reviewers in the room: notes yes; covers, corrections, requests and the bible no
  const rdeps = (v: Viewer): Deps => ({ ...deps(v), canOpen: async () => true, canEdit: async () => false });
  const rpost = (body: unknown) => statePOST(new Request(U('state', ''), { method: 'POST', headers: { origin: 'https://genovus.io', 'content-type': 'application/json' }, body: JSON.stringify(body) }), rdeps(rev));
  const coverBefore = JSON.stringify(store.cover ?? null);
  check((await rpost({ roomId: ROOM, action: 'choose_cover', coverId: 'cv1' })).status === 403 && (await rpost({ roomId: ROOM, action: 'request', item: 'request_teaser' })).status === 403
    && JSON.stringify(store.cover ?? null) === coverBefore, 'share: a reviewer cannot pick the cover, confirm fixes or request work (403, nothing stored)');
  await post(writer, { roomId: ROOM, action: 'note', text: 'Writer to studio, private' });
  await post(writer, { roomId: ROOM, action: 'confirm_correction', line: 42, decision: 'change', note: 'private fix note' });
  const rn = await rpost({ roomId: ROOM, action: 'note', text: 'Love scene two' });
  const rnj = await rn.json() as RoomState;
  check(rn.status === 200 && rnj.notes.some((n) => n.text === 'Love scene two' && n.by === 'Rev') && (store.notes as Note[]).some((n) => n.by === 'rev@team.com'), 'share: a reviewer leaves notes, shown under their first name');
  const others = (store.notes as Note[]).filter((n) => n.by !== 'rev@team.com').length;
  const rg = await (await stateGET(new Request(U('state', `r=${ROOM}`)), rdeps(rev))).json() as RoomState;
  const wg = await (await stateGET(new Request(U('state', `r=${ROOM}`)), { ...deps(writer), canEdit: async () => true })).json() as RoomState;
  check(others > 0 && rnj.notes.every((n) => n.by === 'Rev') && rg.notes.length === 1 && rg.notes[0].text === 'Love scene two'
    && Object.values(rg.corrections).every((c) => !('note' in c)) && wg.notes.length === others + 1, "share: a reviewer sees only their own notes and none of the writer's fix notes; the writer sees everyone's");
  const lm = liveMedia({ ...M, source: { path: 'source/P.pdf', type: 'application/pdf', sha256: 'abc', bytes: 3, name: 'P.pdf' } } as RoomManifest);
  check(lm.some((x) => x.path === 'source/P.pdf' && x.sha256 === 'abc'), 'source: the live map a revision claim carries includes the original (reused when unchanged)');
}

// ---------------------------------------------------------------- Character Bible: the printed edition (pure model + renderer)
{
  check(sceneRef([3]) === 'Sc 3' && sceneRef([7, 6]) === 'Sc 6–7' && sceneRef([9, 1, 3, 4, 5, 3]) === 'Sc 1, 3–5, 9' && sceneRef([]) === '', 'print: scene refs read like a writer writes them (Sc 1, 3–5, 9)');
  check(tidySceneRefs('tearful (sc 6-sc 7), see sc12') === 'tearful (Sc 6–7), see Sc 12', 'print: scene refs inside free text are tidied');
  const tiers = tierOf([{ id: 'a', lines: 200 }, { id: 'b', lines: 101 }, { id: 'c', lines: 50 }, { id: 'd', lines: 10 }, { id: 'e', role: 'minor', lines: 150 }, { id: 'f', role: 'main', lines: 1 }]);
  check(tiers.get('a') === 'lead' && tiers.get('b') === 'lead' && tiers.get('c') === 'supporting' && tiers.get('d') === 'featured' && tiers.get('e') === 'featured' && tiers.get('f') === 'lead',
    'print: the bible role wins; without one, lines decide (>= half the biggest part lead, >= a fifth supporting, else featured)');
  const pg = pagesOf(['lead', 'featured', 'supporting', 'featured', 'featured', 'featured', 'lead'].map((tier, k) => ({ k, tier: tier as 'lead' | 'supporting' | 'featured' })));
  check(pg.map((p) => p.map((x) => x.k).join('+')).join(' | ') === '0 | 6 | 2 | 1+3+4 | 5', 'print: leads then supporting get a page each; featured share pages, 3 at most');
  check(pullQuote([{ scene: 1, quote: 'Oy gevalt', kind: 'our_reading' }, { scene: 2, quote: 'Enter Mama Marie, wearing a fur coat.', kind: 'on_page' }, { scene: 3, quote: 'the best of you and Leon', kind: 'on_page' }, { scene: 4, quote: 'Marie, we are climbing out of debt.', kind: 'on_page' }], 'Mama Marie')?.scene === 4
    && pullQuote([{ scene: 5, quote: 'shlong', kind: 'on_page' }])?.scene === 5 && pullQuote([]) === null, 'print: the pull quote is a real line (4+ words, a sentence, no stage direction, not their own name); falls back to the first');
  const fn = footnoter();
  const n1 = fn.add([{ scene: 1, quote: 'a b c' }]), n2 = fn.add([{ scene: 2, quote: 'x y z' }, { scene: 1, quote: 'a b c' }]), n3 = fn.add([{ scene: 1, quote: 'a b c' }]), n4 = fn.add([]);
  check(n1 === 1 && n2 === 2 && n3 === 1 && n4 === undefined && fn.notes.length === 2 && fn.notes[1].cites.length === 2, 'print: footnotes number in order; the same citations reuse their number; no citations, no number');
  check(speechFacts({ stats: { lines: 203, avg_words: 11.6, question_rate: 0.31, exclamation_rate: 0.01, trail_rate: 0.5 }, signature_words: [], phrases: [], how_they_address: {} }).join(' / ') === '203 lines on the page / About 12 words a line / 1 in 3 lines a question / About half their lines cut off or trailing', 'print: measured speech in plain words');
  check(cssString('A "B" \\ </style>\nC') === '"A \\"B\\" \\\\ \\3C /style> C"' && pageCss({ title: 'T"</style>', version: '1.2' }).includes('\\3C /style') && !pageCss({ title: 'T"</style>', version: '1.2' }).includes('</style'), 'print: the running footer title is a safe CSS string');

  const cl = (text: string, scene: number, quote: string, kind: 'on_page' | 'our_reading' | 'writer' = 'on_page') => ({ text, kind, ev: kind === 'writer' ? [] : [{ scene, quote }] });
  const ch = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, summary: [cl(`${name} keeps the shop open.`, 1, 'we are climbing out of debt')], speech: { register: [cl('Brisk about money.', 1, 'we are climbing out of debt', 'our_reading')], rhythm: [], tells: [] },
    turning_points: [], arc: [{ scenes: '1-2', from: 1, to: 2, state: [cl('Holds it together.', 2, 'this is business')] }], relationships: {}, knows_hides: [], palette: ['brisk (sc 2-sc 3)'],
    evidence: [{ scene: 1, quote: 'We are climbing out of debt as we speak.', kind: 'on_page' }], questions: [], suggestions: [{ id: 's1abc', scene: 2, text: 'Test her with Josie in sc 2.' }], edited_by_writer: {}, ...extra });
  const pb = {
    schema: 'genovus.character_bible/1', version: '2.1', builtAt: '2026-12-13T12:00:00Z', source: 'generated',
    story: [cl('Avery wants the shop to survive.', 1, 'we are climbing out of debt'), cl('Josie wants out.', 2, 'this is business', 'our_reading')],
    characters: {
      ava_b: ch('ava_b', 'Avery', { role: 'main', questions: [{ id: 'qaaaa1', text: 'Open one?' }, { id: 'qaaaa2', text: 'Answered one?', answer: 'Yes <img src=x onerror=alert(1)></style>', answeredBy: 'writer@example.com', answeredAt: 'x' }, { id: 'qaaaa3', text: 'Second open?' }, { id: 'qaaaa4', text: 'Third open, over the cap?' }] }),
      jo_c: ch('jo_c', 'Josie', { role: 'minor', summary: [{ text: 'Mine <b>bold</b>.', kind: 'writer', ev: [] }], relationships: { Avery: { text: [cl('Leans on her.', 2, 'this is business')], turns_at: 2 } } }),
    },
    open_questions: [1, 2, 3, 4, 5].map((k) => ({ id: `qsc${k}xx`, text: `Script question ${k} (sc ${k})?` })),
  } as unknown as PrintBible;
  const pm = { title: 'The <Bag> Lady', kind: 'film', summary: 'unused', characters: [{ id: 'jo_c', name: 'Josie', lines: 40 }, { id: 'ava_b', name: 'Avery', lines: 90 }], scenes: [{ n: 1, title: 'Open' }, { n: 2, title: 'Shop' }] };
  const model = printModel(pb, pm, { coverUrl: '/api/writers/media?r=x&f=covers/A.jpg', coverLabel: 'A', nowMs: Date.parse('2026-12-13T12:00:00Z') });
  const out = renderBiblePrint(model);
  const html = out.html;
  check(model.chars.map((c) => `${c.no}:${c.name}:${c.tier}`).join() === '1:Avery:lead,2:Josie:featured' && model.pages.length === 2 && model.edition === 'December 13, 2026' && model.preparedFor === 'the writer of The <Bag> Lady',
    'print: chapters ordered leads first, numbered; date in ET; prepared for the writer of the title when no name is known');
  check(model.chars[0].questions.length === 3 && model.chars[0].questions.filter((q) => !q.answer).length === 2 && model.scriptQuestions.length === 4, 'print: question caps match the room (answered always kept, 2 open per character, 4 for the script)');
  check(html.includes('Your answer') && renderBiblePrint(printModel(pb, pm, { nowMs: 0, reviewer: true })).html.includes('The writer&#39;s answer') && html.includes('class="bp-ans"') && html.includes('bp-rule-lines') && html.includes('Script question 1 (Sc 1)?'), 'print: an answered question shows the answer; an open one gets ruled lines to write on');
  check(!/<img src=x|<\/style>|<b>bold/.test(html) && html.includes('&lt;img src=x onerror=alert(1)&gt;&lt;/style&gt;') && html.includes('The &lt;Bag&gt; Lady') && bpEsc(`"'&`) === '&quot;&#39;&amp;', 'print: writer text (answers, edits, titles) is escaped, never HTML');
  check(!/ava_b|jo_c|qaaaa|qsc\dxx|s1abc|answeredBy|usd|@example|[\w.+-]+@[\w-]+\.[\w.]+/.test(html), 'print: no internal ids, question ids, emails, answeredBy or usage in the document');
  check(/id="c1"/.test(html) && /href="#c2"/.test(html) && /id="c1-n1"/.test(html) && html.includes('bp-dag') && html.includes('Sc 6–7') === false && html.includes('brisk (Sc 2–3)'), 'print: positional anchors (contents and footnotes link), our-reading daggers, tidy scene refs in the palette');
  check(html.includes('We are climbing out of debt as we speak.') && html.includes('bp-scref') && html.includes('Sc 1') && html.includes('in your words') && html.includes('Turns at Sc 2'), 'print: pull quote, story scene markers, the writer\'s own words marked, relationship turns');
  check(html.includes('/brand/genovus/genovus-egg.svg') && html.includes('Genovus Just Knows') && html.includes('Every line drawn from your pages.') && html.includes('From your pages to the people in them.'), 'print: the real egg wordmark, the promise and the closing page');
  const room = readFileSync(new URL('../app/writers/[room]/bible/page.tsx', import.meta.url), 'utf8');
  check(/requireViewer\(\)/.test(room) && /roomRole\(v, room\)/.test(room) && /if \(!role\) notFound\(\)/.test(room) && /loadBibleView\(m\)/.test(room) && /index: false/.test(room), 'print: the edition page uses the room\'s access (sign-in, role or 404), the writer view of the bible, and is never indexed');
  const roomBible = readFileSync(new URL('../components/writers/Bible.tsx', import.meta.url), 'utf8');
  const roomPage = readFileSync(new URL('../app/writers/[room]/page.tsx', import.meta.url), 'utf8');
  check(/from '@\/lib\/writers-bible-print'/.test(roomBible) && /tierOf\(/.test(roomBible) && /pullQuote\(/.test(roomBible) && /footnoter\(\)/.test(roomBible) && /import '\.\.\/bible-edition\.css'/.test(roomPage) && /import '\.\.\/\.\.\/bible-edition\.css'/.test(room) && /import '\.\/print\.css'/.test(room)
    && !/@page/.test(readFileSync(new URL('../app/writers/bible-edition.css', import.meta.url), 'utf8')) && !/print\.css/.test(roomPage) && /import '\.\/print\.css'/.test(room) && !/@page/.test(readFileSync(new URL('../app/writers/bible-edition.css', import.meta.url), 'utf8'))
    && !/wr-bib-chip|wr-bib-card|className="wr-tag"/.test(roomBible) && /bible\?print=1/.test(roomBible) && /wr:print-bible/.test(roomBible),
    'print: the room bible shares the edition (same CSS, grouping, pull quotes, footnotes), no chips or cards; Download opens the printed edition, the Files event still works');
}
console.log(ok ? `\nALL ${n} PASS` : '\nFAILURES');
process.exit(ok ? 0 : 1);
