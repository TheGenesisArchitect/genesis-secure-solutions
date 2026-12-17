// Helix ⇄ Capture room: the voice and typed tools that move the government-contracting board (readiness steps, status,
// dates, blockers, deadlines, the completed log). Light on purpose, like lib/helix-mc-tools.ts: tool declarations, the
// rules Helix follows and the signed tokens; the Blob read-modify-write is lib/capture-server.ts and the resolving and
// undo logic is lib/capture-edit.ts. Same trust model as Mission Control: a write only puts a Yes card up; the change is
// made on a clear yes (or the tap) and can be undone for ten minutes. Tokens carry a "cap." prefix so the shared
// mc_confirm / mc_undo buttons route here, and a separate HMAC domain so they can't cross lanes.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { CAPTURE_ACTIONS } from './capture-edit.ts';

export const CAPTURE_READ = 'mc_capture_status';
export const CAPTURE_WRITE = 'mc_capture';
export const isCaptureToken = (t: unknown) => String(t ?? '').startsWith('cap.');

type Who = { id: string; name: string; role: string };
export type CapWriteTok = { t: 'cpw'; a: Record<string, unknown>; s: string; rev: number; u: Who; at: number; e: number };
export type CapUndoTok = { t: 'cpu'; change: string; s: string; u: Who; at: number; e: number };
const TEN_MIN = 10 * 60_000;
const SECRET = () => process.env.HELIX_ACT_SECRET || process.env.CRON_SECRET || '';
export const captureSigningReady = () => Boolean(SECRET());
const KEY = () => createHmac('sha256', SECRET()).update('genovus helix capture room v1').digest();
const mac = (body: string) => createHmac('sha256', KEY()).update(body).digest('base64url');

function seal(p: CapWriteTok | CapUndoTok) { const body = Buffer.from(JSON.stringify(p)).toString('base64url'); return `cap.${body}.${mac(body)}`; }
export function openCap<T extends CapWriteTok | CapUndoTok>(token: string, kind: T['t'], userId: string, now = Date.now()): (T & { body: string }) | { error: string } {
  const [pre, body, sig] = String(token ?? '').split('.');
  if (pre !== 'cap' || !body || !sig || !SECRET()) return { error: 'There is nothing waiting for a yes. Ask again.' };
  const want = Buffer.from(mac(body)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { error: 'That confirmation is not valid. Ask again.' };
  let p: T;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString()) as T; } catch { return { error: 'That confirmation is not valid. Ask again.' }; }
  if (p.t !== kind) return { error: kind === 'cpu' ? 'That is not an undo.' : 'That is not a Capture confirmation.' };
  if (p.u.id !== userId) return { error: 'That confirmation belongs to someone else.' };
  if (now > p.e) return { error: kind === 'cpu' ? 'Too late to undo (ten minutes have passed).' : 'That confirmation expired (ten minutes). Ask again.' };
  return { ...p, body };
}
export const signCapWrite = (args: Record<string, unknown>, summary: string, rev: number, who: Who, now = Date.now()) => seal({ t: 'cpw', a: args, s: summary, rev, u: who, at: now, e: now + TEN_MIN });
export const signCapUndo = (change: string, summary: string, who: Who, now = Date.now()) => seal({ t: 'cpu', change, s: summary, u: who, at: now, e: now + TEN_MIN });
/** The change id for a yes: the same token always names the same change, so a spoken yes plus a tap applies once. */
export const capChangeId = (atMs: number, body: string) => `hx-${atMs.toString(36)}-${createHash('sha256').update(body).digest('hex').slice(0, 10)}`;

export const captureTools = [
  { name: CAPTURE_READ, description: 'The Capture room (government contracting plus commercial leads) right now, read live: readiness items and commercial leads (marked commercial) with status, open steps (yours marked), blockers and dates; upcoming deadlines; the latest completed log; recent changes. Optional item (its name, like "SAM" or "vendor portals").', parameters: { type: 'OBJECT', properties: { item: { type: 'STRING' } } } },
  { name: CAPTURE_WRITE, description: 'Change the Capture room board. action: step_done (finish a step; step = a few words of it, item optional, date optional), step_open (reopen a step), add_step (item, text, who=operator if it is the operator\'s), set_status (item, status done|submitted|in progress|blocked|next|later|dropped), set_dates (item, start and/or end), set_blocker (item, text), clear_blocker (item), set_next (item, text), set_note (item, text), add_item (text = title, start, end, status, needs_sam; for a commercial lead add lane=commercial, market like Film & TV | Corporate supplier program | Small business | Nonprofit & private institutions, buyer, link), add_date (text, date, kind deadline|target|event), remove_date (text), log (text, date optional: something finished), decide (opp = a few words of an open bid or award, decision bid|team|watch|pass, note optional: the operator call on it), add_bid (text = solicitation title, buyer, date = responses due, link optional https URL, amount optional), outcome (opp, outcome submitted|won|lost, amount optional = the award or our price: only on a Bid or Team call, only when the operator says it happened), set_value (opp, amount, note = where the figure comes from, e.g. \"RFP p.2\": a stated dollar value the feed lacked; never an estimate). Dates as spoken ("Jan 10", "in 2 weeks", "tomorrow"). Puts a Yes card up; nothing changes until mc_confirm after a clear yes.', parameters: { type: 'OBJECT', properties: { action: { type: 'STRING', enum: [...CAPTURE_ACTIONS] }, item: { type: 'STRING' }, step: { type: 'STRING' }, text: { type: 'STRING' }, status: { type: 'STRING' }, start: { type: 'STRING' }, end: { type: 'STRING' }, date: { type: 'STRING' }, kind: { type: 'STRING', enum: ['deadline', 'target', 'event'] }, who: { type: 'STRING' }, needs_sam: { type: 'STRING' }, lane: { type: 'STRING', enum: ['commercial'] }, market: { type: 'STRING' }, opp: { type: 'STRING' }, decision: { type: 'STRING', enum: ['bid', 'team', 'watch', 'pass'] }, outcome: { type: 'STRING', enum: ['submitted', 'won', 'lost'] }, note: { type: 'STRING' }, buyer: { type: 'STRING' }, link: { type: 'STRING' }, amount: { type: 'STRING' } }, required: ['action'] } },
];

export const captureRules = (voice: boolean) => `
CAPTURE ROOM (government contracting: GSS readiness, the calendar, bids; plus a Commercial lane of private-sector leads that need no SAM: film and TV, corporate supplier programs, small business, nonprofits). You keep this board current:
- Commercial leads are items too: their steps, status, dates and next move change with the same actions (pursuing = in progress, watching = later, passed = dropped, won = done).
- Reading: ${voice ? 'call' : 'look up'} ${CAPTURE_READ} for where a registration, step or deadline stands, the best open bids and the operator's Bid / Team / Watch / Pass calls (read live; fresher than the BRIEF).
- Bids: Bid / Team / Watch / Pass is the operator's call: record it only when they say it (decide). Recommend from fit, set-aside and readiness if asked, and say what a bid still needs (SAM, VetCert, capability statement). Never claim we bid or submitted anything. Opportunity vs wins: answer from the room's KPI (stated values only); record a result (outcome) only when the operator says it, never infer a win.
- Writing: ${CAPTURE_WRITE} finishes or reopens steps, sets status, dates, blockers and what is next, adds items, deadlines and log lines. It only puts a card up. ${voice ? 'Read the summary out and ask "Shall I?". Only after a clear yes, call mc_confirm with the card\'s token; to take it back within ten minutes, mc_undo with the undo token.' : `Reply with only {"lookup": {"tool": "${CAPTURE_WRITE}", "args": {...}}, "answer": "One moment."}; a Yes card goes on screen and the person taps it. Never say it is done before they tap.`}
- If it answers with choices ("which step?"), read them out and ask; never guess between two steps.
- The change shows on the Capture calendar at once (not "within a few minutes").
- Supplier portals: the State of Georgia, Fayette County and Peachtree City buy through GA@WORK, which runs on the JAGGAER Supplier Network (app01.jaggaer.com; the operator signs in). Guide by its left menu: Suppliers > Manage Company Network Profile (tabs Company Overview, Business Details with NAICS and keywords, Addresses, Contacts, Locations, Diversity, Insurance, Payment Information, Tax Information, History); Sourcing > Search Events for open bids and invitations; Orders for purchase orders and invoices; Suppliers > Manage Customer Registrations for registration status. The profile is complete; tax ID, W-9, bank details, insurance numbers, Intent to Bid and any bid response are the operator's. A new event in the portal is a bid to add to the board for their call, never something we answer.
- Use the operator's own words. Never mark anything submitted, certified or signed that they did not say happened; nothing is bid or submitted to a buyer from here.`;
