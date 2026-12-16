// SAM.gov open solicitations for the Capture room (Get Opportunities Public API v2, official). Daily, when the
// operator's public API key is set (SAM_API_KEY; requested on their SAM.gov Account Details page): solicitations,
// combined synopses, sources sought and pre-solicitations posted in the last 60 days under our NAICS codes, still open,
// scored 0-100: service match 40 (the same lanes as the re-compete feed), set-aside 25 (SDVOSB best, then small
// business), place 15 (Georgia first; anywhere else is often remote-friendly), time to respond 20. Read-only: nothing
// is bid or submitted from here. Stored privately in Blob (capture/sam.json).
import 'server-only';
import type { BidFeed, Opportunity } from '@/lib/capture';
import { FEED_NAICS, RESALE, SERVICES, SOLE, STAFFING, cap, title } from '@/lib/capture-feed';

const API = 'https://api.sam.gov/opportunities/v2/search';
const PTYPES = ['o', 'k', 'r', 'p'];   // solicitation, combined synopsis/solicitation, sources sought, pre-solicitation
const TYPE: Record<string, string> = { o: 'Solicitation', k: 'Combined synopsis/solicitation', r: 'Sources sought', p: 'Pre-solicitation' };
type Notice = {
  noticeId: string; title: string; solicitationNumber?: string; fullParentPathName?: string; postedDate?: string; type?: string; baseType?: string;
  typeOfSetAside?: string | null; typeOfSetAsideDescription?: string | null; responseDeadLine?: string | null; naicsCode?: string; active?: string;
  placeOfPerformance?: { state?: { code?: string; name?: string } } | null; uiLink?: string;
};
const mdy = (d: Date) => `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
/** A response deadline ("2027-01-10T14:00:00-05:00", "2027-01-10") as the Eastern calendar date. */
export const dueDate = (v?: string | null) => { if (!v) return null; const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) : /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null; };
const agency = (p?: string) => { const parts = (p ?? '').split('.').map((x) => x.trim()).filter(Boolean); return title(parts.length > 1 ? `${parts[0]} · ${parts[parts.length - 1]}` : parts[0] ?? 'Unknown agency'); };

export function scoreNotice(n: Notice, today: string): Opportunity | null {
  const due = dueDate(n.responseDeadLine);
  if (!due || due < today || n.active === 'No') return null;
  const t = (n.title ?? '').toUpperCase();
  if (RESALE.test(t) || STAFFING.test(t) || SOLE.test(t)) return null;
  const svc = SERVICES.find((s) => s.re.test(t));
  if (!svc) return null;
  const why = [svc.tag];
  const sa = n.typeOfSetAside ?? '';
  const setAside = /^SDVOSB/.test(sa) ? 25 : /^(VSA|VSS)/.test(sa) ? 22 : /^(SBA|SBP)/.test(sa) ? 18 : /^(8A|HZ|WOSB|EDWOSB)/.test(sa) ? 4 : 10;
  why.push(/^SDVOSB/.test(sa) ? 'SDVOSB set-aside' : /^(VSA|VSS)/.test(sa) ? 'veteran set-aside' : /^(SBA|SBP)/.test(sa) ? 'small business set-aside' : /^(8A|HZ|WOSB|EDWOSB)/.test(sa) ? `set aside for ${n.typeOfSetAsideDescription ?? sa} (we don't qualify)` : 'full and open');
  const st = n.placeOfPerformance?.state?.code;
  const place = st === 'GA' ? 15 : st ? 6 : 10;
  why.push(st === 'GA' ? 'performed in Georgia' : st ? `performed in ${st}` : 'no place given (often remote)');
  const days = (Date.parse(due) - Date.parse(today)) / 86_400_000;
  const time = days >= 10 ? 20 : days >= 5 ? 10 : 2;
  why.push(days >= 10 ? `${Math.round(days)} days to respond` : `only ${Math.round(days)} days to respond`);
  const code = (n.type ?? '').toLowerCase().startsWith('sources') ? 'r' : '';
  return {
    id: `s-${n.noticeId}`, kind: 'bid', source: 'sam', lane: 'feed', title: cap(title(n.title), 90), description: n.title,
    buyer: agency(n.fullParentPathName), incumbent: 'n/a', award: n.solicitationNumber ?? '', notice: n.solicitationNumber, usaspending: '',
    link: `https://sam.gov/opp/${n.noticeId}/view`, start: (n.postedDate ?? today).slice(0, 10), end: due, due, posted: (n.postedDate ?? today).slice(0, 10),
    amount: 0, naics: n.naicsCode ?? '', vehicle: n.type ?? TYPE[code] ?? 'Notice', setAside: n.typeOfSetAsideDescription ?? undefined,
    needs: ['sam', 'cap', ...(/^SDVOSB/.test(sa) ? ['vet'] : [])], fit: Math.min(100, svc.pts + setAside + place + time), why,
    next: /sources sought/i.test(n.type ?? '') ? 'Sources sought: answer with the capability statement to shape the set-aside.' : 'Read the solicitation and the attachments on SAM.gov, then decide Bid, Team, Watch or Pass.',
  };
}

export async function buildSamFeed(now = new Date(), keep = 40): Promise<BidFeed> {
  const key = process.env.SAM_API_KEY;
  const base = { generated_at: now.toISOString(), source: 'sam' as const, scanned: 0, kept: 0, rows: [] as Opportunity[] };
  if (!key) return { ...base, state: 'needs-key', note: 'Add the SAM.gov public API key (SAM.gov → Account Details → Public API Key) as SAM_API_KEY in Vercel; open federal bids then arrive daily.' };
  const today = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const from = mdy(new Date(now.getTime() - 60 * 86_400_000)), to = mdy(now);
  const seen = new Map<string, Notice>();
  for (const ncode of FEED_NAICS) {
    const q = new URLSearchParams({ api_key: key, postedFrom: from, postedTo: to, ncode, limit: '1000', offset: '0' });
    for (const p of PTYPES) q.append('ptype', p);
    const res = await fetch(`${API}?${q}`, { signal: AbortSignal.timeout(45_000) });
    if (!res.ok) {
      const msg = (await res.text()).slice(0, 160).replace(key, '***');
      return { ...base, state: 'error', note: `SAM.gov answered ${res.status}: ${msg}` };
    }
    const j = (await res.json()) as { opportunitiesData?: Notice[] };
    for (const n of j.opportunitiesData ?? []) if (n.noticeId && !seen.has(n.noticeId)) seen.set(n.noticeId, n);
  }
  const scored = [...seen.values()].map((n) => scoreNotice(n, today)).filter((o): o is Opportunity => !!o).sort((a, b) => b.fit - a.fit || (a.due ?? '').localeCompare(b.due ?? ''));
  return { ...base, state: 'live', note: `Daily: ${seen.size} federal notices posted in the last 60 days under our NAICS codes, ${scored.length} still open and in our lanes.`, scanned: seen.size, kept: Math.min(keep, scored.length), rows: scored.slice(0, keep) };
}
