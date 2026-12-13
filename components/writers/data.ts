// Server-side reads for the Writer's Room pages: writer state straight from Blob (never by fetching our own API),
// and the upload inbox receipts for the production team.
import 'server-only';
import { readState } from '@/lib/writers';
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
