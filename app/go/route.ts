// Sends a signed-in person to their own surface: console, Creative Studio (client members of a Client Workspace
// account), agency dashboard or network view.
import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/session';
import { landingFor } from '@/lib/writers';
import { loadPortfolio } from '@/lib/client-workspace-server';
import { memberAccounts } from '@/lib/client-workspace';

export async function GET(req: NextRequest) {
  const v = await getViewer();
  if (v && !v.staff && v.memberships.length) {
    const pf = await loadPortfolio().catch(() => null);
    if (pf && memberAccounts(v, pf).length) return NextResponse.redirect(new URL('/creative-studio', req.url));
  }
  return NextResponse.redirect(new URL(v ? await landingFor(v) : '/signin', req.url));
}
