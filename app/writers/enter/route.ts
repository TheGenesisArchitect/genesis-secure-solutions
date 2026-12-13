// /writers/enter: where /writers/join hands off after sign-in (the code step and the emailed button both land here,
// inside /writers so lib/safe-next.ts accepts it). It runs in a fresh request, so the new session is readable.
//   Staff, agencies, networks, Client Workspace members -> /go (their normal home)
//   A writer with no other home -> their account is made sure of, then /writers (the shelf)
// Records auth_complete (anonymous session id only).
import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/session';
import { homeFor } from '@/lib/home';
import { ensureAccount } from '@/lib/writers-account-handlers';
import { accountDeps } from '@/lib/writers-accounts-deps';
import { afterJoin } from '@/lib/writers-landing-core';
import { recordServerEvent } from '@/lib/writers-events';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const v = await getViewer();
  if (!v) return NextResponse.redirect(new URL('/writers/join', req.url));
  const to = afterJoin(homeFor(v));
  if (to === '/writers') await ensureAccount(v.email, accountDeps).catch(() => null);
  await recordServerEvent('auth_complete');
  return NextResponse.redirect(new URL(to, req.url));
}
