// Writer's Room paid service, server side (switched off for the pilot: WRITERS_BILLING unset/off). See
// writers-billing-core.ts for the flow. Needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET only when billing is on;
// both are loaded by the operator and never logged. Amounts always come from our own quote rows.
import 'server-only';
import { adminDb } from '@/lib/supabase/admin';
import { checkoutForm, paidCheckout, roomsLeft, verifyStripe, type Entitlement } from '@/lib/writers-billing-core';
import { billing, loadRates } from '@/lib/writers-quote-server';
import { quote, type QuoteInputs } from '@/lib/writers-quote';

export async function entitlements(accountId: string): Promise<Entitlement[]> {
  const { data, error } = await adminDb().from('writers_entitlements').select('plan, rooms, source, ends_at').eq('account_id', accountId);
  if (error) throw new Error(error.message);
  return (data ?? []) as Entitlement[];
}

/** May this account start one more room? used = rooms already received (failed jobs excluded by the caller). */
export async function canStart(accountId: string, used: number, pilotRooms: number): Promise<boolean> {
  if (!billing()) return true;            // the pilot: the tier quota already checked before this is called
  return roomsLeft(true, await entitlements(accountId), used, Date.now()) > 0;
}

/** Open Stripe Checkout for a fresh quote. Returns the hosted checkout URL. */
export async function createCheckout(o: { accountId: string; email: string; inputs: Partial<QuoteInputs>; origin: string }): Promise<string> {
  if (!billing()) throw new Error('billing is off');
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
  const q = quote(o.inputs, await loadRates());
  const db = adminDb();
  const { data: row, error } = await db.from('writers_quotes').insert({
    account_id: o.accountId, inputs: o.inputs, price_cents: q.price_cents, billed_cents: q.price_cents, eta_minutes: q.eta_minutes ?? 120,
    cost_basis: q.cost ?? {}, rates_version: q.rates_version ?? 'list', status: 'quoted',
  }).select('id').single();
  if (error || !row) throw new Error(error?.message ?? 'quote not saved');
  const form = checkoutForm({ quoteId: row.id, accountId: o.accountId, amountCents: q.price_cents, label: q.plan_label, email: o.email,
    successUrl: `${o.origin}/writers/upload?paid=1`, cancelUrl: `${o.origin}/writers/upload?paid=0` });
  const r = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded', 'idempotency-key': `wrq-${row.id}` }, body: form, signal: AbortSignal.timeout(20_000) });
  const j = (await r.json().catch(() => null)) as { id?: string; url?: string; error?: { message?: string } } | null;
  if (!r.ok || !j?.url || !j.id) throw new Error(`stripe ${r.status}: ${j?.error?.message?.slice(0, 120) ?? 'no session'}`);
  await db.from('writers_payments').insert({ account_id: o.accountId, quote_id: row.id, provider_ref: j.id, amount_cents: q.price_cents, status: 'pending' });
  return j.url;
}

/** Stripe webhook: verify, then (once per session) mark paid and grant the plan's rooms. */
export async function stripeWebhook(req: Request): Promise<Response> {
  const body = await req.text();
  if (!verifyStripe(req.headers.get('stripe-signature'), body, process.env.STRIPE_WEBHOOK_SECRET ?? '', Math.floor(Date.now() / 1000))) return new Response('bad signature', { status: 400 });
  const paid = paidCheckout(JSON.parse(body));
  if (!paid) return Response.json({ ok: true, ignored: true });
  const db = adminDb();
  const { data: pay } = await db.from('writers_payments').update({ status: 'paid', updated_at: new Date().toISOString() }).eq('provider_ref', paid.sessionId).eq('status', 'pending').select('id, quote_id').maybeSingle();
  if (!pay) return Response.json({ ok: true, already: true });           // replayed event: granted once only
  const { data: q } = await db.from('writers_quotes').update({ status: 'accepted', accepted_at: new Date().toISOString() }).eq('id', paid.quoteId).select('inputs').maybeSingle();
  const plan = String((q?.inputs as { plan?: string } | null)?.plan ?? 'entry');
  const rates = await loadRates();
  const rooms = rates?.plans[plan]?.rooms ?? 1;
  await db.from('writers_entitlements').insert({ account_id: paid.accountId, plan: ['entry', 'writer', 'studio', 'production'].includes(plan) ? plan : 'entry', rooms, source: 'payment', payment_id: pay.id,
    ends_at: plan === 'studio' ? new Date(Date.now() + 365 * 86400_000).toISOString() : null });
  return Response.json({ ok: true });
}
