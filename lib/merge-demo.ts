// Sample data and the cost math for the Merge carpool pilot demo (ARC RFP902). Everything here is
// invented sample data for a proposal demo: no real people, trips or receipts.

export type LngLat = [number, number];

/** A sample commute: Duluth to Midtown Atlanta on I-85, with a rider picked up at Indian Trail park and ride. */
export const ROUTE: LngLat[] = [
  [-84.1446, 33.9887], [-84.1560, 33.9700], [-84.1700, 33.9530], [-84.1810, 33.9370],
  [-84.2050, 33.9200], [-84.2320, 33.9010], [-84.2650, 33.8800], [-84.2950, 33.8580],
  [-84.3240, 33.8330], [-84.3500, 33.8100], [-84.3720, 33.7950], [-84.3830, 33.7810],
];
/** A point a fraction t (0..1) of the way along a polyline, by distance. */
export function along(line: LngLat[], t: number): LngLat {
  const seg = line.slice(1).map((p, i) => Math.hypot(p[0] - line[i][0], p[1] - line[i][1]));
  const total = seg.reduce((a, b) => a + b, 0);
  let want = Math.min(Math.max(t, 0), 1) * total;
  for (let i = 0; i < seg.length; i++) {
    if (want <= seg[i] || i === seg.length - 1) {
      const f = seg[i] ? Math.min(want / seg[i], 1) : 0;
      return [line[i][0] + (line[i + 1][0] - line[i][0]) * f, line[i][1] + (line[i + 1][1] - line[i][1]) * f];
    }
    want -= seg[i];
  }
  return line[line.length - 1];
}

/** The fraction of the route's length at a vertex index. */
export function fractionAt(line: LngLat[], index: number) {
  const seg = line.slice(1).map((p, i) => Math.hypot(p[0] - line[i][0], p[1] - line[i][1]));
  const total = seg.reduce((a, b) => a + b, 0);
  return seg.slice(0, index).reduce((a, b) => a + b, 0) / total;
}

export const PICKUP_INDEX = 3;
/** The stretch of the sample route on the I-85 Express Lanes (toll-free for 3 or more with Peach Pass Verify). */
export const EXPRESS = { from: 3, to: 6 };
/** Rider's miles, pickup to work, and the day's employer carpool parking and subsidy (sample). */
export const TRIP = { miles: 19.6, parking: 6, subsidy: 1, minutes: 34, tollAvoided: 4.2 };
export const PLACES = { start: 'Duluth', pickup: 'Indian Trail park and ride', work: 'Midtown Atlanta' };

/** Sample people and cars are AI-generated images of people who do not exist (Genovus Data Center), never photos of real people. */
export type Look = { skin: string; hair: string; style: 'short' | 'long' | 'curly' | 'bun'; shirt: string };
export type Match = { id: string; name: string; initials: string; rating: number; rides: number; tag: string; car: string; year: number; make: string; model: string; color: string; colorHex: string; plate: string; look: Look; photo: string; carPhoto: string; pickup: string; detour: string; people: number; express: boolean };
export const MATCHES: Match[] = [
  { id: 'm1', name: 'Marcus R.', initials: 'MR', rating: 4.9, rides: 31, tag: 'Same employer', car: 'gray Toyota Camry', year: 2021, make: 'Toyota', model: 'Camry', color: 'Gray', colorHex: '#8A93A3', plate: 'MRG 1042', photo: '/pilot/merge/marcus.webp', carPhoto: '/pilot/merge/camry.webp', look: { skin: '#8D5A3B', hair: '#1E1612', style: 'short', shirt: '#2E8F92' }, pickup: '7:42', detour: '2 min walk', people: 3, express: true },
  { id: 'm2', name: 'Jade L.', initials: 'JL', rating: 5.0, rides: 12, tag: 'Neighbor', car: 'white Toyota RAV4', year: 2023, make: 'Toyota', model: 'RAV4', color: 'White', colorHex: '#EEF1F6', plate: 'MRG 1088', photo: '/pilot/merge/jade.webp', carPhoto: '/pilot/merge/rav4.webp', look: { skin: '#E8B993', hair: '#3A2418', style: 'long', shirt: '#B4521A' }, pickup: '7:55', detour: '6 min detour', people: 2, express: false },
];
/** The demo's rider. */
export const RIDER = { name: 'Dana K.', photo: '/pilot/merge/dana.webp', look: { skin: '#C68A5E', hair: '#2A1A14', style: 'curly', shirt: '#5B6CC9' } as Look };

/** IRS business standard mileage rate, Jan-Jun 2026 (72.5 cents). Confirm the rate in force before launch. */
export const IRS_RATE = 0.725;

/** A rider's fair share of one trip: mileage at the IRS rate split across everyone in the car, plus prorated parking, less subsidies. Never more than cost. */
export function fairSplit(miles: number, people: number, parking: number, subsidy: number) {
  const mileage = (miles * IRS_RATE) / people;
  const park = parking / people;
  const pay = Math.max(0, mileage + park - subsidy);
  return { mileage, park, subsidy, pay };
}

export type Category = 'fuel' | 'maintenance' | 'tires' | 'repair' | 'parking' | 'car wash' | 'other';
export type LedgerEntry = { id: string; date: string; merchant: string; category: Category; total: number; gallons?: number | null; odometer?: number | null; source: 'receipt' | 'sample' };

/** The sample driver's year so far (Marcus). */
export const SAMPLE_LEDGER: LedgerEntry[] = [
  { id: 's1', date: '2027-02-12', merchant: 'Peach State Fuel #214', category: 'fuel', total: 41.18, gallons: 12.4, source: 'sample' },
  { id: 's2', date: '2027-03-03', merchant: 'Gwinnett Auto Care', category: 'maintenance', total: 79.95, odometer: 48210, source: 'sample' },
  { id: 's3', date: '2027-03-19', merchant: 'Peach State Fuel #214', category: 'fuel', total: 44.02, gallons: 13.1, source: 'sample' },
  { id: 's4', date: '2027-04-22', merchant: 'Duluth Tire Center', category: 'tires', total: 612.4, source: 'sample' },
  { id: 's5', date: '2027-05-07', merchant: 'Peach State Fuel #214', category: 'fuel', total: 39.6, gallons: 11.9, source: 'sample' },
];

/** The sample driver's carpool year: commute miles driven with riders, what riders paid, and bonuses (taxable). */
export const SAMPLE_YEAR = { carpoolMiles: 4870, rides: 182, costSharesReceived: 1094.5, bonuses: 150, tollsAvoided: 386 };

export const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
