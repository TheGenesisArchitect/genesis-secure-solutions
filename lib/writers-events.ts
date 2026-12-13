// Writer's Room funnel events: storage (server only). Private Vercel Blob, like every other Writer's Room record: one
// small JSON object per event under writers/events/<yyyy-mm-dd>/. Never throws: analytics must not break a page.
import 'server-only';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { put } from '@vercel/blob';
import { eventKey, serverEvent, cleanSid, SID_COOKIE, type CleanEvent, type SERVER_EVENTS } from './writers-events-core';

export async function storeEvent(e: CleanEvent): Promise<boolean> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return false;
  try {
    await put(eventKey(e, randomBytes(8).toString('hex')), JSON.stringify(e), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false });
    return true;
  } catch {
    return false;
  }
}

/** Server-side event with the visitor's anonymous session id (the gv_as cookie), if they have one. */
export async function recordServerEvent(event: (typeof SERVER_EVENTS)[number], sid?: string | null): Promise<void> {
  let s = sid ?? null;
  if (s === undefined || s === null) {
    try { s = cleanSid((await cookies()).get(SID_COOKIE)?.value); } catch { s = null; }
  }
  await storeEvent(serverEvent(event, s, Date.now()));
}
