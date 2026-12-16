// The Capture morning brief: what changed and what needs the operator, in one short read. The same lines show at the
// top of the Capture room, answer Helix ("what's on my plate for contracting today?") and, when CAPTURE_BRIEF_TO is
// set, arrive by email each morning (/api/cron/capture-brief). Built from the live record and the daily feeds.
import type { Capture, Decision, Opportunity } from './capture.ts';

export type BriefSection = { id: 'due' | 'you' | 'blocked' | 'new' | 'calls'; title: string; items: string[] };
export type Brief = { date: string; headline: string; sections: BriefSection[] };

const DAY = 86_400_000;
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const when = (today: string, d: string) => { const n = days(today, d); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days (${nice(d)})`; };

export function buildBrief(c: Capture & { decisions?: Record<string, Decision>; bids?: Opportunity[] }, feed: Opportunity[], samBids: Opportunity[], today: string): Brief {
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
  return { date: today, headline, sections };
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
