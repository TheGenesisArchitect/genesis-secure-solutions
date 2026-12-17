// Capture room (GovCon) for the Enterprise console: public-sector readiness, the capture Gantt and the bid feed.
// This repository is public, so NO capture data lives here: the curated record (readiness, references, plays) and the
// USAspending feed are private Vercel Blob files. scripts/publish-capture.mjs uploads the curated record; the daily
// cron (/api/cron/capture) writes the feed. Nothing is bid or submitted without the operator.
import 'server-only';
import { get, put } from '@vercel/blob';

export type ReadyState = 'done' | 'submitted' | 'active' | 'blocked' | 'next' | 'later' | 'dropped';
export type Step = { t: string; done?: string; who?: 'operator' | 'claude' };
export type Readiness = {
  id: string; title: string; state: ReadyState; needsSam: boolean;
  start: string; end: string; done?: string;
  now: string; blocker?: string; next?: string; who?: string; steps?: Step[];
  /** 'commercial' = a private-sector lead (film and TV, corporate supplier programs, small business, nonprofits): no SAM
   *  needed, tracked with the same steps, status and dates but kept out of the government readiness counts */
  lane?: 'commercial'; market?: string; buyer?: string; link?: string;
};

export type Lane = { id: string; name: string; note: string };
export type Opportunity = {
  id: string; lane: 'real' | 'sub' | 'feed'; title: string; buyer: string; incumbent: string; award: string; usaspending: string;
  start: string; end: string; amount: number; naics: string; vehicle: string; needs: string[]; fit: number; next: string;
  /** feed rows only: why it scored, and the raw description from the award */
  why?: string[]; description?: string;
  /** 'bid' = an open solicitation with a response deadline (SAM.gov, or added by hand / Helix); absent = an award */
  kind?: 'award' | 'bid'; due?: string; posted?: string; link?: string; source?: 'sam' | 'manual' | 'email'; setAside?: string; notice?: string;
  /** the incumbent's size and socio-economic flags from the award record (USAspending), when known */
  incumbentTags?: string[];
  /** fit before the operator's own Bid / Team / Watch / Pass history adjusted it */
  fitBase?: number;
};
export type DecisionKind = 'bid' | 'team' | 'watch' | 'pass';
export type OutcomeKind = 'submitted' | 'won' | 'lost';
/** What happened after a Bid or Team call. amount = the award (won) or our price (submitted), when known. */
export type Outcome = { o: OutcomeKind; at: string; by: string; amount?: number; note?: string };
/** amount: the opportunity's dollar value when the call was made (kept so the KPI still counts it after the bid leaves the feed) */
export type Decision = { d: DecisionKind; at: string; by: string; note?: string; title?: string; tags?: string[]; amount?: number; buyer?: string; outcome?: Outcome };
export type Milestone = { date: string; title: string; kind: 'deadline' | 'target' | 'event' };
export type LogEntry = { date: string; what: string };
export type FeedSource = { source: string; state: 'live' | 'email' | 'needs-key' | 'planned'; note: string };
export type Capture = {
  updated: string; entity: { name: string; address: string; ga_control: string; ga_formed: string; ga_supplier: string; email: string };
  readiness: Readiness[]; milestones: Milestone[]; lanes: Lane[]; opportunities: Opportunity[]; log: LogEntry[]; feed: FeedSource[];
  /** the operator's call on each opportunity (by its id): Bid, Team, Watch or Pass */
  decisions?: Record<string, Decision>;
  /** open bids added by hand or by Helix (SAM.gov bids come from the daily feed) */
  bids?: Opportunity[];
  /** dollar values the operator or Helix read from the solicitation, for opportunities whose feed has none (by id) */
  values?: Record<string, { amount: number; src?: string; at: string; by: string }>;
};
export type Feed = {
  generated_at: string; source: 'usaspending'; query: { naics: string[]; state: string; window: [string, string]; amounts: [number, number] };
  scanned: number; in_window: number; kept: number; rows: Opportunity[];
};

// CAPTURE_BLOB_KEY lets a local run edit a scratch copy (verify-enterprise uses capture/govcon-dev.json), never the live board
export const CURATED_KEY = process.env.CAPTURE_BLOB_KEY || 'capture/govcon.json';
export const FEED_KEY = 'capture/usaspending.json';
export const SAM_KEY = 'capture/sam.json';

/** Contract vehicle from a USAspending generated award id (CONT_AWD_<piid>_<agency>_<parent idv>_<parent agency>). */
export function vehicleOf(gid: string): string {
  const p = gid.split('_')[4] ?? '';
  if (!p || p.startsWith('-NONE-')) return 'Open market: any SAM-registered firm can bid';
  if (/^(GS35F|GS00F|47QTCB|47QTCA|47QSWA)/.test(p)) return 'GSA schedule order: need GSA MAS, or team with a holder';
  if (/^47QTCK/.test(p)) return 'GSA Alliant 2 order: team with an Alliant holder';
  if (/^NNG15SD/.test(p)) return 'NASA SEWP order: team with a SEWP holder';
  if (/^HC1028/.test(p)) return 'DISA Encore order: team with a holder';
  if (/^(36C10B|VA118)/.test(p)) return 'VA T4NG order: team with a holder';
  return `Order under an agency vehicle (${p}): team with a holder or watch the re-compete`;
}

async function readJson<T>(key: string): Promise<T | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  try {
    const res = await get(key, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return JSON.parse(await new Response(res.stream).text()) as T;
  } catch {
    return null;
  }
}

export const loadCapture = () => readJson<Capture>(CURATED_KEY);

/** The curated record with its ETag, for edits written back with optimistic concurrency (ifMatch). */
export async function readCaptureTagged<T = Capture>(): Promise<{ data: T; etag: string } | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  const res = await get(CURATED_KEY, { access: 'private', useCache: false });
  if (!res || res.statusCode !== 200 || !res.stream) return null;
  // get() reports a weak ETag (W/"…"); conditional writes need the strong form
  return { data: JSON.parse(await new Response(res.stream).text()) as T, etag: res.blob.etag.replace(/^W\//, "") };
}
export async function writeCaptureIf(data: unknown, etag: string) {
  await put(CURATED_KEY, JSON.stringify(data), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0, ifMatch: etag });
}

/** The operator's calendar date (America/New_York), YYYY-MM-DD: "today" for every edit, whatever the server clock says. */
export const opToday = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
export const loadFeed = () => readJson<Feed>(FEED_KEY);
export type BidFeed = { generated_at: string; source: 'sam'; state: 'live' | 'needs-key' | 'error'; note: string; scanned: number; kept: number; rows: Opportunity[];
  /** GSS's own SAM.gov registration, as last checked (lib/capture-sam.ts). */
  entity?: { checked: string; state: 'active' | 'not-listed' | 'error'; uei?: string; cage?: string; status?: string; expires?: string; note: string } };
export const loadSam = () => readJson<BidFeed>(SAM_KEY);
export async function saveSam(feed: BidFeed) {
  await put(SAM_KEY, JSON.stringify(feed), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 });
}
export async function saveFeed(feed: Feed) {
  await put(FEED_KEY, JSON.stringify(feed), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 });
}
