// The Capture calendar as a subscription (iCalendar) for the operator's phone: filing deadlines and targets, readiness
// finish dates, open-bid response deadlines (unless passed) and the re-compete dates of awards marked Bid or Team. The
// URL carries a secret token (HMAC of the server secret), so only someone given the link can read it; titles only,
// no registration details. Served by /api/capture/calendar.ics.
import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Capture, Decision, Opportunity } from '@/lib/capture';

const SECRET = () => process.env.HELIX_ACT_SECRET || process.env.CRON_SECRET || '';
export const icsToken = () => (SECRET() ? createHmac('sha256', SECRET()).update('genovus capture calendar v1').digest('base64url').slice(0, 32) : '');
export function icsTokenOk(k: string | null) {
  const want = icsToken();
  if (!want || !k || k.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(k), Buffer.from(want));
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const fold = (line: string) => { const out: string[] = []; let l = line; while (l.length > 74) { out.push(l.slice(0, 74)); l = ` ${l.slice(74)}`; } out.push(l); return out.join('\r\n'); };
const day = (d: string) => d.replace(/-/g, '');
const next = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');

export function buildIcs(c: Capture & { decisions?: Record<string, Decision>; bids?: Opportunity[] }, extraBids: Opportunity[], now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const ev: { uid: string; date: string; title: string; note?: string; url?: string }[] = [];
  for (const m of c.milestones) ev.push({ uid: `ms-${m.date}-${m.title}`, date: m.date, title: `${m.kind === 'deadline' ? 'Due' : m.kind === 'target' ? 'Target' : 'Done'}: ${m.title}` });
  for (const r of c.readiness) if (!['done', 'submitted', 'dropped'].includes(r.state)) ev.push({ uid: `r-${r.id}`, date: r.end, title: `${r.lane === 'commercial' ? 'Follow up' : 'Finish'}: ${r.title}`, note: r.next ?? r.now });
  const dec = c.decisions ?? {};
  for (const b of [...(c.bids ?? []), ...extraBids]) if (b.due && dec[b.id]?.d !== 'pass') ev.push({ uid: `b-${b.id}`, date: b.due, title: `Bid due${dec[b.id] ? ` (${dec[b.id].d})` : ''}: ${b.title}`, note: `${b.buyer}${b.setAside ? ` · ${b.setAside}` : ''}`, url: b.link });
  for (const o of c.opportunities) if (dec[o.id] && dec[o.id].d !== 'pass') ev.push({ uid: `o-${o.id}`, date: o.end, title: `Re-compete (${dec[o.id].d}): ${o.title}`, note: `${o.buyer} · incumbent ${o.incumbent}` });
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Genovus//Capture//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:GSS Capture', 'X-PUBLISHED-TTL:PT6H', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H'];
  for (const e of ev) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) continue;
    lines.push('BEGIN:VEVENT', `UID:${esc(e.uid).replace(/\s+/g, '-')}@capture.genovus.io`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day(e.date)}`, `DTEND;VALUE=DATE:${next(e.date)}`, `SUMMARY:${esc(e.title)}`, 'TRANSP:TRANSPARENT');
    if (e.note) lines.push(`DESCRIPTION:${esc(e.note)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
