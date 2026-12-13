// Writer's Room (pilot, testing slice 2026-12-12): the contract shared by pages, API routes and the local packager.
// Storage: PRIVATE Vercel Blob only. Nothing here is public; the Blob URL and token never reach the browser.
//   writers/access.json                         who may open which room (staff always may)
//   writers/rooms/<roomId>/manifest.json        writers.room/1 (built by writers-room-pilot/engine/room_package.py)
//   writers/rooms/<roomId>/manifest.next.json   a staged revision of a released room (staff preview; lib/writers-revisions.ts)
//   writers/rooms/<roomId>/media/<file>         every playable/viewable file, listed in the manifest
//   writers/rooms/<roomId>/state/<key>.json     writer choices (cover pick, correction confirmations), one object per key
//   writers/inbox/<uploadId>/...                new uploads: source file + receipt.json (queued for our worker)
//   writers/accounts/..., writers/emails/..., writers/uploads/..., writers/queue/...   self-serve accounts (lib/writers-accounts.ts)
// A room id is opaque (random, not the title or the writer's name). Access = staff, OR this allowlist (unchanged), OR a
// project in the writer's own self-serve account that staff have released to them.
import 'server-only';
import { get, put } from '@vercel/blob';
import { homeFor, type Viewer } from './session';
import { landingRule, roomOpenRule } from './writers-accounts';
import { accountOf } from './writers-accounts-deps';
import { NEXT_DOC, roomDocKey } from './writers-revisions';
import { ROOM_ID, STATE_KEY, manifestKey, stateKey, emailInAccess, type AccessDoc, type RoomManifest } from './writers-core';
import { SHARES_KEY, canDownloadRule, canEditRole, isReviewer, readShares, roleRule, roomShare, sharedRoomsOf, type Role, type ShareDoc } from './writers-share';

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

/** The legacy invite gate (staff, or an email listed in any room of writers/access.json). It still guards the old
 *  4 MB /api/writers/upload route only; self-serve writers upload through the quota-checked direct path instead. */
export async function isWriter(v: Viewer | null): Promise<boolean> {
  if (!v) return false;
  if (v.staff) return true;
  return emailInAccess(await loadAccess(), v.email);
}

/** A Writer's Room writer: an access.json invitee, someone with a self-serve account, or a reviewer a room was shared
 *  with (they land in the Writer's Room and nowhere else). */
export async function isAnyWriter(v: Viewer): Promise<boolean> {
  if (await isWriter(v)) return true;
  if (await accountOf(v.email)) return true;
  return sharedRoomsOf(await loadShares(), v.email).length > 0;
}

/** writers/shares.json (who each room is shared with); empty when missing or unreadable. */
export async function loadShares(): Promise<ShareDoc> {
  return readShares(await readJson<unknown>(SHARES_KEY));
}

/** Rooms shared with this address as a reviewer. */
export async function sharedRoomsFor(email: string): Promise<string[]> {
  return sharedRoomsOf(await loadShares(), email);
}

/** Where a signed-in person lands: their own surface, or ONLY /writers for a writer with no other home. */
export async function landingFor(v: Viewer): Promise<string> {
  const h = homeFor(v);
  return h.startsWith('/signin') ? landingRule(h, await isAnyWriter(v)) : h;
}

/** The room's writer: staff, an access.json grant (unchanged), or a released project in their own account. */
export async function ownsRoom(v: Viewer, roomId: string): Promise<boolean> {
  if (!ROOM_ID.test(roomId)) return false;
  if (v.staff) return true;
  const accessGrant = (await roomsFor(v)).includes(roomId);
  if (accessGrant) return true;
  return roomOpenRule({ staff: false, roomId, accessGrant, account: await accountOf(v.email) });
}

/** staff > owner (the writer / producer) > reviewer (shared with them) > null. Read fresh on every request, so a
 *  revoked share stops working on the next one. */
export async function roomRole(v: Viewer, roomId: string): Promise<Role | null> {
  if (!ROOM_ID.test(roomId)) return null;
  if (v.staff) return 'staff';
  if (await ownsRoom(v, roomId)) return 'owner';
  return roleRule({ staff: false, owner: false, reviewer: isReviewer(await loadShares(), roomId, v.email) });
}

/** Anyone with a role may open the room. */
export async function canOpen(v: Viewer, roomId: string): Promise<boolean> {
  return (await roomRole(v, roomId)) !== null;
}

/** Only the writer and staff change the room (bible, covers, corrections, requests, sharing); reviewers leave notes. */
export async function canEdit(v: Viewer, roomId: string): Promise<boolean> {
  return canEditRole(await roomRole(v, roomId));
}

/** "Your files" downloads: the writer and staff always; reviewers while the room's switch is on (default on). */
export async function canDownload(v: Viewer, roomId: string): Promise<boolean> {
  const role = await roomRole(v, roomId);
  return role === 'reviewer' ? canDownloadRule(role, roomShare(await loadShares(), roomId)) : role !== null;
}

/** The live manifest (what the writer hears), or with 'next' the staged revision (living rooms: staff preview only;
 *  callers choose the variant with manifestVariant, which never gives 'next' to a non-staff viewer). */
export async function loadManifest(roomId: string, which: 'live' | 'next' = 'live'): Promise<RoomManifest | null> {
  if (!ROOM_ID.test(roomId)) return null;
  const m = await readJson<RoomManifest>(which === 'next' ? roomDocKey(roomId, NEXT_DOC) : manifestKey(roomId));
  return m && m.schema === 'writers.room/1' && m.roomId === roomId ? m : null;
}

export async function readState<T>(roomId: string, key: string): Promise<T | null> {
  return STATE_KEY.test(key) ? readJson<T>(stateKey(roomId, key)) : null;
}

export async function writeState(roomId: string, key: string, value: unknown): Promise<void> {
  if (!STATE_KEY.test(key)) throw new Error('bad state key');
  await put(stateKey(roomId, key), JSON.stringify(value), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
}
