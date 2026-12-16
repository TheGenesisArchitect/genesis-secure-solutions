// USAspending re-compete feed for the Capture room. Daily: every Georgia-performed IT contract (our NAICS codes) with an
// action in the last 18 months whose current period ends within the next 18 months, scored 0-100 for fit:
// service match 40 (what we build: web, software, data/AI, video; resale of hardware and licences scores 0 and is
// dropped), size 20 (prime-sized vs team-with-prime), timing 20 (ends in 3-15 months is best: time to position) and
// vehicle 20 (open market beats a schedule we do not hold). Public data only; the result is written to private Blob.
import 'server-only';
import { vehicleOf, type Feed, type Opportunity } from '@/lib/capture';

const API = 'https://api.usaspending.gov/api/v2/search/spending_by_award/';
export const FEED_NAICS = ['541511', '541512', '541513', '541519', '518210', '512110'];
const AMOUNTS: [number, number] = [50_000, 30_000_000];
const FIELDS = ['Award ID', 'Recipient Name', 'Awarding Agency', 'Awarding Sub Agency', 'Award Amount', 'Start Date', 'End Date', 'NAICS', 'Description', 'generated_internal_id'];

type Row = {
  'Award ID': string; 'Recipient Name': string; 'Awarding Agency': string; 'Awarding Sub Agency': string | null; 'Award Amount': number;
  'Start Date': string | null; 'End Date': string | null; NAICS: { code: string; description: string } | null; Description: string | null; generated_internal_id: string;
};

// Products, not services we deliver: scored 0 and dropped.
export const RESALE = /\b(LICEN[CS]E|SUBSCRIPTION|RENEWAL|UPS\b|BATTER|HARDWARE|EQUIPMENT|DELL\b|CISCO|HP\b|SERVERS?\b|BRAND NAME|STORAGE ARRAY|LAPTOP|COMPUTERS?\b|MONITORS?\b|PRINTER|CAMERAS?\b|TRANSPORTATION OF|INSTALLATION OF|CABLING|RADIOS?\b|PHONES?\b|TONER|WARRANTY|APPLIANCE|ORACLE|MICROSOFT UNIFIED|SALESFORCE LICENSE|MONETARY COMMITMENT|COMMITMENT\b|LOAD BALANCER|BIG-?IP|FIREWALL|STORAGE\b|CHAT ?GPT|SEAT\b|SEATS\b)/;
// SBIR Phase III is sole-source to the firm that developed the technology: not competed, so not a capture target.
export const SOLE = /\b(SBIR|STTR|SOLE SOURCE|SOLE-SOURCE|BRAND-NAME)/;
// Staff augmentation for single scientific/medical roles: not our lane.
export const STAFFING = /\b(TECHNICIAN|SCIENTIST|EPIDEMIOLOG|MEDICAL CODING|NURSE|LABORATORY|BIOINFORMATIC|STATISTICIAN|FELLOW\b)/;
export const SERVICES: { re: RegExp; pts: number; tag: string }[] = [
  { re: /\b(WEB ?SITE|WEB ?PAGE|PORTAL|WEB APPLICATION|WEB-BASED|ONLINE TOOL|DIGITAL SERVICE)/, pts: 40, tag: 'web or portal' },
  { re: /\b(VIDEO|MULTIMEDIA|AUDIO ?VISUAL|PRODUCTION SERVICES|ANIMATION|GRAPHIC|PHOTOGRAPH|BROADCAST|E-?LEARNING|TRAINING CONTENT)/, pts: 40, tag: 'video and media' },
  { re: /\b(ARTIFICIAL INTELLIGENCE|\bAI\b|MACHINE LEARNING|CHATBOT|AUTOMATION|NATURAL LANGUAGE)/, pts: 38, tag: 'AI and automation' },
  { re: /\b(SOFTWARE DEVELOPMENT|APPLICATION DEVELOPMENT|DEVELOPMENT AND (MAINTENANCE|SUSTAINMENT)|MODERNIZATION|CUSTOM SOFTWARE|AGILE|DEVSECOPS|DEVOPS|CASE MANAGEMENT)/, pts: 36, tag: 'software development' },
  { re: /\b(DASHBOARD|DATA (ANALYTICS|MANAGEMENT|PLATFORM|VISUALI[SZ]ATION|GATEWAY|INTEGRATION)|ANALYTICS|BUSINESS INTELLIGENCE|DATABASE)/, pts: 34, tag: 'data and analytics' },
  { re: /\b(ACCESSIB|SECTION 508|508 COMPLIANCE)/, pts: 34, tag: 'accessibility (508)' },
  { re: /\b(CLOUD|HOSTING|MIGRATION|AWS|AZURE)/, pts: 28, tag: 'cloud and hosting' },
  { re: /\b(CYBER|SECURITY ASSESSMENT|VULNERABILITY|PENETRATION|RMF|ATO\b|CMMC|ZERO TRUST)/, pts: 22, tag: 'security (2027 build-up)' },
  { re: /\b(HELP ?DESK|SERVICE DESK|TIER [12]|END ?USER SUPPORT|IT SUPPORT)/, pts: 18, tag: 'help desk (partner lane)' },
  { re: /\b(SOFTWARE|APPLICATION|PROGRAMMING|INFORMATION TECHNOLOGY|\bIT\b|SYSTEMS? (DESIGN|SUPPORT|INTEGRATION))/, pts: 20, tag: 'general IT services' },
];

const monthsBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / (30.44 * 86_400_000);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const title = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(It|Ai|Va|Dhs|Cdc|Epa|Gsa|Ga|Us|Usa|Dod|Hhs|Irs|Fbi|Faa|Nasa|Edr|Ecm|Eit|Cms|Visn)\b/g, (m) => m.toUpperCase());
export const cap = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function scoreAward(r: Row, today: string): Opportunity | null {
  const d = (r.Description ?? '').toUpperCase();
  const end = r['End Date']; const amt = r['Award Amount'] ?? 0;
  if (!end || !d || RESALE.test(d) || STAFFING.test(d) || SOLE.test(d)) return null;
  const why: string[] = [];
  const svc = SERVICES.find((s) => s.re.test(d));
  if (!svc) return null;
  why.push(svc.tag);
  const service = svc.pts;
  const size = amt >= 100_000 && amt <= 3_000_000 ? 20 : amt > 3_000_000 && amt <= 10_000_000 ? 12 : amt > 10_000_000 ? 8 : 10;
  why.push(amt > 3_000_000 ? 'large: team with the prime' : amt >= 100_000 ? 'prime-sized for GSS' : 'small: informal quote range');
  const m = monthsBetween(today, end);
  const timing = m >= 3 && m <= 15 ? 20 : m > 15 ? 12 : m >= 1 ? 8 : 4;
  why.push(m < 3 ? 'ends soon: watch for the follow-on' : m <= 15 ? 'time to position before the re-compete' : 'long runway');
  const vehicle = vehicleOf(r.generated_internal_id);
  const open = vehicle.startsWith('Open market');
  const veh = open ? 20 : /GSA schedule/.test(vehicle) ? 10 : 8;
  why.push(open ? 'open market' : 'ordered under a vehicle');
  const fit = Math.round(service + size + timing + veh);
  const agency = r['Awarding Sub Agency'] && r['Awarding Sub Agency'] !== r['Awarding Agency'] ? `${r['Awarding Agency']} · ${r['Awarding Sub Agency']}` : r['Awarding Agency'];
  return {
    id: `u-${r['Award ID']}`, lane: amt > 3_000_000 ? 'sub' : 'feed', title: cap(title(r.Description ?? r['Award ID']), 90), description: r.Description ?? '',
    buyer: title(agency), incumbent: title(r['Recipient Name']), award: r['Award ID'], usaspending: `https://www.usaspending.gov/award/${r.generated_internal_id}`,
    start: r['Start Date'] ?? end, end, amount: Math.round(amt), naics: r.NAICS?.code ?? '', vehicle,
    needs: ['sam', 'cap', ...(svc.tag.startsWith('security') ? ['cmmc', 'team'] : []), ...(/GSA/.test(vehicle) ? ['gsa'] : []), ...(amt > 3_000_000 ? ['team'] : [])].filter((v, i, a) => a.indexOf(v) === i),
    fit, why, next: open ? 'Open market: pull the solicitation history and contact the contracting office before the period ends.' : 'Find the vehicle holders and offer GSS as a teaming sub, or watch for the vehicle re-compete.',
  };
}

export async function buildUsaspendingFeed(now = new Date(), keep = 40): Promise<Feed> {
  const today = iso(now);
  const since = iso(new Date(now.getTime() - 548 * 86_400_000));
  const until = iso(new Date(now.getTime() + 548 * 86_400_000));
  const rows: Row[] = [];
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(API, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        filters: { award_type_codes: ['A', 'B', 'C', 'D'], naics_codes: { require: FEED_NAICS }, place_of_performance_locations: [{ country: 'USA', state: 'GA' }],
          time_period: [{ start_date: since, end_date: today, date_type: 'action_date' }], award_amounts: [{ lower_bound: AMOUNTS[0], upper_bound: AMOUNTS[1] }] },
        fields: FIELDS, sort: 'End Date', order: 'desc', limit: 100, page,
      }),
    });
    if (!res.ok) throw new Error(`USAspending ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as { results: Row[]; page_metadata: { hasNext: boolean } };
    rows.push(...j.results);
    const last = j.results.at(-1)?.['End Date'] ?? '';
    if (!j.page_metadata.hasNext || last < today) break;
  }
  const inWindow = rows.filter((r) => r['End Date'] && r['End Date'] >= today && r['End Date'] <= until);
  const seen = new Set<string>();
  const scored = inWindow.map((r) => scoreAward(r, today)).filter((o): o is Opportunity => !!o && !seen.has(o.award) && !!seen.add(o.award));
  scored.sort((a, b) => b.fit - a.fit || a.end.localeCompare(b.end));
  // who holds it now: a small or veteran-owned incumbent usually means the re-compete is set aside for firms like GSS
  await enrichIncumbents(scored.slice(0, keep), rows);
  scored.sort((a, b) => b.fit - a.fit || a.end.localeCompare(b.end));
  return {
    generated_at: now.toISOString(), source: 'usaspending',
    query: { naics: FEED_NAICS, state: 'GA', window: [today, until], amounts: AMOUNTS },
    scanned: rows.length, in_window: inWindow.length, kept: Math.min(keep, scored.length), rows: scored.slice(0, keep),
  };
}

const CAT: [string, string][] = [['service_disabled_veteran_owned_business', 'SDVOSB'], ['veteran_owned_business', 'veteran-owned'], ['8a_program_participant', '8(a)'],
  ['woman_owned_business', 'woman-owned'], ['historically_underutilized_business_firm', 'HUBZone'], ['small_business', 'small'], ['other_than_small_business', 'large']];
/** Incumbent flags from each award record; small / SDVOSB / 8(a) incumbents add fit (set-aside likely), large ones note full and open. */
async function enrichIncumbents(opps: Opportunity[], rows: Row[]) {
  const gid = new Map(rows.map((r) => [r['Award ID'], r.generated_internal_id]));
  let i = 0;
  const work = async () => {
    while (i < opps.length) {
      const o = opps[i++];
      const id = gid.get(o.award); if (!id) continue;
      try {
        const res = await fetch(`https://api.usaspending.gov/api/v2/awards/${encodeURIComponent(id)}/`, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) continue;
        const j = (await res.json()) as { recipient?: { business_categories?: string[] } };
        const cats = j.recipient?.business_categories ?? [];
        const tags = CAT.filter(([k]) => cats.includes(k)).map(([, v]) => v);
        if (!tags.length) continue;
        o.incumbentTags = tags;
        const small = tags.some((t) => ['small', 'SDVOSB', '8(a)', 'HUBZone', 'woman-owned'].includes(t));
        if (tags.includes('SDVOSB')) { o.fit = Math.min(100, o.fit + 10); o.why = [...(o.why ?? []), 'SDVOSB incumbent: SDVOSB set-aside likely'] ; }
        else if (small) { o.fit = Math.min(100, o.fit + 6); o.why = [...(o.why ?? []), `small incumbent (${tags.join(', ')}): set-aside likely`]; }
        else if (tags.includes('large')) o.why = [...(o.why ?? []), 'large incumbent: likely full and open'];
      } catch { /* enrichment is best effort */ }
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
}
