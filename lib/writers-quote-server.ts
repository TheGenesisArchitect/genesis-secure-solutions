// Writer's Room quotes, server side: the private rate card (Blob writers/config/rates.json, cached a minute), quotes
// recorded in writers_quotes (migration 0124), and the billing switch. WRITERS_BILLING=on turns paid service on;
// unset/off = the free pilot: every price is shown, nothing is due, and the pilot entitlement covers the room.
import 'server-only';
import { blobReadJson } from '@/lib/writers-store';
import { adminDb } from '@/lib/supabase/admin';
import { billingOn, quote, validRates, type QuoteInputs, type RateCard } from '@/lib/writers-quote';

const RATES_KEY = 'writers/config/rates.json';
let cache: { at: number; card: RateCard | null } | null = null;

export async function loadRates(): Promise<RateCard | null> {
  if (cache && Date.now() - cache.at < 60_000) return cache.card;
  const r = await blobReadJson(RATES_KEY).catch(() => null);
  const card = r && validRates(r.json) ? r.json : null;
  cache = { at: Date.now(), card };
  return card;
}

export const billing = () => billingOn(process.env.WRITERS_BILLING);

/** Record the quote a writer accepted at upload (status accepted, billed 0 while the pilot is free). */
export async function recordQuote(q: { accountId: string; projectId: string; jobId: string; inputs: Partial<QuoteInputs> }): Promise<void> {
  const rates = await loadRates();
  const res = quote(q.inputs, rates);
  const on = billing();
  const { error } = await adminDb().from('writers_quotes').insert({
    account_id: q.accountId, project_id: q.projectId, job_id: q.jobId,
    inputs: q.inputs, price_cents: res.price_cents, billed_cents: on ? res.price_cents : 0,
    eta_minutes: res.eta_minutes ?? 120, cost_basis: res.cost ?? {}, rates_version: res.rates_version ?? 'list',
    status: 'accepted', accepted_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
}
