// Writer's Room paid service: the PURE half (plain-Node tests load it). Built in and switched OFF for the free pilot
// (operator 2026-12-29: "build the infrastructure for paid service we can simply turn on"). WRITERS_BILLING=on:
//   1. the upload page shows the quote with the price due;
//   2. finalize needs a room the account is entitled to; if there is none, it answers 402 with { checkout: true };
//   3. POST /api/writers/checkout opens Stripe Checkout for the accepted quote (Stripe REST, no SDK);
//   4. Stripe's webhook (/api/writers/stripe, signature checked) marks the payment paid and grants the entitlement;
//   5. a failed job never uses up a paid room (the entitlement counts released rooms only).
// Billing off: every account is covered by the pilot entitlement, nothing is charged, no Stripe call is made.
import { createHmac, timingSafeEqual } from 'node:crypto';

export type Entitlement = { plan: string; rooms: number; source: 'pilot' | 'payment' | 'staff_grant'; ends_at: string | null };

/** Rooms the account may still start: paid/granted rooms not yet used. Billing off = the pilot covers it. */
export function roomsLeft(billingOn: boolean, ents: Entitlement[], used: number, now: number, pilotRooms = 3): number {
  if (!billingOn) return Math.max(0, pilotRooms - used);
  const live = ents.filter((e) => !e.ends_at || Date.parse(e.ends_at) > now);
  return Math.max(0, live.reduce((a, e) => a + e.rooms, 0) - used);
}

/** Stripe Checkout Session body (form-encoded). Amount comes from OUR quote, never from the browser. */
export function checkoutForm(o: { quoteId: string; accountId: string; amountCents: number; label: string; successUrl: string; cancelUrl: string; email?: string }): URLSearchParams {
  if (!Number.isInteger(o.amountCents) || o.amountCents < 50) throw new Error('bad amount');
  const f = new URLSearchParams();
  f.set('mode', 'payment');
  f.set('success_url', o.successUrl);
  f.set('cancel_url', o.cancelUrl);
  f.set('client_reference_id', o.quoteId);
  f.set('metadata[quote_id]', o.quoteId);
  f.set('metadata[account_id]', o.accountId);
  f.set('payment_intent_data[metadata][quote_id]', o.quoteId);
  f.set('line_items[0][quantity]', '1');
  f.set('line_items[0][price_data][currency]', 'usd');
  f.set('line_items[0][price_data][unit_amount]', String(o.amountCents));
  f.set('line_items[0][price_data][product_data][name]', `Writer's Room: ${o.label}`.slice(0, 120));
  if (o.email) f.set('customer_email', o.email);
  return f;
}

/** Stripe-Signature check: t=<unix>,v1=<hex HMAC-SHA256 of "t.body">; 5-minute tolerance. */
export function verifyStripe(header: string | null, body: string, secret: string, nowSec: number, tolerance = 300): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2) as [string, string]));
  const t = Number(parts.t);
  const sigs = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!Number.isFinite(t) || !sigs.length || Math.abs(nowSec - t) > tolerance) return false;
  const want = createHmac('sha256', secret).update(`${t}.${body}`).digest();
  return sigs.some((s) => { const got = Buffer.from(s, 'hex'); return got.length === want.length && timingSafeEqual(got, want); });
}

/** The one webhook event we act on: a completed, paid checkout for one of our quotes. */
export function paidCheckout(event: unknown): { sessionId: string; quoteId: string; accountId: string; amount: number } | null {
  const e = event as { type?: string; data?: { object?: { id?: string; payment_status?: string; amount_total?: number; metadata?: Record<string, string> } } };
  const o = e?.data?.object;
  if (e?.type !== 'checkout.session.completed' || o?.payment_status !== 'paid' || !o.id) return null;
  const quoteId = o.metadata?.quote_id ?? '', accountId = o.metadata?.account_id ?? '';
  if (!/^[0-9a-f-]{36}$/.test(quoteId) || !/^[a-z0-9]{20}$/.test(accountId)) return null;
  return { sessionId: o.id, quoteId, accountId, amount: Number(o.amount_total) || 0 };
}
