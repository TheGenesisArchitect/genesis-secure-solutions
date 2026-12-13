// Server-side reads for the Writer's Room pages: writer state straight from Blob (never by fetching our own API),
// and the upload inbox receipts for the production team.
import 'server-only';
import { readState, type RoomManifest } from '@/lib/writers';
import { BIBLE_HEAD_KEY, BIBLE_USAGE_KEY, readHead, writerBibleView, type Bible, type BibleHead, type BibleView } from '@/lib/writers-bible';
import { realDeps } from '@/lib/writers-deps';
import type { Receipt } from '@/lib/writers-handlers';
import { normalizeState, type WriterState } from './shared';

// The same keys the state route writes (lib/writers-handlers.ts applyAction / readRoomState).
export const STATE_KEYS = { cover: 'cover', corrections: 'corrections', requests: 'requests', notes: 'notes' } as const;

/** The writer's recorded choices, or null when the state store can't be read (pages then show nothing). */
export async function loadWriterState(roomId: string): Promise<WriterState | null> {
  try {
    const [cover, corrections, requests, notes] = await Promise.all([
      readState<unknown>(roomId, STATE_KEYS.cover),
      readState<unknown>(roomId, STATE_KEYS.corrections),
      readState<unknown>(roomId, STATE_KEYS.requests),
      readState<unknown>(roomId, STATE_KEYS.notes),
    ]);
    return normalizeState({ cover, corrections, requests, notes });
  } catch {
    return null;
  }
}

export type { Receipt } from '@/lib/writers-handlers';

/** Every upload receipt (writers/inbox/<uploadId>/receipt.json), newest first. null = the inbox couldn't be read.
 *  Reuses the API's own reader (lib/writers-deps.ts) so the console and GET /api/writers/inbox list the same thing. */
export async function loadInbox(limit = 200): Promise<Receipt[] | null> {
  try {
    const all = (await realDeps.receipts()).filter((r) => r && typeof r.uploadId === 'string');
    return all.sort((a, b) => String(b.received_utc ?? '').localeCompare(String(a.received_utc ?? ''))).slice(0, limit);
  } catch {
    return null;
  }
}

/** The room's Character Bible as the writer sees it (no usage, no validator notes), or null when unreadable. */
export async function loadBibleView(m: RoomManifest): Promise<BibleView | null> {
  try {
    const h = readHead(await readState<unknown>(m.roomId, BIBLE_HEAD_KEY));
    const e = h.current !== null ? h.versions.find((x) => x.v === h.current) : undefined;
    const doc = e ? await readState<Bible>(m.roomId, e.key) : null;
    return writerBibleView(h, doc, Date.now(), new Map(m.characters.map((c) => [c.id, c.name])));
  } catch {
    return null;
  }
}

/** Staff console: the bible head of a room (version log, build, performance-stale flag) and its usage record. */
export async function loadBibleStaff(roomId: string): Promise<{ head: BibleHead; usage: { builds?: { buildId: string; at: string; usd_est: number; seconds: number }[] } | null } | null> {
  try {
    const [h, u] = await Promise.all([readState<unknown>(roomId, BIBLE_HEAD_KEY), readState<{ builds?: { buildId: string; at: string; usd_est: number; seconds: number }[] }>(roomId, BIBLE_USAGE_KEY)]);
    return { head: readHead(h), usage: u };
  } catch {
    return null;
  }
}
