// Capture room edits: one engine for the room's own buttons and for Helix (typed and voice). planCapture() resolves what
// a person said ("the SAM card", "the schools vendor form step", "Jan 10") against the live record and states the change
// plainly; applyCapture() makes it on a copy, with a history entry holding what it replaced, so undoCapture() can put it
// back. Pure and light (no server-only, Blob or database imports) so the Helix tool file and checks can load it.
import type { Capture, Decision, DecisionKind, Milestone, Opportunity, OutcomeKind, ReadyState, Readiness, Step } from './capture.ts';

export const CAPTURE_ACTIONS = ['step_done', 'step_open', 'add_step', 'set_status', 'set_dates', 'set_blocker', 'clear_blocker', 'set_next', 'set_note', 'add_item', 'add_date', 'remove_date', 'log', 'decide', 'add_bid', 'outcome', 'set_value'] as const;
export type CaptureAction = (typeof CAPTURE_ACTIONS)[number];
export const STATES: ReadyState[] = ['done', 'submitted', 'active', 'blocked', 'next', 'later', 'dropped'];
const STATE_WORDS: Record<string, ReadyState> = {
  done: 'done', complete: 'done', completed: 'done', finished: 'done', submitted: 'submitted', sent: 'submitted', filed: 'submitted',
  active: 'active', 'in progress': 'active', started: 'active', working: 'active', blocked: 'blocked', stuck: 'blocked', waiting: 'blocked',
  next: 'next', up: 'next', later: 'later', parked: 'later', dropped: 'dropped', cancelled: 'dropped', canceled: 'dropped',
};
const STATE_LABEL: Record<ReadyState, string> = { done: 'done', submitted: 'submitted', active: 'in progress', blocked: 'blocked', next: 'next', later: 'later', dropped: 'dropped' };

export type CaptureOp = { action: CaptureAction; item?: string; step?: number; text?: string; state?: ReadyState; start?: string; end?: string; date?: string; kind?: Milestone['kind']; who?: 'operator' | 'claude'; needsSam?: boolean;
  /** decide: the opportunity, the call, and what the learning needs to remember about it */
  opp?: string; decision?: DecisionKind; tags?: string[]; buyer?: string; link?: string; amount?: number;
  /** outcome: what happened after a Bid or Team call */
  outcome?: OutcomeKind; agency?: string;
  /** add_item: a commercial lead and its market */
  lane?: 'commercial'; market?: string };
export type CaptureChange = { id: string; at: string; by: { id: string; name: string }; summary: string; op: CaptureOp; before: { item?: Readiness | null; itemId?: string; milestones?: Milestone[]; logAdded?: Capture['log']; decision?: { opp: string; prev: Decision | null }; bidId?: string; value?: { opp: string; prev: NonNullable<Capture['values']>[string] | null } }; undone?: string };
export type CaptureRecord = Capture & { rev?: number; history?: CaptureChange[] };
export type CapturePlan = { ok: true; op: CaptureOp; summary: string } | { ok: false; error: string; choices?: string[] };

const s = (v: unknown, n = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = (v: string) => v.toLowerCase().replace(/[’']/g, '').replace(/@/g, 'at').replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['the', 'a', 'an', 'card', 'item', 'step', 'for', 'of', 'to', 'and', 'on', 'my', 'our', 'with', 'registration', 'mark', 'it']);
const words = (v: string) => norm(v).split(' ').filter((w) => w && !STOP.has(w));
const ALIAS: Record<string, string> = { sam: 'sam', 'sam gov': 'sam', uei: 'sam', cage: 'sam', vetcert: 'vet', sdvosb: 'vet', cmmc: 'cmmc', gsa: 'gsa', 'ga at work': 'tgm', gaatwork: 'tgm', jaggaer: 'tgm', 'team georgia': 'tgm', teaming: 'team', nda: 'team', references: 'pp', reference: 'pp', 'past performance': 'pp', hubzone: 'hubzone', address: 'addr', 'capability statement': 'cap', portals: 'local', 'vendor portals': 'local' };

/** Best single match of `want` among `opts` by id, alias or words; null + choices when absent or ambiguous. */
function pick<T>(opts: T[], want: string, id: (o: T) => string, label: (o: T) => string): { hit: T } | { error: string; choices: string[] } {
  const w = norm(want);
  if (!w) return { error: 'Which one?', choices: opts.map(label) };
  const byId = opts.find((o) => norm(id(o)) === w || ALIAS[w] === id(o));
  if (byId) return { hit: byId };
  const ws = words(want);
  const scored = opts.map((o) => { const hay = ` ${norm(`${id(o)} ${label(o)}`)} `; const n = ws.filter((x) => hay.includes(` ${x}`)).length; return { o, n, all: ws.length > 0 && n === ws.length }; });
  const all = scored.filter((x) => x.all);
  if (all.length === 1) return { hit: all[0].o };
  const best = Math.max(0, ...scored.map((x) => x.n));
  const top = scored.filter((x) => x.n === best && best > 0);
  if (top.length === 1) return { hit: top[0].o };
  return { error: top.length > 1 ? `“${s(want, 60)}” matches more than one.` : `Nothing called “${s(want, 60)}”.`, choices: (top.length > 1 ? top.map((x) => x.o) : opts).map(label) };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m, d)); return t.getUTCMonth() === m && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };
/** "2027-01-10", "Jan 10", "January 10, 2027", "1/10", "1/10/27", "today", "tomorrow", "in 2 weeks" → YYYY-MM-DD (null if unreadable). */
export function parseDate(raw: unknown, today: string): string | null {
  const v = s(raw, 40).toLowerCase().replace(/(\d)(st|nd|rd|th)\b/, '$1');
  if (!v) return null;
  const T = Date.parse(`${today}T00:00:00Z`);
  const add = (days: number) => new Date(T + days * 86_400_000).toISOString().slice(0, 10);
  if (v === 'today') return today;
  if (v === 'tomorrow') return add(1);
  const rel = /^in (\d+) (day|days|week|weeks)$/.exec(v); if (rel) return add(Number(rel[1]) * (rel[2].startsWith('week') ? 7 : 1));
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); if (a) return iso(+a[1], +a[2] - 1, +a[3]);
  const year = (m: number, d: number, y?: string) => { if (y) return iso(y.length === 2 ? 2000 + +y : +y, m, d); const ty = +today.slice(0, 4); const c = iso(ty, m, d); return c && c >= add(-30) ? c : iso(ty + 1, m, d); };
  const b = /^([a-z]{3})[a-z]*\.? (\d{1,2})(?:,? (\d{2,4}))?$/.exec(v); if (b && MONTHS.includes(b[1])) return year(MONTHS.indexOf(b[1]), +b[2], b[3]);
  const c = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(v); if (c) return year(+c[1] - 1, +c[2], c[3]);
  return null;
}
const pretty = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Resolve and describe a change. Nothing is changed here. */
export const DECISIONS: Record<string, DecisionKind> = { bid: 'bid', pursue: 'bid', go: 'bid', team: 'team', teaming: 'team', sub: 'team', subcontract: 'team', watch: 'watch', track: 'watch', monitor: 'watch', pass: 'pass', skip: 'pass', 'no bid': 'pass', nobid: 'pass', drop: 'pass' };
const DLABEL: Record<DecisionKind, string> = { bid: 'Bid', team: 'Team (sub to a prime)', watch: 'Watch', pass: 'Pass' };
export const OUTCOMES: Record<string, OutcomeKind> = { submitted: 'submitted', submit: 'submitted', sent: 'submitted', 'turned in': 'submitted', filed: 'submitted',
  won: 'won', win: 'won', awarded: 'won', award: 'won', 'we won': 'won', lost: 'lost', lose: 'lost', 'not selected': 'lost', 'no award': 'lost', 'not awarded': 'lost' };
const OLABEL: Record<OutcomeKind, string> = { submitted: 'Submitted', won: 'Won', lost: 'Lost' };
/** "$89,000", "89k", "1.2M", "89000" -> dollars; 0 when it isn't a positive amount */
export const parseMoney = (v: unknown) => { const t = String(v ?? '').replace(/[$,\s]/g, '').toLowerCase(); const m = /^(\d+(?:\.\d+)?)(k|m)?$/.exec(t); return m ? Math.round(Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1)) : 0; };
const usd = (n: number) => `$${n.toLocaleString('en-US')}`;
/** What the fit learning remembers about an opportunity: its service tag and its buyer's top-level agency. */
export const oppTags = (o: Opportunity) => [o.why?.[0], o.buyer.split(' · ')[0]].filter((x): x is string => !!x);

/** Resolve and describe a change. Nothing is changed here. `opps` = every opportunity on the board (for decide). */
export function planCapture(args: Record<string, unknown>, rec: CaptureRecord, today: string, opps: Opportunity[] = []): CapturePlan {
  const action = s(args.action, 20) as CaptureAction;
  if (!CAPTURE_ACTIONS.includes(action)) return { ok: false, error: 'What should change: finish or reopen a step, add a step, set a status, set dates, set or clear a blocker, set what is next, add an item, add or remove a date, or log something done?' };
  const R = rec.readiness;
  const findItem = (want: unknown) => pick(R, s(want, 80), (r) => r.id, (r) => r.title);

  if (action === 'decide') {
    const d = DECISIONS[norm(s(args.decision ?? args.status, 20))];
    if (!d) return { ok: false, error: 'Bid, Team, Watch or Pass?' };
    const pool = [...opps, ...(rec.bids ?? [])].filter((o, i, a) => a.findIndex((x) => x.id === o.id) === i);
    if (!pool.length) return { ok: false, error: 'There are no opportunities on the board to decide on.' };
    const f = pick(pool, s(args.opp ?? args.item ?? args.text, 120), (o) => o.id, (o) => `${o.title} (${o.buyer.split(' · ')[0]})`);
    if ('error' in f) return { ok: false, error: f.error, choices: f.choices.slice(0, 8) };
    const o = f.hit, prev = rec.decisions?.[o.id];
    if (prev?.d === d) return { ok: false, error: `${o.title} is already marked ${DLABEL[d]}.` };
    const note = s(args.note, 200) || undefined;
    const worth = rec.values?.[o.id]?.amount ?? o.amount;
    return { ok: true, op: { action, opp: o.id, decision: d, text: note, tags: oppTags(o), buyer: o.title, agency: o.buyer || undefined, amount: worth > 0 ? worth : undefined }, summary: `${DLABEL[d]}: ${o.title} (${o.buyer.split(' · ')[0]}${o.due ? `, due ${pretty(o.due)}` : ''})${prev ? `, was ${DLABEL[prev.d]}` : ''}${note ? `: “${note}”` : ''}.` };
  }
  if (action === 'outcome' || action === 'set_value') {
    const pool = [...opps, ...(rec.bids ?? [])].filter((o, i, a) => a.findIndex((x) => x.id === o.id) === i);
    // a decided bid may have left the feed (its due date passed): it is still on the board through its decision
    const gone = Object.entries(rec.decisions ?? {}).filter(([id]) => !pool.some((o) => o.id === id))
      .map(([id, d]) => ({ id, title: d.title ?? id, buyer: d.buyer ?? '', amount: d.amount ?? 0 } as Opportunity));
    const all = [...pool, ...gone];
    if (!all.length) return { ok: false, error: 'There are no opportunities on the board.' };
    const f = pick(all, s(args.opp ?? args.item ?? args.text, 120), (o) => o.id, (o) => `${o.title}${o.buyer ? ` (${o.buyer.split(' · ')[0]})` : ''}`);
    if ('error' in f) return { ok: false, error: f.error, choices: f.choices.slice(0, 8) };
    const o = f.hit, amount = parseMoney(args.amount) || undefined;
    if (action === 'set_value') {
      if (!amount) return { ok: false, error: 'What is it worth? Say an amount like $89,000.' };
      const src = s(args.note ?? args.text2, 120) || undefined;
      return { ok: true, op: { action, opp: o.id, amount, text: src, buyer: o.title }, summary: `${o.title}: value ${usd(amount)}${src ? ` (${src})` : ''}.` };
    }
    const out = OUTCOMES[norm(s(args.outcome ?? args.status ?? args.decision, 20))];
    if (!out) return { ok: false, error: 'Submitted, Won or Lost?' };
    const dec = rec.decisions?.[o.id];
    if (!dec || (dec.d !== 'bid' && dec.d !== 'team')) return { ok: false, error: `${o.title} isn’t marked Bid or Team yet, so there is no result to record.` };
    if (dec.outcome?.o === out && !amount) return { ok: false, error: `${o.title} is already marked ${OLABEL[out]}.` };
    const note = s(args.note, 200) || undefined;
    return { ok: true, op: { action, opp: o.id, outcome: out, amount, text: note, buyer: o.title }, summary: `${OLABEL[out]}: ${o.title}${amount ? `, ${usd(amount)}` : ''}${dec.outcome ? `, was ${OLABEL[dec.outcome.o]}` : ''}${note ? `: “${note}”` : ''}.` };
  }
  if (action === 'add_bid') {
    const t = s(args.text ?? args.title, 160); if (!t) return { ok: false, error: 'What is the solicitation called?' };
    const due = parseDate(args.date ?? args.due ?? args.end, today); if (!due) return { ok: false, error: 'When are responses due? Say a date like Jan 10.' };
    if (due < today) return { ok: false, error: 'That due date has already passed.' };
    const buyer = s(args.buyer, 120) || 'Buyer not named';
    const link = /^https:\/\/[^\s]+$/.test(s(args.link, 400)) ? s(args.link, 400) : undefined;
    const amount = Number(String(args.amount ?? '').replace(/[$,\s]/g, '').replace(/k$/i, '000').replace(/m$/i, '000000')) || undefined;
    return { ok: true, op: { action, text: t, date: due, buyer, link, amount }, summary: `Add open bid “${t}” (${buyer}), responses due ${pretty(due)}.` };
  }
  if (action === 'log') {
    const text = s(args.text, 240); if (!text) return { ok: false, error: 'What should the log say?' };
    const date = args.date ? parseDate(args.date, today) : today; if (!date) return { ok: false, error: 'Say the date like Jan 10 or 2027-01-10.' };
    return { ok: true, op: { action, text, date }, summary: `Log “${text}” as done on ${pretty(date)}.` };
  }
  if (action === 'add_date') {
    const title = s(args.text ?? args.title, 160); if (!title) return { ok: false, error: 'What is the date for?' };
    const date = parseDate(args.date, today); if (!date) return { ok: false, error: 'Which date? Say it like Jan 10 or 2027-01-10.' };
    const kind = (['deadline', 'target', 'event'].includes(s(args.kind, 10)) ? s(args.kind, 10) : 'deadline') as Milestone['kind'];
    return { ok: true, op: { action, text: title, date, kind }, summary: `Add a ${kind} on ${pretty(date)}: “${title}”.` };
  }
  if (action === 'remove_date') {
    const m = pick(rec.milestones, s(args.text ?? args.title, 120), (x) => `${x.date} ${x.title}`, (x) => `${pretty(x.date)}: ${x.title}`);
    if ('error' in m) return { ok: false, ...m };
    return { ok: true, op: { action, text: m.hit.title, date: m.hit.date }, summary: `Remove the date ${pretty(m.hit.date)}: “${m.hit.title}”.` };
  }
  if (action === 'add_item') {
    const title = s(args.text ?? args.title, 140); if (!title) return { ok: false, error: 'What is the new readiness item called?' };
    const start = args.start ? parseDate(args.start, today) : today, end = args.end ? parseDate(args.end, today) : null;
    if (!start) return { ok: false, error: 'Say the start date like Jan 10.' };
    if (!end) return { ok: false, error: 'When should it be finished? Say a date like Feb 1.' };
    const lead = /^(commercial|private|lead|business)/i.test(s(args.lane, 20)) || !!s(args.market, 60);
    if (end < start) return { ok: false, error: 'The finish date is before the start.' };
    const state = STATE_WORDS[norm(s(args.status, 20))] ?? 'next';
    if (lead) {
      const market = s(args.market, 60) || 'Commercial', buyer = s(args.buyer, 120) || undefined;
      const link = /^https:\/\/[^\s]+$/.test(s(args.link, 400)) ? s(args.link, 400) : undefined;
      return { ok: true, op: { action, text: title, start, end, state, lane: 'commercial', market, buyer, link }, summary: `Add commercial lead “${title}” (${market}${buyer ? `, ${buyer}` : ''}; ${STATE_LABEL[state]}, ${pretty(start)} → ${pretty(end)}).` };
    }
    return { ok: true, op: { action, text: title, start, end, state, needsSam: /^(true|yes|1)$/i.test(s(args.needs_sam, 5)) }, summary: `Add readiness item “${title}” (${STATE_LABEL[state]}, ${pretty(start)} → ${pretty(end)}).` };
  }

  // the rest act on one readiness item; a step can also name its item implicitly
  let item: Readiness | undefined;
  if (args.item) { const f = findItem(args.item); if ('error' in f) return { ok: false, ...f }; item = f.hit; }
  if ((action === 'step_done' || action === 'step_open') && args.step) {
    const every = (item ? [item] : R).flatMap((r) => (r.steps ?? []).map((st, i) => ({ r, st, i })));
    // finishing looks at open steps, reopening at finished ones (falls back to all, so "already done" can be said)
    const fit = every.filter((x) => (action === 'step_done' ? !x.st.done : !!x.st.done));
    const pool = fit.length && !('error' in pick(fit, s(args.step, 120), (x) => `${x.r.id} ${x.i + 1}`, (x) => `${x.r.title}: ${x.st.t}`)) ? fit : every;
    if (!pool.length) return { ok: false, error: item ? `${item.title} has no steps.` : 'No readiness item has steps.' };
    const f = pick(pool, s(args.step, 120), (x) => `${x.r.id} ${x.i + 1}`, (x) => `${x.r.title}: ${x.st.t}`);
    if ('error' in f) return { ok: false, ...f };
    const { r, st, i } = f.hit;
    if (action === 'step_done' && st.done) return { ok: false, error: `“${st.t}” is already done (${pretty(st.done)}).` };
    if (action === 'step_open' && !st.done) return { ok: false, error: `“${st.t}” is still open.` };
    const date = action === 'step_done' ? (args.date ? parseDate(args.date, today) : today) : undefined;
    if (action === 'step_done' && !date) return { ok: false, error: 'Say the date like Jan 10.' };
    return { ok: true, op: { action, item: r.id, step: i, date: date ?? undefined }, summary: action === 'step_done' ? `${r.title}: mark “${st.t}” done${date !== today ? ` on ${pretty(date!)}` : ' today'}.` : `${r.title}: reopen “${st.t}”.` };
  }
  if (!item) return { ok: false, error: 'Which readiness item?', choices: R.map((r) => r.title) };
  if (action === 'step_done' || action === 'step_open') {
    const open = (item.steps ?? []).map((st, i) => ({ st, i })).filter((x) => (action === 'step_done' ? !x.st.done : !!x.st.done));
    if (open.length === 1) return planCapture({ ...args, step: `${item.id} ${open[0].i + 1}` }, rec, today);
    return { ok: false, error: `Which step of ${item.title}?`, choices: open.map((x) => x.st.t) };
  }
  if (action === 'add_step') {
    const text = s(args.text, 200); if (!text) return { ok: false, error: 'What is the step?' };
    const who = s(args.who, 10) === 'operator' ? 'operator' : undefined;
    return { ok: true, op: { action, item: item.id, text, who }, summary: `${item.title}: add step “${text}”${who ? ' (yours)' : ''}.` };
  }
  if (action === 'set_status') {
    const state = STATE_WORDS[norm(s(args.status, 20))];
    if (!state) return { ok: false, error: 'Which status: done, submitted, in progress, blocked, next, later or dropped?' };
    if (state === item.state) return { ok: false, error: `${item.title} is already ${STATE_LABEL[state]}.` };
    const extra = state === 'blocked' && !item.blocker ? ' Say what is blocking it next, so the card shows why.' : '';
    return { ok: true, op: { action, item: item.id, state, date: state === 'done' || state === 'submitted' ? today : undefined }, summary: `${item.title}: ${STATE_LABEL[item.state]} → ${STATE_LABEL[state]}.${extra}` };
  }
  if (action === 'set_dates') {
    const start = args.start ? parseDate(args.start, today) : item.start, end = args.end ? parseDate(args.end, today) : item.end;
    if (!start || !end) return { ok: false, error: 'Say the dates like Jan 10 or 2027-01-10.' };
    if (end < start) return { ok: false, error: 'The end date is before the start.' };
    if (start === item.start && end === item.end) return { ok: false, error: 'Those are already its dates.' };
    return { ok: true, op: { action, item: item.id, start, end }, summary: `${item.title}: window ${pretty(item.start)} → ${pretty(item.end)} becomes ${pretty(start)} → ${pretty(end)}.` };
  }
  if (action === 'set_blocker') {
    const text = s(args.text, 300); if (!text) return { ok: false, error: 'What is blocking it?' };
    return { ok: true, op: { action, item: item.id, text }, summary: `${item.title}: blocked by “${text}”${item.state !== 'blocked' ? ' (status becomes blocked)' : ''}.` };
  }
  if (action === 'clear_blocker') {
    if (!item.blocker && item.state !== 'blocked') return { ok: false, error: `${item.title} isn’t blocked.` };
    return { ok: true, op: { action, item: item.id }, summary: `${item.title}: clear the blocker and set it in progress.` };
  }
  const text = s(args.text, 300); if (!text) return { ok: false, error: action === 'set_next' ? 'What is next?' : 'What should the card say?' };
  return { ok: true, op: { action, item: item.id, text }, summary: action === 'set_next' ? `${item.title}: next is “${text}”.` : `${item.title}: status note becomes “${text}”.` };
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Make the change on a copy; the history entry keeps what it replaced and the log lines it added. `id` makes a repeated
 *  yes a no-op. `today` is the operator's date (America/New_York), never the server's UTC date. */
export function applyCapture(rec: CaptureRecord, op: CaptureOp, by: { id: string; name: string }, id: string, summary: string, today: string, now = new Date()): { rec: CaptureRecord; change: CaptureChange; already: boolean } {
  const prior = rec.history?.find((h) => h.id === id);
  if (prior) return { rec, change: prior, already: true };
  const r = clone(rec);
  const idx = op.item ? r.readiness.findIndex((x) => x.id === op.item) : -1;
  const item = idx >= 0 ? r.readiness[idx] : undefined;
  if (op.item && op.action !== 'add_item' && !item) throw new Error(`no readiness item ${op.item}`);
  const before: CaptureChange['before'] = { itemId: op.item, item: item ? clone(item) : op.action === 'add_item' ? null : undefined, logAdded: [] };
  const log = (what: string, date = today) => { const e = { date, what }; r.log = [e, ...r.log].slice(0, 200); before.logAdded!.push(e); };
  switch (op.action) {
    case 'step_done': { const st = item!.steps![op.step!]; st.done = op.date ?? today; log(`${item!.title}: ${st.t}`, st.done); break; }
    case 'step_open': { const st = item!.steps![op.step!]; delete st.done; break; }
    case 'add_step': { const st: Step = { t: op.text! }; if (op.who) st.who = op.who; (item!.steps ??= []).push(st); break; }
    case 'set_status': {
      item!.state = op.state!;
      if (op.state === 'done' || op.state === 'submitted') { item!.done = op.date ?? today; log(`${item!.title} ${op.state}`); }
      else delete item!.done;
      if (op.state !== 'blocked') delete item!.blocker;
      break;
    }
    case 'set_dates': item!.start = op.start!; item!.end = op.end!; break;
    case 'set_blocker': item!.blocker = op.text!; item!.state = 'blocked'; delete item!.done; break;
    case 'clear_blocker': delete item!.blocker; if (item!.state === 'blocked') item!.state = 'active'; log(`${item!.title} unblocked`); break;
    case 'set_next': item!.next = op.text!; break;
    case 'set_note': item!.now = op.text!; break;
    case 'add_item': {
      const base = norm(op.text!).split(' ').slice(0, 3).join('-') || 'item';
      let nid = base, n = 2; while (r.readiness.some((x) => x.id === nid)) nid = `${base}-${n++}`;
      op = { ...op, item: nid }; before.itemId = nid;
      r.readiness.push({ id: nid, title: op.text!, state: op.state ?? 'next', needsSam: !!op.needsSam, start: op.start!, end: op.end!, now: '', ...(op.lane ? { lane: op.lane, market: op.market, ...(op.buyer ? { buyer: op.buyer } : {}), ...(op.link ? { link: op.link } : {}) } : {}) });
      break;
    }
    case 'add_date': before.milestones = clone(r.milestones); r.milestones.push({ date: op.date!, title: op.text!, kind: op.kind ?? 'deadline' }); r.milestones.sort((a, b) => a.date.localeCompare(b.date)); break;
    case 'remove_date': before.milestones = clone(r.milestones); r.milestones = r.milestones.filter((m) => !(m.date === op.date && m.title === op.text)); break;
    case 'log': log(op.text!, op.date ?? today); break;
    case 'decide': {
      const prev = r.decisions?.[op.opp!] ?? null;
      before.decision = { opp: op.opp!, prev: prev ? clone(prev) : null };
      (r.decisions ??= {})[op.opp!] = { d: op.decision!, at: now.toISOString(), by: by.name, ...(op.text ? { note: op.text } : {}), title: op.buyer, tags: op.tags,
        ...(op.amount ? { amount: op.amount } : {}), ...(op.agency ? { buyer: op.agency } : {}), ...(prev?.outcome ? { outcome: prev.outcome } : {}) };
      if (op.decision === 'bid' || op.decision === 'team') log(`${op.decision === 'bid' ? 'Bid' : 'Team'} decision: ${op.buyer}`);
      break;
    }
    case 'outcome': {
      const prev = r.decisions![op.opp!];
      before.decision = { opp: op.opp!, prev: clone(prev) };
      prev.outcome = { o: op.outcome!, at: now.toISOString(), by: by.name, ...(op.amount ? { amount: op.amount } : {}), ...(op.text ? { note: op.text } : {}) };
      log(`${OLABEL[op.outcome!]}: ${op.buyer}${op.amount ? ` (${usd(op.amount)})` : ''}`);
      break;
    }
    case 'set_value': {
      const prev = r.values?.[op.opp!] ?? null;
      before.value = { opp: op.opp!, prev: prev ? clone(prev) : null };
      (r.values ??= {})[op.opp!] = { amount: op.amount!, at: now.toISOString(), by: by.name, ...(op.text ? { src: op.text } : {}) };
      const dec = r.decisions?.[op.opp!];
      if (dec) { before.decision = { opp: op.opp!, prev: clone(dec) }; dec.amount = op.amount; }
      break;
    }
    case 'add_bid': {
      const base = `m-${norm(op.text!).split(' ').slice(0, 4).join('-') || 'bid'}`;
      let nid = base, n = 2; while ((r.bids ?? []).some((x) => x.id === nid)) nid = `${base}-${n++}`;
      before.bidId = nid;
      (r.bids ??= []).push({ id: nid, kind: 'bid', source: 'manual', lane: 'feed', title: op.text!, buyer: op.buyer ?? '', incumbent: 'n/a', award: '', usaspending: '', start: today, end: op.date!, due: op.date!, posted: today,
        amount: op.amount ?? 0, naics: '', vehicle: 'Open solicitation', needs: ['sam', 'cap'], fit: 60, next: 'Read the solicitation, then decide Bid, Team, Watch or Pass.', ...(op.link ? { link: op.link } : {}) });
      break;
    }
  }
  const change: CaptureChange = { id, at: now.toISOString(), by, summary, op, before };
  r.history = [change, ...(r.history ?? [])].slice(0, 300);
  r.rev = (r.rev ?? 0) + 1;
  r.updated = today;
  return { rec: r, change, already: false };
}

/** Undo one change: put its item (or the dates list) back and take out only the log lines it added. Refused when a
 *  later change, not itself undone, touched the same item or the dates, so nothing newer is lost. */
export function undoCapture(rec: CaptureRecord, changeId: string, by: { id: string; name: string }, now = new Date()): { rec: CaptureRecord; summary: string } | { error: string } {
  const hist = rec.history ?? [];
  const at = hist.findIndex((x) => x.id === changeId);
  if (at < 0) return { error: 'That change isn’t in the history.' };
  const h = hist[at];
  if (h.undone) return { error: 'That change was already undone.' };
  if (h.id.endsWith('-undo')) return { error: 'An undo can’t be undone; make the change again instead.' };
  const b = h.before;
  const touches = (x: CaptureChange) => !x.undone && !x.id.endsWith('-undo') && ((b.itemId && x.before.itemId === b.itemId) || (b.milestones && x.before.milestones) || (b.decision && x.before.decision?.opp === b.decision.opp) || (b.bidId && (x.before.bidId === b.bidId || x.before.decision?.opp === b.bidId)) || (b.value && x.before.value?.opp === b.value.opp));
  const later = hist.slice(0, at).find(touches);
  if (later) return { error: `A later change touched this (“${later.summary}”). Undo that first.` };
  const r = clone(rec);
  if (b.itemId) {
    const i = r.readiness.findIndex((x) => x.id === b.itemId);
    if (b.item === null) { if (i >= 0) r.readiness.splice(i, 1); } else if (b.item && i >= 0) r.readiness[i] = clone(b.item);
  }
  if (b.milestones) r.milestones = clone(b.milestones);
  if (b.decision) { r.decisions ??= {}; if (b.decision.prev) r.decisions[b.decision.opp] = clone(b.decision.prev); else delete r.decisions[b.decision.opp]; }
  if (b.bidId) r.bids = (r.bids ?? []).filter((x) => x.id !== b.bidId);
  if (b.value) { r.values ??= {}; if (b.value.prev) r.values[b.value.opp] = clone(b.value.prev); else delete r.values[b.value.opp]; }
  for (const e of b.logAdded ?? []) { const i = r.log.findIndex((x) => x.date === e.date && x.what === e.what); if (i >= 0) r.log.splice(i, 1); }
  r.history!.find((x) => x.id === changeId)!.undone = now.toISOString();
  r.history = [{ id: `${changeId}-undo`, at: now.toISOString(), by, summary: `Undo: ${h.summary}`, op: h.op, before: {} }, ...r.history!].slice(0, 300);
  r.rev = (r.rev ?? 0) + 1;
  return { rec: r, summary: h.summary };
}

const WEIGHT: Record<DecisionKind, number> = { bid: 2, team: 1.5, watch: 0.5, pass: -2 };
/**
 * Learn from the operator's own calls: each Bid / Team / Watch / Pass leans future opportunities that share its service
 * lane or its agency up or down (±12 at most, 3 points per weighted match), and says why. Undecided rows only; the
 * scored fit is kept as fitBase.
 */
export function learnFit(opps: Opportunity[], decisions: Record<string, Decision> = {}): Opportunity[] {
  const lean = new Map<string, number>();
  for (const d of Object.values(decisions)) for (const t of d.tags ?? []) lean.set(t, (lean.get(t) ?? 0) + WEIGHT[d.d]);
  if (!lean.size) return opps;
  return opps.map((o) => {
    if (decisions[o.id]) return o;
    const hits = oppTags(o).map((t) => [t, lean.get(t) ?? 0] as const).filter(([, w]) => w !== 0);
    if (!hits.length) return o;
    const adj = Math.max(-12, Math.min(12, Math.round(hits.reduce((n, [, w]) => n + w * 3, 0))));
    if (!adj) return o;
    const [t] = hits.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
    return { ...o, fitBase: o.fit, fit: Math.max(0, Math.min(100, o.fit + adj)), why: [...(o.why ?? []), adj > 0 ? `you've pursued similar (${t}): +${adj}` : `you've passed on similar (${t}): ${adj}`] };
  });
}
