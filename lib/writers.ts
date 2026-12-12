// Writer's Room (pilot, testing slice 2026-12-12): the contract shared by pages, API routes and the local packager.
// Storage: PRIVATE Vercel Blob only. Nothing here is public; the Blob URL and token never reach the browser.
//   writers/access.json                         who may open which room (staff always may)
//   writers/rooms/<roomId>/manifest.json        writers.room/1 (built by writers-room-pilot/engine/room_package.py)
//   writers/rooms/<roomId>/media/<file>         every playable/viewable file, listed in the manifest
//   writers/rooms/<roomId>/state/<key>.json     writer choices (cover pick, correction confirmations), one object per key
//   writers/inbox/<uploadId>/...                new uploads: source file + receipt.json (queued for our worker)
// A room id is opaque (random, not the title or the writer's name). No database tables in this slice: accounts and
// row-level security arrive with week 3 of the approved plan; until then access is this allowlist plus staff.
import 'server-only';
import { get, put } from '@vercel/blob';
import { homeFor, type Viewer } from './session';
import { ROOM_ID, STATE_KEY, manifestKey, stateKey, emailInAccess, type AccessDoc, type RoomManifest } from './writers-core';

export { ROOM_ID, manifestKey, mediaKey, stateKey, inboxSourceKey, inboxReceiptKey, listedPaths, emailInAccess, parseScript, activeLineIndex, WRITER_UPLOAD_MAX_BYTES, WRITER_UPLOAD_TOO_LARGE } from './writers-core';
export type { Tier, MediaRef, RoomManifest, AccessDoc, ReadScript, ScriptLine, ScriptCharacter } from './writers-core';

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const r = await get(key, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    return JSON.parse(await new Response(r.stream).text()) as T;
  } catch {
    return null;
  }
}

export async function loadAccess(): Promise<AccessDoc> {
  return (await readJson<AccessDoc>('writers/access.json')) ?? { schema: 'writers.access/1', rooms: [] };
}

/** Rooms this viewer may open: staff see every room in the access list; a writer sees rooms listing their email. */
export async function roomsFor(v: Viewer): Promise<string[]> {
  const a = await loadAccess();
  const email = v.email.toLowerCase();
  return a.rooms.filter((r) => v.staff || r.emails.map((e) => e.toLowerCase()).includes(email)).map((r) => r.roomId);
}

/** The pilot invite gate for uploads: staff, or an email listed in any room of writers/access.json. */
export async function isWriter(v: Viewer | null): Promise<boolean> {
  if (!v) return false;
  if (v.staff) return true;
  return emailInAccess(await loadAccess(), v.email);
}

/** Where a signed-in person lands: their own surface, or the Writer's Room for an invited writer with no other home. */
export async function landingFor(v: Viewer): Promise<string> {
  const h = homeFor(v);
  return h.startsWith('/signin') && (await isWriter(v)) ? '/writers' : h;
}

export async function canOpen(v: Viewer, roomId: string): Promise<boolean> {
  if (!ROOM_ID.test(roomId)) return false;
  return (await roomsFor(v)).includes(roomId);
}

export async function loadManifest(roomId: string): Promise<RoomManifest | null> {
  if (!ROOM_ID.test(roomId)) return null;
  const m = await readJson<RoomManifest>(manifestKey(roomId));
  return m && m.schema === 'writers.room/1' && m.roomId === roomId ? m : null;
}

export async function readState<T>(roomId: string, key: string): Promise<T | null> {
  return STATE_KEY.test(key) ? readJson<T>(stateKey(roomId, key)) : null;
}

export async function writeState(roomId: string, key: string, value: unknown): Promise<void> {
  if (!STATE_KEY.test(key)) throw new Error('bad state key');
  await put(stateKey(roomId, key), JSON.stringify(value), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
}
