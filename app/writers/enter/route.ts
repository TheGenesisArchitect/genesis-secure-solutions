// /writers/enter: where /writers/join hands off after sign-in (the code step and the emailed button both land here,
// inside /writers so lib/safe-next.ts accepts it). It runs in a fresh request, so the new session is readable.
//   Staff -> /go (their normal home, the console)
//   A writer with exactly ONE room (access.json grant, a released room in their account, or a room shared with them
//   for review) -> straight into it
//   Every other writer -> their writer account is made sure of, then /writers (the shelf), as before
// Records auth_complete (anonymous session id only).
import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/session';
import { ensureAccount } from '@/lib/writers-account-handlers';
import { accountDeps } from '@/lib/writers-accounts-deps';
import { afterJoin, writerRoomLanding } from '@/lib/writers-landing-core';
import { recordServerEvent } from '@/lib/writers-events';
import { roomsFor, sharedRoomsFor } from '@/lib/writers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const v = await getViewer();
  if (!v) return NextResponse.redirect(new URL('/writers/join', req.url));
  let to: string = afterJoin(!!v.staff);
  if (to === '/writers') {
    const acct = (await ensureAccount(v.email, accountDeps).catch(() => null))?.value ?? null;
    const granted = await roomsFor(v).catch(() => [] as string[]);
    const released = (acct?.projects ?? []).filter((p) => p.releasedAt && p.roomId).map((p) => p.roomId as string);
    const shared = await sharedRoomsFor(v.email).catch(() => [] as string[]);
    to = writerRoomLanding(false, [...granted, ...released, ...shared]) ?? to;
  }
  await recordServerEvent('auth_complete');
  return NextResponse.redirect(new URL(to, req.url));
}
