// SAM.gov for the Capture room (official public APIs, read-only: nothing is bid or submitted from here). Daily:
// 1. Registration watch: GSS's own entity record (Entity Management API v3). The day it turns up active, the UEI and
//    CAGE are kept and the operator gets one email (lib cron capture route).
// 2. Open solicitations (Get Opportunities Public API v2): solicitations, combined synopses, sources sought and
//    pre-solicitations under our NAICS codes, still open, scored 0-100: service match 40 (the same lanes as the re-compete
//    feed), set-aside 25 (SDVOSB best, then small business), place 15 (Georgia first; anywhere else is often
//    remote-friendly), time to respond 20.
// A personal SAM.gov key allows about 10 requests a day until the account holds a role in the entity, so the job keeps a
// pool of notices (capture/sam-state.json) and each day asks only for what was posted since the last full pull, within a
// daily budget (SAM_DAILY_BUDGET, default 8, leaving room for a check by hand). Key: SAM_API_KEY (or SAM_GOV_API).
import 'server-only';
import type { BidFeed, Opportunity } from '@/lib/capture';
import { FEED_NAICS, RESALE, SERVICES, SOLE, STAFFING, cap, title } from '@/lib/capture-feed';
import { get, put } from '@vercel/blob';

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
export const dueDate = (v?: string | null) => { if (!v) return null; if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v; const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) : /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null; };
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
    link: `https://sam.gov/workspace/contract/opp/${n.noticeId}/view`, start: (n.postedDate ?? today).slice(0, 10), end: due, due, posted: (n.postedDate ?? today).slice(0, 10),
    amount: 0, naics: n.naicsCode ?? '', vehicle: n.type ?? TYPE[code] ?? 'Notice', setAside: n.typeOfSetAsideDescription ?? undefined,
    needs: ['sam', 'cap', ...(/^SDVOSB/.test(sa) ? ['vet'] : [])], fit: Math.min(100, svc.pts + setAside + place + time), why,
    next: /sources sought/i.test(n.type ?? '') ? 'Sources sought: answer with the capability statement to shape the set-aside.' : 'Read the solicitation and the attachments on SAM.gov, then decide Bid, Team, Watch or Pass.',
  };
}

const ENTITY_API = 'https://api.sam.gov/entity-information/v3/entities';
const STATE_KEY = 'capture/sam-state.json';
const OUR_NAME = 'GENESIS SECURE SOLUTIONS';
export const samKey = () => process.env.SAM_API_KEY || process.env.SAM_GOV_API || '';
export type EntityStatus = {
  checked: string; state: 'active' | 'not-listed' | 'error'; uei?: string; cage?: string; status?: string; expires?: string;
  activated?: string; note: string; notifiedAt?: string;
};
type SamState = { day: string; used: number; through?: string; pool: Notice[]; entity?: EntityStatus };
const KEEP: (keyof Notice)[] = ['noticeId', 'title', 'solicitationNumber', 'fullParentPathName', 'postedDate', 'type', 'baseType', 'typeOfSetAside',
  'typeOfSetAsideDescription', 'responseDeadLine', 'naicsCode', 'active', 'placeOfPerformance', 'uiLink'];
const slim = (n: Notice) => Object.fromEntries(KEEP.filter((k) => n[k] !== undefined).map((k) => [k, k === 'placeOfPerformance' ? { state: n.placeOfPerformance?.state } : n[k]])) as Notice;
const norm = (s?: string) => (s ?? '').toUpperCase().replace(/[.,]/g, ' ').replace(/\b(LLC|L L C|INC|CORP)\b/g, '').replace(/\s+/g, ' ').trim();

async function loadState(today: string): Promise<SamState> {
  let st: SamState | null = null;
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    try {
      const r = await get(STATE_KEY, { access: 'private', useCache: false });
      if (r && r.statusCode === 200 && r.stream) st = JSON.parse(await new Response(r.stream).text()) as SamState;
    } catch { /* first run */ }
  }
  st = st ?? { day: today, used: 0, pool: [] };
  if (st.day !== today) { st.day = today; st.used = 0; }
  return st;
}
export async function saveSamState(st: SamState) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return;
  await put(STATE_KEY, JSON.stringify(st), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 });
}

/** One SAM.gov call; the key never appears in what is returned or logged. */
async function samGet(url: string, key: string): Promise<{ ok: true; json: unknown } | { ok: false; status: number; msg: string }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  if (res.ok) return { ok: true, json: await res.json() };
  const msg = (await res.text()).slice(0, 160).split(key).join('***');
  return { ok: false, status: res.status, msg };
}
const quotaHit = (r: { status: number; msg: string }) => r.status === 429 || /exceeded|rate limit|throttl/i.test(r.msg);

/** GSS's own registration. Public data lists an entity only once its registration is active. */
async function checkEntity(key: string, now: Date, prev?: EntityStatus): Promise<EntityStatus> {
  const q = new URLSearchParams({ api_key: key, legalBusinessName: 'Genesis Secure Solutions', includeSections: 'entityRegistration' });
  const r = await samGet(`${ENTITY_API}?${q}`, key);
  const checked = now.toISOString();
  if (!r.ok) return { ...(prev ?? {}), checked, state: prev?.state === 'active' ? 'active' : 'error', note: `SAM.gov entity check answered ${r.status}: ${r.msg}` };
  type Reg = { ueiSAM?: string; cageCode?: string; legalBusinessName?: string; registrationStatus?: string; registrationExpirationDate?: string; activationDate?: string };
  const rows = ((r.json as { entityData?: { entityRegistration?: Reg }[] }).entityData ?? []).map((e) => e.entityRegistration ?? {});
  const ours = rows.find((x) => norm(x.legalBusinessName) === OUR_NAME);
  if (!ours?.ueiSAM) return { checked, state: 'not-listed', note: 'Not listed in SAM.gov public data yet (an entity appears once its registration is active). Checked daily.', notifiedAt: prev?.notifiedAt };
  const active = /^active$/i.test(ours.registrationStatus ?? '');
  return {
    checked, state: active ? 'active' : 'not-listed', uei: ours.ueiSAM, cage: ours.cageCode || undefined, status: ours.registrationStatus,
    expires: ours.registrationExpirationDate, activated: ours.activationDate, notifiedAt: prev?.notifiedAt,
    note: active ? `Registered in SAM.gov: UEI ${ours.ueiSAM}${ours.cageCode ? `, CAGE ${ours.cageCode}` : ''}${ours.registrationExpirationDate ? `, renew by ${ours.registrationExpirationDate}` : ''}.`
      : `Listed in SAM.gov with status "${ours.registrationStatus ?? 'unknown'}" (UEI ${ours.ueiSAM}).`,
  };
}

export type SamRun = { feed: BidFeed; entity?: EntityStatus; state: SamState };

export async function runSam(now = new Date(), keep = 40): Promise<SamRun> {
  const key = samKey();
  const today = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const st = await loadState(today);
  const base = { generated_at: now.toISOString(), source: 'sam' as const, scanned: 0, kept: 0, rows: [] as Opportunity[] };
  if (!key) return { state: st, feed: { ...base, state: 'needs-key', note: 'Add the SAM.gov public API key (SAM.gov → Account Details → Public API Key) as SAM_API_KEY in Vercel; open federal bids then arrive daily.' } };
  const budget = Math.max(1, Number(process.env.SAM_DAILY_BUDGET) || 8);
  const notes: string[] = [];
  let stopped = false;

  // 1. our registration first: it is one call and matters most until the UEI is issued; then weekly is enough
  const weekAgo = now.getTime() - 7 * 86_400_000;
  if (st.used < budget && (st.entity?.state !== 'active' || Date.parse(st.entity.checked) < weekAgo)) {
    st.used++;
    st.entity = await checkEntity(key, now, st.entity);
    if (st.entity.state === 'error' && /answered 429|exceeded|rate limit/i.test(st.entity.note)) stopped = true;
  }

  // 2. notices posted since the last complete pull (60 days on the first run), one call per NAICS code
  const from = st.through ? new Date(Date.parse(st.through) - 86_400_000) : new Date(now.getTime() - 60 * 86_400_000);
  const pool = new Map(st.pool.map((n) => [n.noticeId, n]));
  let complete = true;
  for (const ncode of FEED_NAICS) {
    if (stopped || st.used >= budget) { complete = false; break; }
    const q = new URLSearchParams({ api_key: key, postedFrom: mdy(from), postedTo: mdy(now), ncode, limit: '1000', offset: '0' });
    for (const p of PTYPES) q.append('ptype', p);
    st.used++;
    const r = await samGet(`${API}?${q}`, key);
    if (!r.ok) { complete = false; notes.push(`SAM.gov answered ${r.status} for NAICS ${ncode}: ${r.msg}`); if (quotaHit(r)) stopped = true; continue; }
    for (const n of (r.json as { opportunitiesData?: Notice[] }).opportunitiesData ?? []) if (n.noticeId) pool.set(n.noticeId, slim(n));
  }
  if (complete) st.through = today;
  else if (stopped) notes.push('Daily SAM.gov request limit reached; the rest comes tomorrow.');
  else if (st.used >= budget) notes.push(`Daily request budget (${budget}) used; the rest comes tomorrow.`);

  // keep only notices still open and posted in the last 60 days
  const cutoff = new Date(now.getTime() - 60 * 86_400_000).toISOString().slice(0, 10);
  st.pool = [...pool.values()].filter((n) => { const d = dueDate(n.responseDeadLine); return !!d && d >= today && (n.postedDate ?? today).slice(0, 10) >= cutoff; });
  const scored = st.pool.map((n) => scoreNotice(n, today)).filter((o): o is Opportunity => !!o).sort((a, b) => b.fit - a.fit || (a.due ?? '').localeCompare(b.due ?? ''));
  const reg = st.entity ? ` Registration: ${st.entity.note}` : '';
  const ok = st.pool.length > 0 || complete;
  return {
    state: st, entity: st.entity,
    feed: {
      ...base, state: ok ? 'live' : 'error', entity: st.entity,
      note: `Daily: ${st.pool.length} open federal notices under our NAICS codes (last 60 days), ${scored.length} in our lanes.${notes.length ? ' ' + notes.join(' ') : ''}${reg}`,
      scanned: st.pool.length, kept: Math.min(keep, scored.length), rows: scored.slice(0, keep),
    },
  };
}

type GssRow = { id: string; title: string; buyer: string; type: string; number: string; setAside: string; naics: string; state: string; posted: string; due: string; fit: number; why: string[]; link: string };
type GssFeed = { generated_at: string; state: 'live' | 'needs-key' | 'error'; note: string; scanned: number; kept: number; rows: GssRow[]; entity?: EntityStatus | null };
export const GSS_FEED_URL = () => process.env.GSS_SAM_FEED_URL || 'https://genesissecuresolutions.com/api/sam-feed';

/** The GSS site (gss-gov) owns the SAM.gov key and the daily pull; the console reads its stored results with the shared
 *  GSS_FEED_TOKEN. No SAM.gov requests are made from here. */
export async function fetchGssSam(now = new Date()): Promise<BidFeed | null> {
  const token = process.env.GSS_FEED_TOKEN;
  if (!token) return null;
  const base = { generated_at: now.toISOString(), source: 'sam' as const, scanned: 0, kept: 0, rows: [] as Opportunity[] };
  const res = await fetch(GSS_FEED_URL(), { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  if (!res.ok) return { ...base, state: 'error', note: `The GSS site's SAM.gov feed answered ${res.status}.` };
  const g = (await res.json()) as GssFeed;
  const rows: Opportunity[] = (g.rows ?? []).map((r) => ({
    id: `s-${r.id}`, kind: 'bid', source: 'sam', lane: 'feed', title: cap(r.title, 90), description: r.title, buyer: r.buyer, incumbent: 'n/a',
    award: r.number, notice: r.number, usaspending: '', link: `https://sam.gov/workspace/contract/opp/${r.id}/view`, start: r.posted, end: r.due, due: r.due, posted: r.posted, amount: 0,
    naics: r.naics, vehicle: r.type, setAside: r.setAside === 'None' ? undefined : r.setAside,
    needs: ['sam', 'cap', ...(/service-disabled|SDVOSB/i.test(r.setAside) ? ['vet'] : [])], fit: r.fit, why: r.why,
    next: /sources sought/i.test(r.type) ? 'Sources sought: answer with the capability statement to shape the set-aside.' : 'Read the solicitation and the attachments on SAM.gov, then decide Bid, Team, Watch or Pass.',
  } as Opportunity));
  const e = g.entity ?? undefined;
  return {
    generated_at: g.generated_at, source: 'sam', state: g.state, scanned: g.scanned, kept: g.kept, rows, entity: e,
    note: `From the GSS site's daily SAM.gov pull: ${g.note}${e ? ` Registration: ${e.note}` : ''}`,
  };
}

/** Back-compat: the feed alone (state is not saved). */
export async function buildSamFeed(now = new Date(), keep = 40): Promise<BidFeed> { return (await runSam(now, keep)).feed; }
