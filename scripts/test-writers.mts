// Tests for the Writer's Room pilot API: media path allowlisting + Range pass-through, state validation and merging,
// CSRF (Origin + JSON), the upload invite gate, byte-level type checks, SHA-256 and the receipt (ET time, no email out),
// and the staff inbox. Synthetic room and viewers; no server, no network, no Blob.
//   node scripts/test-writers.mts
import { listedPaths, emailInAccess, parseScript, activeLineIndex, WRITER_UPLOAD_MAX_BYTES, WRITER_UPLOAD_TOO_LARGE, type RoomManifest, type AccessDoc } from '../lib/writers-core.ts';
import {
  resolveMediaPath, validateAction, applyAction, formatET, makeUploadId, checkScript, sha256Hex, buildReceipt, publicReceipt, sameOrigin, cleanRange,
  mediaGET, stateGET, statePOST, uploadPOST, inboxGET, UPLOAD_ID, type Deps, type Receipt, type RoomState,
} from '../lib/writers-handlers.ts';
import type { Viewer } from '../lib/session.ts';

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

const S0: RoomState = { cover: null, corrections: {}, requests: [] };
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
  writeState: async (_r, k, val) => { store[k] = JSON.parse(JSON.stringify(val)); },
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
check(empty.cover === null && JSON.stringify(empty.corrections) === '{}' && Array.isArray(empty.requests) && empty.requests.length === 0, 'state GET: defaults null / {} / []');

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

console.log(ok ? `\nALL ${n} PASS` : '\nFAILURES');
process.exit(ok ? 0 : 1);
