// Tests for the Writer's Room database move (record routing, etags) and the quote engine (cost plus margin, pilot
// covering the price while billing is off). Synthetic rates only: the real rate card is private.
//   node scripts/test-writers-store.mts
import { accountOfDoc, dbEtag, isRecordPrefix, parseDbEtag, route, storeMode } from '../lib/writers-store-core.ts';
import { createHmac } from 'node:crypto';
import { checkoutForm, paidCheckout, roomsLeft, verifyStripe } from '../lib/writers-billing-core.ts';
import { billingOn, cleanInputs, etaLabel, quote, validRates, writerQuote, type RateCard } from '../lib/writers-quote.ts';

let ok = true, n = 0;
const check = (c: boolean, what: string) => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); ok &&= c; };

// ---------------------------------------------------------------- store routing
check(storeMode(undefined) === 'blob' && storeMode(' DUAL ') === 'dual' && storeMode('db') === 'db' && storeMode('nonsense') === 'blob', 'mode: default blob, dual/db recognised, anything else = blob');
const A = 'a'.repeat(20), J = 'b'.repeat(16);
check(route(`writers/accounts/${A}.json`)?.kind === 'account' && route(`writers/accounts/${A}.json`)?.accountId === A, 'route: account doc carries its tenant');
check(route(`writers/emails/${'c'.repeat(64)}.json`)?.kind === 'email', 'route: email pointer');
check(route(`writers/queue/${J}.json`)?.kind === 'job' && route(`writers/queue/${J}.json`)?.jobId === J, 'route: job doc carries its id');
check(route(`writers/queue/${J}.direction.json`)?.kind === 'direction', 'route: direction record is not mistaken for a job');
check(route('writers/shares.json')?.kind === 'shares', 'route: shares doc');
check(route(`writers/fixes/${J}/fx${'d'.repeat(10)}.json`)?.kind === 'fix', 'route: fix plan');
check(route(`writers/costs/${J}-a3.json`)?.kind === 'costs' && route(`writers/costs/${J}.json`)?.kind === 'costs', 'route: costs per attempt and legacy');
check(route(`writers/ear/${J}.json`)?.kind === 'ear', 'route: ear report');
for (const k of [`writers/rooms/r1/manifest.json`, `writers/rooms/r1/media/a.mp3`, `writers/uploads/${A}/${J}/source.pdf`, `writers/retained/${J}/x.tar`, 'writers/bench/ledger.json', `writers/reviews/${J}/REVIEW.json`])
  check(route(k) === null, `route: ${k.split('/').slice(0, 2).join('/')} stays in Blob`);
check(route(`writers/accounts/${A}.json.bak`) === null && route(`writers/accounts/../x.json`) === null, 'route: near-miss keys are not records');
check(accountOfDoc('job', { accountId: A }) === A && accountOfDoc('job', { accountId: 'x' }) === null && accountOfDoc('fix', { accountId: A }) === null, 'tenant: a job names its account; bad or foreign ids ignored');
check(dbEtag(7) === 'db:7' && parseDbEtag('db:7') === 7 && parseDbEtag('"abc"') === null && parseDbEtag(null) === null && parseDbEtag('db:-1') === null, 'etag: database versions round-trip; Blob etags never parse as versions');
check(isRecordPrefix('writers/costs/') && isRecordPrefix('writers/queue/') && !isRecordPrefix('writers/rooms/') && !isRecordPrefix('writers/retained/x/'), 'list: only record prefixes read the database');

// ---------------------------------------------------------------- quote engine (synthetic rates)
const R: RateCard = {
  schema: 'writers.rates/1', version: 'test-1', credit_usd: 0.01, credits_per_page: 10, dialogue_only_factor: 0.5, design_credits_per_role: 50,
  stages: [
    { id: 'read', label: 'Read and cast', machine: 'cpu', usd_hr: 0.6, base_min: 5, per_page_min: 0, per_role_min: 0.5 },
    { id: 'voice', label: 'Voice', machine: 'cpu', usd_hr: 0.6, base_min: 0, per_page_min: 0.5, per_role_min: 0 },
    { id: 'review', label: 'Review', machine: 'gpu', usd_hr: 6, base_min: 10, per_page_min: 0, per_role_min: 0 },
  ],
  queue_min: 10, fixed_usd: { direction: 0.5 }, margin: 1.5, step_cents: 500, priority_cents: 4000,
  plans: { entry: { label: 'Entry room', price_cents: 9900, rooms: 1, unit: 'one time' }, writer: { label: 'Writer', price_cents: 24900, rooms: 3, unit: 'for 3 rooms' } },
};
check(validRates(R) && !validRates({ ...R, margin: 0.9 }) && !validRates({ ...R, schema: 'x' }) && !validRates(null), 'rates: card validated (margin below 1 refused)');
const small = quote({ pages: 20, roles: 4 }, R);
// cost: voicing 200cr $2, designs 200cr $2, read 7 min $0.07, voice 10 min $0.10, review 10 min $1.00, direction $0.50 = $5.67
check(Math.abs(small.cost!.total_usd - 5.67) < 0.01, `quote: cost is the sum of measured lines ($${small.cost!.total_usd})`);
check(small.price_cents === 9900, 'quote: a small script is held at the $99 entry price');
check(small.eta_minutes === Math.ceil(7 + 10 + 10 + 10), 'quote: time = stage minutes + standard queue');
const big = quote({ pages: 300, roles: 60 }, R);
// cost: 3000cr $30 + 3000cr $30 + read 35 min $0.35 + voice 150 min $1.50 + review $1 + $0.5 = $63.35 -> x1.5 = $95.03 -> $95.05? step 500 -> $100
check(big.price_cents === Math.ceil((big.cost!.total_usd * 1.5 * 100) / 500) * 500 && big.price_cents > 9900, `quote: a big script floors at cost x 1.5 rounded up to $5 ($${big.price_cents / 100})`);
check(big.cost!.margin_pct >= 33, 'quote: the entry room never prices under a 33% margin');
const pr = quote({ pages: 20, roles: 4, priority: true }, R);
check(pr.price_cents === 9900 + 4000 && pr.eta_minutes === small.eta_minutes! - 10, 'quote: priority adds its price and skips the queue wait');
const dlg = quote({ pages: 20, roles: 4, narration: false }, R);
check(dlg.cost!.total_usd < small.cost!.total_usd, 'quote: dialogue-only voicing costs less');
const team = quote({ pages: 300, roles: 60, plan: 'writer' }, R);
check(team.price_cents === 24900 && team.cost!.per_room_cents === 8300, 'quote: a 3-room plan keeps its list price; per room = price / rooms');
check(quote({ plan: 'nope' }, R).plan === 'entry', 'quote: an unknown plan falls back to entry');
const none = quote({ pages: 100 }, null);
check(none.price_cents === 9900 && none.eta_minutes === null && none.cost === null, 'quote: no rate card = list price, time confirmed later, no invented cost');
check(cleanInputs({ pages: 9999, roles: -3 }).pages === 400 && cleanInputs({ roles: -3 }).roles === 1, 'inputs: pages and roles clamped');

// ---------------------------------------------------------------- what the writer sees
const wv = writerQuote(small, false);
const wvs = JSON.stringify(wv);
check(!('cost' in wv) && !/usd|margin|credit|cpu|gpu/i.test(wvs), 'writer view: no cost, margin, credits or machine names');
check(wv.due_cents === 0 && wv.covered_by_pilot && wv.price_cents === 9900, 'pilot: billing off = price shown, nothing due, covered by the pilot');
const wp = writerQuote(small, true);
check(wp.due_cents === 9900 && !wp.covered_by_pilot, 'paid: billing on = the price is due');
check(billingOn(undefined) === false && billingOn('off') === false && billingOn('on') === true, 'billing switch: off unless explicitly on');
check(etaLabel(85) === 'About 1 h 25 min' && etaLabel(40) === 'About 40 min' && etaLabel(null).startsWith('We confirm'), 'eta label');

// ---------------------------------------------------------------- paid service (switched off in the pilot)
const T0 = Date.parse('2026-12-29T22:00:00Z');
check(roomsLeft(false, [], 1, T0) === 2 && roomsLeft(false, [], 3, T0) === 0, 'pilot: billing off = 3 free rooms, no entitlement needed');
const ents = [{ plan: 'entry', rooms: 1, source: 'payment' as const, ends_at: null }, { plan: 'studio', rooms: 12, source: 'payment' as const, ends_at: '2026-01-01T00:00:00Z' }];
check(roomsLeft(true, [], 0, T0) === 0, 'paid: billing on with nothing paid = no room (checkout first)');
check(roomsLeft(true, ents, 0, T0) === 1 && roomsLeft(true, ents, 1, T0) === 0, 'paid: an expired plan grants nothing; a paid entry room is used once');
const f = checkoutForm({ quoteId: '0'.repeat(8) + '-0000-0000-0000-' + '0'.repeat(12), accountId: A, amountCents: 9900, label: 'Entry room', successUrl: 'https://x/ok', cancelUrl: 'https://x/no' });
check(f.get('line_items[0][price_data][unit_amount]') === '9900' && f.get('mode') === 'payment' && f.get('metadata[account_id]') === A, 'checkout: amount and account come from our quote');
let threw = false; try { checkoutForm({ quoteId: 'q', accountId: A, amountCents: 0, label: '', successUrl: '', cancelUrl: '' }); } catch { threw = true; }
check(threw, 'checkout: a zero or fractional amount is refused');
const secret = 'whsec_test', body = '{"x":1}', ts = 1767045600;
const sig = createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
check(verifyStripe(`t=${ts},v1=${sig}`, body, secret, ts + 10), 'webhook: a correctly signed event is accepted');
check(!verifyStripe(`t=${ts},v1=${sig}`, body + ' ', secret, ts + 10) && !verifyStripe(`t=${ts},v1=${sig}`, body, 'other', ts + 10) && !verifyStripe(`t=${ts},v1=${sig}`, body, secret, ts + 900) && !verifyStripe(null, body, secret, ts), 'webhook: tampered body, wrong secret, stale or missing signature refused');
const qid = '12345678-1234-1234-1234-123456789abc';
const ev = { type: 'checkout.session.completed', data: { object: { id: 'cs_1', payment_status: 'paid', amount_total: 9900, metadata: { quote_id: qid, account_id: A } } } };
check(paidCheckout(ev)?.quoteId === qid && paidCheckout({ ...ev, type: 'checkout.session.expired' }) === null && paidCheckout({ ...ev, data: { object: { ...ev.data.object, payment_status: 'unpaid' } } }) === null, 'webhook: only a completed, paid checkout for our quote counts');

console.log(`\n${n} checks, ${ok ? 'all passed' : 'FAILURES'}`);
process.exit(ok ? 0 : 1);
