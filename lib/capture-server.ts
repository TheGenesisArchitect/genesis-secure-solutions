// Capture room edits, server side: read the private record with its ETag, apply a pure change (lib/capture-edit.ts),
// write back only if nobody else wrote meanwhile (ifMatch, retried up to 3 times). Used by the room's own buttons
// (/api/console/capture/edit: the click is the yes) and by Helix (lib/helix-mc.ts routes mc_capture* here: a Yes card,
// then mc_confirm). Staff only; the routes check, and presentation mode offers none of it.
import 'server-only';
import { loadFeed, loadSam, opToday, readCaptureTagged, writeCaptureIf, type Opportunity } from '@/lib/capture';
import { buildBrief } from '@/lib/capture-brief';
import { applyCapture, planCapture, undoCapture, type CaptureChange, type CaptureRecord } from '@/lib/capture-edit';
import { capChangeId, captureSigningReady, openCap, signCapUndo, signCapWrite, type CapUndoTok, type CapWriteTok } from '@/lib/helix-capture-tools';

type Who = { id: string; name: string; role: string };
export type CapResult = { ok: boolean; error?: string; choices?: string[]; needs_yes?: boolean; summary?: string; token?: string; done?: string; undo?: string; undo_until?: string; change?: string; say?: string; [k: string]: unknown };

/** Every opportunity on the board (curated re-competes, the daily feeds, hand-added bids) so a decision can name any. */
export async function boardOpps(rec?: CaptureRecord): Promise<Opportunity[]> {
  const [feed, sam] = await Promise.all([loadFeed().catch(() => null), loadSam().catch(() => null)]);
  return [...(rec?.opportunities ?? []), ...(rec?.bids ?? []), ...(sam?.rows ?? []), ...(feed?.rows ?? [])];
}

async function mutate<T>(fn: (rec: CaptureRecord) => { rec?: CaptureRecord; out: T }): Promise<T> {
  for (let i = 0; i < 3; i++) {
    const cur = await readCaptureTagged<CaptureRecord>();
    if (!cur) throw new Error('capture record unavailable');
    const { rec, out } = fn(cur.data);
    if (!rec) return out;
    try { await writeCaptureIf(rec, cur.etag); return out; }
    catch (e) { if (i === 2) throw e; }   // someone wrote meanwhile: read again and re-apply
  }
  throw new Error('unreachable');
}

/** Plan and apply in one step (the room's own buttons: the click is the yes). */
export async function captureEdit(args: Record<string, unknown>, who: Who, changeId: string): Promise<CapResult> {
  const today = opToday();
  const opps = ['decide', 'outcome', 'set_value'].includes(String(args.action)) ? await boardOpps() : [];
  try {
    return await mutate<CapResult>((rec) => {
      const p = planCapture(args, rec, today, [...rec.opportunities, ...opps]);
      if (!p.ok) return { out: { ok: false, error: p.error, choices: p.choices } };
      const a = applyCapture(rec, p.op, who, changeId, p.summary, today);
      return { rec: a.already ? undefined : a.rec, out: { ok: true, done: p.summary, change: a.change.id, already: a.already || undefined } };
    });
  } catch (e) {
    console.error(`[capture-edit] ${e instanceof Error ? e.message : e}`);
    return { ok: false, error: 'The Capture board couldn’t be saved just now. Nothing changed.' };
  }
}

export async function captureUndoById(changeId: string, who: Who): Promise<CapResult> {
  try {
    return await mutate<CapResult>((rec) => {
      const u = undoCapture(rec, changeId, who);
      return 'error' in u ? { out: { ok: false, error: u.error } } : { rec: u.rec, out: { ok: true, done: `Undone: ${u.summary}` } };
    });
  } catch (e) {
    console.error(`[capture-undo] ${e instanceof Error ? e.message : e}`);
    return { ok: false, error: 'Couldn’t undo just now. Try again.' };
  }
}

// ---------- Helix ----------
const STATE: Record<string, string> = { done: 'done', submitted: 'submitted', active: 'in progress', blocked: 'blocked', next: 'next', later: 'later', dropped: 'dropped' };

export async function captureRead(args: Record<string, unknown>): Promise<CapResult> {
  const cur = await readCaptureTagged<CaptureRecord>().catch(() => null);
  if (!cur) return { ok: false, error: 'The Capture board could not be read just now.' };
  const rec = cur.data, today = opToday();
  const want = String(args.item ?? '').trim();
  let items = rec.readiness.filter((r) => r.state !== 'dropped');
  if (want) { const p = planCapture({ action: 'set_note', item: want, text: 'x' }, rec, today); if (!p.ok) return { ok: false, error: p.error, choices: p.choices }; items = items.filter((r) => r.id === p.op.item); }
  const [feed, sam] = await Promise.all([loadFeed().catch(() => null), loadSam().catch(() => null)]);
  const brief = want ? undefined : buildBrief(rec, feed?.rows ?? [], sam?.rows ?? [], today);
  return {
    ok: true, today, updated: rec.updated, brief,
    readiness: items.map((r) => ({ title: r.title, status: STATE[r.state] ?? r.state, window: `${r.start} → ${r.end}`, done: r.done, blocker: r.blocker, now: r.now || undefined, next: r.next, needs_sam: r.needsSam || undefined, commercial: r.lane === 'commercial' ? { market: r.market, buyer: r.buyer, link: r.link } : undefined,
      open_steps: (r.steps ?? []).filter((s) => !s.done).map((s) => (s.who === 'operator' ? `${s.t} (yours)` : s.t)), finished_steps: want ? (r.steps ?? []).filter((s) => s.done).map((s) => `${s.t} (${s.done})`) : undefined })),
    upcoming_dates: rec.milestones.filter((m) => m.date >= today).slice(0, 8),
    open_bids: await (async () => {
      const sam = await loadSam().catch(() => null);
      const bids = [...(rec.bids ?? []), ...(sam?.rows ?? [])].filter((b) => (b.due ?? '') >= today && rec.decisions?.[b.id]?.d !== 'pass');
      return { sam_gov: sam?.state ?? 'not run yet', top: bids.sort((a, b) => b.fit - a.fit).slice(0, 8).map((b) => ({ title: b.title, buyer: b.buyer, due: b.due, fit: b.fit, set_aside: b.setAside, decision: rec.decisions?.[b.id]?.d ?? 'undecided', why: b.why })) };
    })(),
    decisions: Object.entries(rec.decisions ?? {}).slice(0, 20).map(([, d]) => ({ call: d.d, on: d.title, by: d.by, at: d.at.slice(0, 10), note: d.note })),
    completed: rec.log.slice(0, 8),
    recent_changes: (rec.history ?? []).slice(0, 6).map((h: CaptureChange) => ({ at: h.at, by: h.by.name, change: h.summary, undone: h.undone ? true : undefined })),
  };
}

export async function capturePropose(args: Record<string, unknown>, who: Who): Promise<CapResult> {
  if (!captureSigningReady()) return { ok: false, error: 'Helix isn’t set up to make changes here yet.' };
  const cur = await readCaptureTagged<CaptureRecord>().catch(() => null);
  if (!cur) return { ok: false, error: 'The Capture board could not be read just now, so nothing can be checked.' };
  const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v).slice(0, 400)]));
  const p = planCapture(clean, cur.data, opToday(), ['decide', 'outcome', 'set_value'].includes(clean.action) ? await boardOpps(cur.data) : []);
  if (!p.ok) return { ok: false, error: p.error, choices: p.choices };
  return { ok: true, needs_yes: true, summary: p.summary, token: signCapWrite(clean, p.summary, cur.data.rev ?? 0, who), say: `Read this back and ask: ${p.summary} Shall I? Call mc_confirm with the token only after a clear yes.` };
}

/** The yes. If the board moved since the card went up, re-plan from the same words; refuse if that now means something else. */
export async function captureConfirm(token: string, who: Who): Promise<CapResult> {
  const t = openCap<CapWriteTok>(token, 'cpw', who.id);
  if ('error' in t) return { ok: false, error: t.error };
  const id = capChangeId(t.at, t.body);
  const today = opToday();
  const opps = ['decide', 'outcome', 'set_value'].includes(String(t.a.action)) ? await boardOpps() : [];
  try {
    const out = await mutate<CapResult>((rec) => {
      const p = planCapture(t.a, rec, today, [...rec.opportunities, ...opps]);
      const prior = rec.history?.find((h) => h.id === id);
      if (prior) return { out: { ok: true, done: `${prior.summary} It was already done.`, change: id } };
      if (!p.ok) return { out: { ok: false, error: `The board changed since you asked: ${p.error} Nothing changed.`, choices: p.choices } };
      if (p.summary !== t.s) return { out: { ok: false, error: `The board changed since you asked; that would now mean “${p.summary}”. Nothing changed. Ask again if that’s right.` } };
      const a = applyCapture(rec, p.op, who, id, p.summary, today);
      return { rec: a.rec, out: { ok: true, done: `${p.summary.replace(/\.$/, '')}. Done; it shows on the Capture calendar now.`, change: id } };
    });
    if (out.ok) { out.undo = signCapUndo(id, t.s, who); out.undo_until = new Date(Date.now() + 10 * 60_000).toISOString(); out.capture = true; }
    return out;
  } catch (e) {
    console.error(`[capture-confirm] ${e instanceof Error ? e.message : e}`);
    return { ok: false, error: 'The Capture board couldn’t be saved just now. Nothing changed.' };
  }
}

export async function captureUndo(token: string, who: Who): Promise<CapResult> {
  const t = openCap<CapUndoTok>(token, 'cpu', who.id);
  if ('error' in t) return { ok: false, error: t.error };
  const r = await captureUndoById(t.change, who);
  return r.ok ? { ...r, capture: true } : r;
}
