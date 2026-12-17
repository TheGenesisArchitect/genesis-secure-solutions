// Capture KPI: the dollars on the table against the dollars we win (operator 2026-12-17: "Financial Opportunity vs what
// Bids we win ... a goal to strive for based on what's available"). Only stated amounts count; opportunities with no
// posted value are counted, never guessed. Pure (no server imports) so the room, Helix and checks can share it.
import type { CaptureRecord } from './capture-edit.ts';
import type { Opportunity } from './capture.ts';

export type Pot = { usd: number; n: number };
export type PoolKey = 'open' | 'recompete';
/** one goal: what is available in this pool against our calls on it */
export type Pool = { available: number; n: number; noValue: number; pursuing: Pot & { noValue: number }; submitted: Pot; won: Pot; lost: Pot; winRate: number | null; share: number | null };
export type CaptureKpi = {
  /** the goal split in two (operator 2026-12-17): open bids we can chase now, and re-competes coming */
  pools: Record<PoolKey, Pool>;
  /** which pool each Bid or Team call belongs to */
  callPool: Record<string, PoolKey>;
  /** open solicitations still taking responses: with a posted value, and how many have none */
  openBids: Pot & { noValue: number };
  /** awards ending within the feed's window, at their last award value (a re-compete's likely size) */
  recompetes: Pot;
  /** openBids.usd + recompetes.usd */
  available: number;
  /** Bid or Team calls with no result yet; noValue = how many of those have no stated value */
  pursuing: Pot & { noValue: number };
  submitted: Pot;
  won: Pot;
  lost: Pot;
  /** each Bid or Team call's dollar value as the KPI counts it (result amount, stated value, value at the call, or the
   *  opportunity's own amount on the board); 0 = no value known */
  callUsd: Record<string, number>;
  /** won / (won + lost), by count; null until something is decided */
  winRate: number | null;
  /** won dollars as a share of what is available now; null when nothing has a stated value */
  share: number | null;
};

const sum = (xs: number[]) => xs.reduce((a, b) => a + (b > 0 ? b : 0), 0);

export function captureKpi(rec: CaptureRecord, live: Opportunity[], samRows: Opportunity[], today: string): CaptureKpi {
  const dec = rec.decisions ?? {};
  const val = (o: Opportunity) => rec.values?.[o.id]?.amount ?? o.amount ?? 0;
  const passed = (id: string) => dec[id]?.d === 'pass';
  const uniq = <T extends { id: string }>(xs: T[]) => xs.filter((x, i) => xs.findIndex((y) => y.id === x.id) === i);

  const open = uniq([...(rec.bids ?? []), ...samRows]).filter((b) => (b.due ?? b.end ?? '') >= today && !passed(b.id));
  const valued = open.filter((b) => val(b) > 0);
  const re = uniq([...rec.opportunities, ...live]).filter((o) => o.kind !== 'bid' && (o.end ?? '') >= today && !passed(o.id) && val(o) > 0);

  const calls = Object.entries(dec).filter(([, d]) => d.d === 'bid' || d.d === 'team');
  // calls made before a value was kept still find it on the board (the bid, the SAM.gov row or the award)
  const board = new Map(uniq([...(rec.bids ?? []), ...samRows, ...rec.opportunities, ...live]).map((o) => [o.id, o.amount ?? 0]));
  const amt = (id: string) => rec.values?.[id]?.amount ?? (dec[id]?.amount || board.get(id) || 0);
  const pursuing = calls.filter(([, d]) => !d.outcome);
  const by = (o: 'submitted' | 'won' | 'lost') => calls.filter(([, d]) => d.outcome?.o === o).map(([id, d]) => d.outcome!.amount ?? amt(id));
  const won = by('won'), lost = by('lost'), submitted = by('submitted');

  // a call is an open bid when its opportunity is a solicitation (kind bid, hand-added m-, SAM.gov s-); else a re-compete
  const kinds = new Map(uniq([...(rec.bids ?? []), ...samRows, ...rec.opportunities, ...live]).map((o) => [o.id, o.kind]));
  const poolOf = (id: string): PoolKey => (kinds.get(id) ? (kinds.get(id) === 'bid' ? 'open' : 'recompete') : /^(m|s)-/.test(id) ? 'open' : 'recompete');
  const pool = (k: PoolKey, available: number, n: number, noValue: number): Pool => {
    const mine = calls.filter(([id]) => poolOf(id) === k), res = (o: string) => mine.filter(([, d]) => d.outcome?.o === o).map(([id, d]) => d.outcome!.amount ?? amt(id));
    const pur = mine.filter(([, d]) => !d.outcome), w = res('won'), l = res('lost'), sb = res('submitted');
    return { available, n, noValue, pursuing: { usd: sum(pur.map(([id]) => amt(id))), n: pur.length, noValue: pur.filter(([id]) => !(amt(id) > 0)).length },
      submitted: { usd: sum(sb), n: sb.length }, won: { usd: sum(w), n: w.length }, lost: { usd: sum(l), n: l.length },
      winRate: w.length + l.length ? w.length / (w.length + l.length) : null, share: available > 0 ? sum(w) / available : null };
  };
  const openUsd = sum(valued.map(val)), reUsd = sum(re.map(val)), available = openUsd + reUsd;
  const decidedN = won.length + lost.length;
  return {
    pools: { open: pool('open', openUsd, valued.length, open.length - valued.length), recompete: pool('recompete', reUsd, re.length, 0) },
    callPool: Object.fromEntries(calls.map(([id]) => [id, poolOf(id)])),
    openBids: { usd: openUsd, n: valued.length, noValue: open.length - valued.length },
    recompetes: { usd: reUsd, n: re.length },
    available,
    pursuing: { usd: sum(pursuing.map(([id]) => amt(id))), n: pursuing.length, noValue: pursuing.filter(([id]) => !(amt(id) > 0)).length },
    submitted: { usd: sum(submitted), n: submitted.length },
    won: { usd: sum(won), n: won.length },
    lost: { usd: sum(lost), n: lost.length },
    callUsd: Object.fromEntries(calls.map(([id, d]) => [id, d.outcome?.amount ?? amt(id)])),
    winRate: decidedN ? won.length / decidedN : null,
    share: available > 0 ? sum(won) / available : null,
  };
}
