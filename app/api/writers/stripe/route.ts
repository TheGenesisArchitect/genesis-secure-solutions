// Stripe webhook for Writer's Room payments (checkout.session.completed). Signature-checked with STRIPE_WEBHOOK_SECRET;
// grants the paid plan's rooms once per session. Refused outright while billing is off.
import { billing } from '@/lib/writers-quote-server';
import { stripeWebhook } from '@/lib/writers-billing-server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!billing()) return new Response('not available', { status: 404 });
  return stripeWebhook(req);
}
