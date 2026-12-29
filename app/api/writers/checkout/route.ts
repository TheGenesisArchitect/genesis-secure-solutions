// POST /api/writers/checkout: open Stripe Checkout for the signed-in writer's quote. Off for the free pilot (404 while
// WRITERS_BILLING is off). Logic: lib/writers-billing-server.ts.
import { getViewer } from '@/lib/session';
import { sameOrigin } from '@/lib/writers-handlers';
import { accountOf } from '@/lib/writers-accounts-deps';
import { billing } from '@/lib/writers-quote-server';
import { createCheckout } from '@/lib/writers-billing-server';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'private, no-store' };

export async function POST(req: Request) {
  if (!billing()) return Response.json({ error: 'not available' }, { status: 404, headers: H });
  if (!sameOrigin(req)) return Response.json({ error: 'not allowed' }, { status: 403, headers: H });
  const v = await getViewer().catch(() => null);
  if (!v) return Response.json({ error: 'Your session has ended. Sign in again.' }, { status: 401, headers: H });
  const a = await accountOf(v.email);
  if (!a) return Response.json({ error: 'not found' }, { status: 404, headers: H });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    const url = await createCheckout({ accountId: a.accountId, email: v.email, inputs: body, origin: new URL(req.url).origin });
    return Response.json({ url }, { headers: H });
  } catch {
    return Response.json({ error: 'We couldn’t open checkout. Please try again in a minute.' }, { status: 502, headers: H });
  }
}
