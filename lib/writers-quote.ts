// Writer's Room quote engine: the PURE half (plain-Node tests load it). A quote is real cost plus margin:
//   price = max(plan price, ceil_to_step(cost x margin)) + priority
// and a promised time built from the same stage model the pipeline runs. THE NUMBERS ARE NOT HERE: measured rates,
// timings and plan prices live in a private rate card (Blob writers/config/rates.json, loaded server-side by
// writers-quote-server.ts) because this repository is public. Without a rate card the quote falls back to the plan's
// list price and says the time will be confirmed, so nothing ever shows a made-up figure.

export type QuoteInputs = { pages: number; roles: number; narration: boolean; format: 'feature' | 'pilot' | 'stage play'; plan: string; priority: boolean };

export type StageRate = { id: string; label: string; machine: string; usd_hr: number; base_min: number; per_page_min: number; per_role_min: number };
export type RateCard = {
  schema: 'writers.rates/1';
  version: string;
  credit_usd: number;                 // hosted voice credit price
  credits_per_page: number;           // speech credits per script page, narration on
  dialogue_only_factor: number;       // share of credits when stage directions are not narrated
  design_credits_per_role: number;
  stages: StageRate[];                // in pipeline order; minutes = base + pages x per_page + roles x per_role
  queue_min: number;                  // expected wait before a machine starts (standard)
  fixed_usd: Record<string, number>;  // direction, review, storage ...
  margin: number;                     // 1.5 = cost plus 50%
  step_cents: number;                 // round the cost-plus figure up to this step
  priority_cents: number;
  plans: Record<string, { label: string; price_cents: number; rooms: number; unit: string }>;
};

export type Quote = {
  plan: string;
  plan_label: string;
  price_cents: number;
  unit: string;
  eta_minutes: number | null;
  stages: { id: string; label: string; minutes: number }[];
  /** internal: never sent to a writer */
  cost: { lines: { label: string; usd: number }[]; total_usd: number; cost_plus_cents: number; per_room_cents: number; margin_pct: number } | null;
  rates_version: string | null;
};

const clampInt = (n: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(n) || 0)));

export function cleanInputs(x: Partial<QuoteInputs>): QuoteInputs {
  const format = x.format === 'pilot' || x.format === 'stage play' ? x.format : 'feature';
  return { pages: clampInt(x.pages, 1, 400), roles: clampInt(x.roles, 1, 120), narration: x.narration !== false, format, plan: typeof x.plan === 'string' ? x.plan : 'entry', priority: x.priority === true };
}

/** Fallback list prices when no rate card loads (the published entry price only). */
export const LIST_PLANS: RateCard['plans'] = { entry: { label: 'Entry room', price_cents: 9900, rooms: 1, unit: 'one time' } };

export function validRates(x: unknown): x is RateCard {
  const r = x as RateCard;
  return !!r && r.schema === 'writers.rates/1' && typeof r.version === 'string' && Array.isArray(r.stages) && r.stages.length > 0
    && [r.credit_usd, r.credits_per_page, r.dialogue_only_factor, r.design_credits_per_role, r.margin, r.step_cents, r.priority_cents, r.queue_min].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)
    && r.margin >= 1 && !!r.plans && typeof r.plans === 'object' && !!r.plans.entry;
}

export function quote(raw: Partial<QuoteInputs>, rates: RateCard | null): Quote {
  const q = cleanInputs(raw);
  const plans = rates?.plans ?? LIST_PLANS;
  const planId = plans[q.plan] ? q.plan : 'entry';
  const plan = plans[planId];
  if (!rates) {
    return { plan: planId, plan_label: plan.label, price_cents: plan.price_cents, unit: plan.unit, eta_minutes: null, stages: [], cost: null, rates_version: null };
  }
  const stages = rates.stages.map((s) => ({ id: s.id, label: s.label, minutes: s.base_min + q.pages * s.per_page_min + q.roles * s.per_role_min, s }));
  const run = stages.reduce((a, b) => a + b.minutes, 0);
  const eta = Math.ceil(run + (q.priority ? 0 : rates.queue_min));
  const credits = Math.round(q.pages * rates.credits_per_page * (q.narration ? 1 : rates.dialogue_only_factor));
  const lines = [
    { label: `Voicing (${credits} credits)`, usd: credits * rates.credit_usd },
    { label: `Voice designs (${q.roles} roles)`, usd: q.roles * rates.design_credits_per_role * rates.credit_usd },
    ...stages.filter((x) => x.s.usd_hr > 0).map((x) => ({ label: `${x.label} on ${x.s.machine} (${Math.round(x.minutes)} min)`, usd: (x.minutes / 60) * x.s.usd_hr })),
    ...Object.entries(rates.fixed_usd ?? {}).map(([k, v]) => ({ label: k, usd: v })),
  ].map((l) => ({ ...l, usd: Math.round(l.usd * 10000) / 10000 }));
  const total = lines.reduce((a, b) => a + b.usd, 0);
  const step = Math.max(1, rates.step_cents);
  const costPlus = Math.ceil((total * rates.margin * 100) / step) * step;
  // a multi-room plan's price is its list price; the single room is floored at cost plus margin
  const base = plan.rooms <= 1 ? Math.max(plan.price_cents, costPlus) : plan.price_cents;
  const price = base + (q.priority ? rates.priority_cents : 0);
  const perRoom = Math.round(price / Math.max(1, plan.rooms));
  const margin = perRoom > 0 ? ((perRoom - total * 100) / perRoom) * 100 : 0;
  return {
    plan: planId, plan_label: plan.label, price_cents: price, unit: plan.unit, eta_minutes: eta,
    stages: stages.map(({ id, label, minutes }) => ({ id, label, minutes: Math.round(minutes * 10) / 10 })),
    cost: { lines, total_usd: Math.round(total * 100) / 100, cost_plus_cents: costPlus, per_room_cents: perRoom, margin_pct: Math.round(margin) },
    rates_version: rates.version,
  };
}

/** What a writer is shown: price and time only (no cost, no margin, no machine names). */
export function writerQuote(q: Quote, billingOn: boolean) {
  return {
    plan: q.plan, plan_label: q.plan_label, unit: q.unit,
    price_cents: q.price_cents,
    due_cents: billingOn ? q.price_cents : 0,          // the pilot covers it while billing is off
    covered_by_pilot: !billingOn,
    eta_minutes: q.eta_minutes,
    stages: q.stages.map(({ id, label, minutes }) => ({ id, label, minutes })),
  };
}

export const billingOn = (v: string | undefined) => /^(on|1|true|yes)$/i.test((v ?? '').trim());

export function etaLabel(min: number | null): string {
  if (min === null) return 'We confirm the time when your script is read';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return `About ${h ? `${h} h ` : ''}${m} min`;
}
