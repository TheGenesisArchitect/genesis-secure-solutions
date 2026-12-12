// Writer's Room (pilot): the PURE half of the contract in lib/writers.ts, with no server-only import, so the plain-Node
// tests (scripts/test-writers.mts) and the injectable handlers (lib/writers-handlers.ts) can load it. lib/writers.ts
// re-exports everything here; pages and routes keep importing from '@/lib/writers'.

export const ROOM_ID = /^[a-z0-9]{10,32}$/;
export const STATE_KEY = /^[a-z0-9_-]{1,40}$/;

export type Tier = 'page' | 'stage' | 'press';
export type MediaRef = { path: string; type: string; bytes?: number; sha256?: string; duration_s?: number };

export type RoomManifest = {
  schema: 'writers.room/1';
  roomId: string;
  title: string;
  kind: 'stage play' | 'film' | 'tv' | 'musical' | 'other';
  pages: number;
  received_et: string;
  receipt_sha256: string;            // SHA-256 of the writer's original file
  generated_at: string;
  tier: Tier;
  summary: string;                    // 2-4 sentences, no spoilers beyond Act One
  setting: string;
  acts: { act: number; scenes: number[] }[];
  scenes: { n: number; act: number; title: string; start_s: number; end_s: number; lines: number }[];
  characters: { id: string; name: string; note: string; lines: number; voice: string; sample?: MediaRef; speaks_most_to?: string[] }[];
  read: { title: string; duration_s: number; narration: boolean; full?: MediaRef; chapters: { scene: number; media: MediaRef }[] };
  foley: { scene: number; version: string; media: MediaRef; note: string }[];
  covers: { id: string; label: string; media: MediaRef; thumb?: MediaRef }[];
  corrections: { line: number; scene: number; who: string[]; script: string; read_as: string; why: string; writer_to_confirm: boolean }[];
  press: { tier: Tier; label: string; items: { id: string; label: string; status: 'done' | 'ready' | 'next' | 'locked'; gift?: boolean; note?: string }[] }[];
  copilot: { id: string; title: string; body: string; action?: string }[];
};

export type AccessDoc = { schema: 'writers.access/1'; rooms: { roomId: string; emails: string[] }[] };

export const manifestKey = (roomId: string) => `writers/rooms/${roomId}/manifest.json`;
export const mediaKey = (roomId: string, path: string) => `writers/rooms/${roomId}/media/${path}`;
export const stateKey = (roomId: string, key: string) => `writers/rooms/${roomId}/state/${key}.json`;
/** Pilot upload cap (Vercel Functions take ~4.5 MB request bodies); the UI shows it, the upload route enforces it. */
export const WRITER_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
export const WRITER_UPLOAD_TOO_LARGE = 'Scripts up to 4 MB for now. Export as PDF without images, or send Final Draft (.fdx) or Fountain.';

export const inboxSourceKey = (uploadId: string, ext: string) => `writers/inbox/${uploadId}/source.${ext}`;
export const inboxReceiptKey = (uploadId: string) => `writers/inbox/${uploadId}/receipt.json`;

/** Every media path the manifest lists; the media route serves nothing else. */
export function listedPaths(m: RoomManifest): Map<string, MediaRef> {
  const out = new Map<string, MediaRef>();
  const add = (r?: MediaRef) => { if (r?.path) out.set(r.path, r); };
  (m.characters ?? []).forEach((c) => add(c.sample));
  add(m.read?.full);
  (m.read?.chapters ?? []).forEach((c) => add(c.media));
  (m.foley ?? []).forEach((f) => add(f.media));
  (m.covers ?? []).forEach((c) => { add(c.media); add(c.thumb); });
  return out;
}

/** Writers listed in the access doc (any room), case-insensitive. An empty email never matches. */
export function emailInAccess(a: AccessDoc, email: string): boolean {
  const e = email.trim().toLowerCase();
  return !!e && a.rooms.some((r) => r.emails.some((x) => x.trim().toLowerCase() === e));
}
