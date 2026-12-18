// Helix Notes in the Enterprise console: the pure part (no I/O), shared by the room, its API and the checks.
// A note is never a dead end: it gets a plan (the build agent), becomes a Mission Control work order (a draft until the
// operator approves it), or is started, finished or dismissed by a person. The order a note became is kept on the note
// (work.order) so the room can show that order's live state from the staff snapshot.

export type NoteKind = 'idea' | 'action_item' | 'question' | 'risk';
export type NoteOrder = { id: string; project: string; lane: string; at: string; by: string; prev: string };
export type NoteWork = { title?: string; summary?: string; area?: string; steps?: string[]; acceptance?: string[]; risks?: string[]; effort?: string; error?: string; order?: NoteOrder };
export type NoteRow = { id: string; kind: string; text: string; chapter: string | null; status: string; work: NoteWork | null; created_at: string; updated_at: string; source?: string | null; tenant?: string | null; staff_tour?: boolean };
export type OrderState = { order: string; state: string; title?: string; worker?: string | null };

export const KIND_LABEL: Record<string, string> = { idea: 'Idea', action_item: 'Action item', question: 'Question', risk: 'Risk' };
export const LANES = ['production', 'engineering', 'rnd', 'planning'] as const;

/** Where a note came from, as a room or page to open (the chapter it was taken in). */
export const SOURCE: Record<string, { label: string; href: string }> = {
  mission: { label: 'Mission Control', href: '/console/enterprise/mission' },
  'ask-helix': { label: 'Ask Helix', href: '/console/enterprise/notes' },
  map: { label: 'National map', href: '/vision' }, market: { label: 'Market brief', href: '/vision' },
  content: { label: 'Content Desk', href: '/console/content' }, studio: { label: 'Studio', href: '/console/studio' },
  calendar: { label: 'Calendar', href: '/vision' }, calls: { label: 'Call Desk', href: '/vision' }, funnel: { label: 'Funnel & BI', href: '/vision' },
  flywheel: { label: 'Flywheel', href: '/vision' }, helix: { label: 'Helix Live', href: '/vision' },
};

const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

/** The lane a note's work belongs in: the plan's area first, then the kind of note. */
export function laneFor(n: Pick<NoteRow, 'kind' | 'work'>): (typeof LANES)[number] {
  const a = (n.work?.area ?? '').toLowerCase();
  if (/studio|content|motion|sound|campaign/.test(a)) return 'production';
  if (/platform|helix|scanner|call|compliance|billing|enterprise/.test(a)) return 'engineering';
  if (/finance|capture|other/.test(a)) return 'planning';
  return n.kind === 'idea' ? 'rnd' : n.kind === 'question' ? 'planning' : 'engineering';
}

/** The work order a note becomes: its plan's title and "done when" checks if the build agent drafted one, else the note. */
export function orderFromNote(n: Pick<NoteRow, 'kind' | 'text' | 'work'>): { title: string; done_when: string; lane: (typeof LANES)[number] } {
  const w = n.work && !n.work.error && n.work.title && !/^out of scope/i.test(n.work.title) ? n.work : null;
  const title = clip(w?.title ?? `${KIND_LABEL[n.kind] ?? 'Note'}: ${n.text}`, 150);
  const checks = (w?.acceptance ?? []).filter(Boolean);
  const done_when = clip(checks.length ? checks.join('; ') : n.kind === 'question'
    ? `the question is answered and the answer is saved where Helix can find it (${n.text})`
    : `the note is handled and the operator has confirmed it (${n.text})`, 290);
  return { title, done_when, lane: laneFor(n) };
}

export const ageDays = (iso: string, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));
export const STALE_DAYS = 7;

export type Group = 'move' | 'agent' | 'progress' | 'done';
export const GROUP_LABEL: Record<Group, { title: string; sub: string }> = {
  move: { title: 'Needs a move', sub: 'Plan it, send it to an agent, start it, or dismiss it. Oldest first.' },
  agent: { title: 'With an agent', sub: 'The build agent is drafting a plan, or a work order is in Mission Control' },
  progress: { title: 'In progress', sub: 'Someone on the team is on it' },
  done: { title: 'Done', sub: 'Finished or dismissed' },
};

/** Which column a note sits in. A note with a work order sits with the agent until that order is done or declined. */
export function groupOf(n: NoteRow, orders: Map<string, OrderState>): Group {
  if (['done', 'dismissed'].includes(n.status)) return 'done';
  if (n.work?.order) {
    const o = orders.get(n.work.order.id);
    return o && ['done', 'declined', 'failed'].includes(o.state) ? 'progress' : 'agent';
  }
  if (['drafting', 'handed_off'].includes(n.status)) return 'agent';
  if (['in_progress', 'accepted'].includes(n.status)) return 'progress';
  return 'move';
}

/** The notes in their columns: "Needs a move" oldest first (so nothing sinks), the rest newest first. */
export function groupNotes(notes: NoteRow[], orders: Map<string, OrderState>): Record<Group, NoteRow[]> {
  const out: Record<Group, NoteRow[]> = { move: [], agent: [], progress: [], done: [] };
  for (const n of notes) out[groupOf(n, orders)].push(n);
  out.move.sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const g of ['agent', 'progress', 'done'] as Group[]) out[g].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return out;
}

/** What the linked order is doing, in words. */
export function orderLine(o: NoteOrder, live: OrderState | undefined): string {
  if (!live) return `Work order ${o.id} recorded; it reaches Mission Control within a few minutes.`;
  const s: Record<string, string> = { draft: 'a draft waiting for the operator to approve it', queued: 'approved and queued for a worker', running: `being worked${live.worker ? ` by ${live.worker}` : ''}`, stale: 'stalled (no recent heartbeat)', done: 'done', declined: 'declined', failed: 'failed' };
  return `Work order ${o.id}: ${s[live.state] ?? live.state}.`;
}

/** The headline: how many notes need a move, and how many have sat untouched past a week. */
export function notesHeadline(g: Record<Group, NoteRow[]>, now = Date.now()): string {
  const stale = g.move.filter((n) => ageDays(n.created_at, now) >= STALE_DAYS).length;
  return [`${g.move.length} need a move`, `${g.agent.length} with an agent`, `${g.progress.length} in progress`, stale ? `${stale} untouched over ${STALE_DAYS} days` : ''].filter(Boolean).join(' · ');
}
