// The Capture morning brief: what changed and what needs the operator, in one short read. The same lines show at the
// top of the Capture room, answer Helix ("what's on my plate for contracting today?") and, when CAPTURE_BRIEF_TO is
// set, arrive by email each morning (/api/cron/capture-brief). Built from the live record and the daily feeds.
import type { Capture, Decision, Opportunity } from './capture.ts';
import { rfpFor, rfpHighlight, type RfpFacts } from './rfps.ts';
import type { LaneState } from './lanes.ts';

export type BriefSection = { id: 'due' | 'you' | 'blocked' | 'new' | 'calls'; title: string; items: string[] };
/**
 * A brief you can act on. Every card carries its own moves, all wired to paths that already exist:
 * open (the item in the room, or its page), ask (a question for Helix, who answers with his tools and page cites),
 * send (a question that ends in a draft work order: Helix's confirm card, then the operator's approval), and the call
 * itself (Bid/Team/Watch/Pass or a step done: the room's own edit, with Undo). Nothing here sends or submits anything.
 */
export type BriefCard = {
  id: string; kind: 'due' | 'you' | 'blocked' | 'call' | 'lanes' | 'eng';
  title: string; why: string; where: string; when?: string;
  highlight?: { text: string; cite: string };
  opp?: string; item?: string; steps?: string[]; decide?: boolean;
  link?: { href: string; label: string; external?: boolean };
  ask: string; send?: string;
};
/** Other rooms the brief reads, so one brief covers the whole enterprise (all optional; missing = left out). */
export type BriefExtra = { rfps?: RfpFacts[]; lanes?: LaneState[]; chamber?: { name: string; id: string; state: string; why?: string }[] };
export type Brief = { date: string; headline: string; sections: BriefSection[]; cards?: BriefCard[] };

const DAY = 86_400_000;
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const when = (today: string, d: string) => { const n = days(today, d); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days (${nice(d)})`; };

export function buildBrief(c: Capture & { decisions?: Record<string, Decision>; bids?: Opportunity[] }, feed: Opportunity[], samBids: Opportunity[], today: string, extra: BriefExtra = {}): Brief {
  const dec = c.decisions ?? {};
  const week = plus(today, 7);
  const bids = [...(c.bids ?? []), ...samBids].filter((b) => (b.due ?? '') >= today && dec[b.id]?.d !== 'pass');
  const due: { d: string; t: string }[] = [
    ...c.milestones.filter((m) => m.kind !== 'event' && m.date >= today && m.date <= week).map((m) => ({ d: m.date, t: `${m.title}: ${when(today, m.date)}` })),
    ...bids.filter((b) => b.due! <= week && dec[b.id] && dec[b.id].d !== 'watch').map((b) => ({ d: b.due!, t: `Bid due (${dec[b.id].d}): ${b.title}, ${when(today, b.due!)}` })),
    ...c.readiness.filter((r) => !['done', 'submitted', 'dropped', 'later'].includes(r.state) && r.end >= today && r.end <= week).map((r) => ({ d: r.end, t: `${r.lane === 'commercial' ? 'Follow up' : 'Finish'} ${r.title}: ${when(today, r.end)}` })),
    ...c.readiness.filter((r) => !['done', 'submitted', 'dropped', 'later'].includes(r.state) && r.end < today).map((r) => ({ d: r.end, t: `Overdue${r.lane === 'commercial' ? ' follow-up' : ''}: ${r.title} (was due ${nice(r.end)})` })),
  ].sort((a, b) => a.d.localeCompare(b.d));
  const you = c.readiness.filter((r) => r.state !== 'dropped' && r.state !== 'later').flatMap((r) => (r.steps ?? []).filter((s) => !s.done && s.who === 'operator').map((s) => `${s.t} (${r.title})`));
  const blocked = c.readiness.filter((r) => r.state === 'blocked').map((r) => `${r.title}: ${r.blocker ?? 'blocked'}`);
  const fresh = samBids.filter((b) => (b.posted ?? '') >= plus(today, -1) && !dec[b.id] && b.fit >= 60).sort((a, b) => b.fit - a.fit).slice(0, 5)
    .map((b) => `${b.title} · ${b.buyer.split(' · ')[0]} · due ${nice(b.due!)} · fit ${b.fit}${b.setAside ? ` · ${b.setAside}` : ''}`);
  const calls = [...bids.filter((b) => !dec[b.id]), ...feed.filter((o) => !dec[o.id])].sort((a, b) => b.fit - a.fit).slice(0, 3)
    .map((o) => `${o.title} · ${o.buyer.split(' · ')[0]} · fit ${o.fit}${o.kind === 'bid' ? ` · due ${nice(o.due!)}` : ` · ends ${nice(o.end)}`}: Bid, Team, Watch or Pass?`);
  const sections: BriefSection[] = [
    { id: 'due', title: 'Due in the next 7 days', items: due.map((x) => x.t) },
    { id: 'you', title: 'Waiting on you', items: you },
    { id: 'blocked', title: 'Blocked', items: blocked },
    { id: 'new', title: 'New open bids since yesterday', items: fresh },
    { id: 'calls', title: 'Calls to make', items: calls },
  ];
  const n = (id: BriefSection['id']) => sections.find((s) => s.id === id)!.items.length;
  const headline = [n('due') ? `${n('due')} due this week` : 'nothing due this week', n('you') ? `${n('you')} waiting on you` : '', n('blocked') ? `${n('blocked')} blocked` : '', n('new') ? `${n('new')} new bids` : ''].filter(Boolean).join(' · ');
  return { date: today, headline, sections, cards: briefCards(c, bids, feed, samBids, today, extra) };
}

const short = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function oppCard(o: Opportunity, kind: 'due' | 'call', today: string, dec: Record<string, Decision>, rfps: RfpFacts[] | undefined): BriefCard {
  const r = rfpFor(rfps, o.id);
  const name = r?.name ?? short(o.title);
  const buyer = o.buyer.split(' · ')[0];
  const due = o.due ? `due ${when(today, o.due)}` : o.end ? `ends ${nice(o.end)}` : '';
  return {
    id: `${kind}-${o.id}`, kind, title: kind === 'due' ? `${short(o.title)}: ${due}` : short(o.title),
    why: kind === 'due' ? `${buyer} · your call: ${dec[o.id]?.d ?? 'none'}${r ? ` · the Reader has ${r.facts.length} checked facts, ${r.flags.length} flags` : ''}`
      : `${buyer} · fit ${o.fit}${o.setAside ? ` · ${o.setAside}` : ''}${due ? ` · ${due}` : ''}${r ? ' · the Reader has read it' : ''}`,
    where: o.source === 'sam' ? 'Capture · SAM.gov' : o.kind === 'bid' ? 'Capture · open bid' : 'Capture · re-compete',
    when: o.due ?? undefined, highlight: r ? rfpHighlight(r) ?? undefined : undefined, opp: o.id, decide: kind === 'call',
    link: o.link ? { href: o.link, label: 'Solicitation', external: true } : undefined,
    ask: r ? (kind === 'due' ? `Brief me on ${name}: what's left before we submit, the Reader's flags, and the risks, with page cites.` : `Brief me on ${name}: what it is, is it a fit, how we apply, what we'd build, and the risks, with page cites.`)
      : `What do we know about ${short(o.title, 90)} (${buyer})? Is it a fit for GSS, and what would we need to bid?`,
    send: r ? `Draft a planning work order (project: Genovus Enterprise) for the Capture team on ${name}: list what's left before submission, who does each item, and recheck the compliance matrix against any addendum.`
      : `Draft a planning work order (project: Genovus Enterprise) for the Reader: download ${short(o.title, 90)} and its attachments, write the facts with page cites, and brief me.`,
  };
}

/** The cards: your calls and deadlines first, then what's blocked, then the other rooms. */
export function briefCards(c: Capture & { decisions?: Record<string, Decision> }, bids: Opportunity[], feed: Opportunity[], samBids: Opportunity[], today: string, extra: BriefExtra = {}): BriefCard[] {
  const dec = c.decisions ?? {};
  const week = plus(today, 7);
  const cards: BriefCard[] = [];
  // bids you're pursuing that are due within the week
  for (const b of bids.filter((b) => b.due! <= week && dec[b.id] && (dec[b.id].d === 'bid' || dec[b.id].d === 'team')).sort((a, b) => a.due!.localeCompare(b.due!)))
    cards.push(oppCard(b, 'due', today, dec, extra.rfps));
  // steps only the operator can take, one card per readiness item
  for (const r of c.readiness.filter((r) => !['dropped', 'later', 'done'].includes(r.state))) {
    const mine = (r.steps ?? []).filter((s) => !s.done && s.who === 'operator').map((s) => s.t);
    if (!mine.length) continue;
    cards.push({ id: `you-${r.id}`, kind: 'you', title: `${short(r.title)}: ${mine.length} step${mine.length > 1 ? 's' : ''} yours`, why: mine.slice(0, 3).join(' · ') + (mine.length > 3 ? ` · +${mine.length - 3} more` : ''),
      where: r.lane === 'commercial' ? 'Capture · commercial lead' : 'Capture · readiness', when: r.end, item: r.id, steps: mine.slice(0, 4),
      ask: `Of my open steps on ${short(r.title, 90)}, which one unblocks the most, and what do I need for it?`,
      send: `Draft a planning work order (project: Genovus Enterprise) to prepare everything for my steps on ${short(r.title, 90)} so I only have to sign or decide.` });
  }
  for (const r of c.readiness.filter((r) => r.state === 'blocked'))
    cards.push({ id: `blocked-${r.id}`, kind: 'blocked', title: short(r.title), why: r.blocker ?? 'Blocked', where: 'Capture · readiness', item: r.id,
      ask: `${short(r.title, 90)} is blocked (${short(r.blocker ?? 'no reason recorded', 120)}). What does it hold up, and what can I do about it today?` });
  // calls to make: new SAM bids and the best undecided opportunities
  const fresh = samBids.filter((b) => (b.posted ?? '') >= plus(today, -1) && (b.due ?? '') >= today && !dec[b.id] && b.fit >= 60);
  const undecided = [...bids.filter((b) => !dec[b.id]), ...feed.filter((o) => !dec[o.id])];
  const seen = new Set<string>();
  for (const o of [...fresh, ...undecided].sort((a, b) => b.fit - a.fit)) {
    if (seen.has(o.id) || seen.size >= 3) continue;
    seen.add(o.id); cards.push(oppCard(o, 'call', today, dec, extra.rfps));
  }
  // the other rooms
  const waiting = (extra.lanes ?? []).filter((l) => l.waiting_on_you && !l.missing);
  if (waiting.length) cards.push({ id: 'lanes', kind: 'lanes', title: `${waiting.length} of ${extra.lanes!.length} project lanes are waiting on you`, why: waiting.slice(0, 4).map((l) => l.name).join(' · ') + (waiting.length > 4 ? ' …' : ''),
    where: 'Mission Control · Agent Universe', link: { href: '/console/enterprise/mission', label: 'Mission Control' },
    ask: 'Which of the lanes waiting on me costs the most if it waits a week, and what exactly does each need from me?',
    send: 'Draft a work order for the lane that most needs it (its own project), so its next step is ready for my approval.' });
  const down = (extra.chamber ?? []).filter((x) => x.state !== 'operational');
  if (down.length) cards.push({ id: 'eng', kind: 'eng', title: `Engineering Chamber: ${down.length} part${down.length > 1 ? 's' : ''} not operational`, why: down.slice(0, 3).map((x) => `${x.name} (${x.state})`).join(' · '),
    where: 'Engineering Chamber · Quality', link: { href: '/console/enterprise/swis', label: 'Engineering Chamber' },
    ask: `What's not operational in the Engineering Chamber (${down.slice(0, 3).map((x) => x.name).join(', ')}), what does it affect, and what would fix it?`,
    send: `Draft an engineering work order (project: Genovus Enterprise) to bring ${down[0].name} back to operational, with the evidence to show it's fixed.` });
  return cards;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function briefEmail(b: Brief, roomUrl: string): { subject: string; text: string; html: string } {
  const shown = b.sections.filter((s) => s.items.length);
  const subject = `GSS capture brief, ${nice(b.date)}: ${b.headline}`;
  const text = [`GSS capture brief, ${nice(b.date)}`, b.headline, '', ...shown.flatMap((s) => [s.title.toUpperCase(), ...s.items.map((i) => `- ${i}`), '']), `Open the Capture room: ${roomUrl}`, 'Nothing is bid or submitted without you.'].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f4f1ec;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1d232a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:10px;border:1px solid #e4ddd2">
<tr><td style="padding:22px 26px 6px;border-bottom:3px solid #d9822b"><div style="font:600 11px/1.4 monospace;letter-spacing:.14em;color:#8a7a66">GSS CAPTURE · ${esc(nice(b.date).toUpperCase())}</div>
<div style="font:700 20px/1.3 Inter,Arial,sans-serif;margin:6px 0 12px">${esc(b.headline.charAt(0).toUpperCase() + b.headline.slice(1))}</div></td></tr>
${shown.map((s) => `<tr><td style="padding:16px 26px 4px"><div style="font:600 12px/1.4 Inter,Arial,sans-serif;text-transform:uppercase;letter-spacing:.06em;color:${s.id === 'blocked' ? '#b23b2e' : '#5b6670'}">${esc(s.title)}</div>
<ul style="margin:6px 0 0;padding-left:18px;font-size:14px;line-height:1.55">${s.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></td></tr>`).join('')}
<tr><td style="padding:20px 26px 24px"><a href="${esc(roomUrl)}" style="display:inline-block;background:#1d232a;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;font-weight:600;font-size:14px">Open the Capture room</a>
<div style="margin-top:12px;font-size:12px;color:#7a838b">Nothing is bid or submitted without you. Reply to Helix in the console to change anything.</div></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
