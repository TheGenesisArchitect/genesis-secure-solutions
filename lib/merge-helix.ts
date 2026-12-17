// Ask Helix for the Merge carpool demo (ARC RFP902). Shared by the phone, the ARC console and the API route.
// Everything here is public sample data: it is shipped to the browser and sits in a public repo.
import { MATCHES, TRIP, PLACES, SAMPLE_YEAR, IRS_RATE, fairSplit } from './merge-demo';
import { DRIVERS, HOTSPOTS, BONUSES, INCENTIVE_BUDGET, WEEKS, TICKETS, SYNCS, RULES } from './merge-console';

export type HelixMode = 'rider' | 'console';
export type Suggestion = { q: string; a: string };

const split = (people: number) => fairSplit(TRIP.miles, people, TRIP.parking, TRIP.subsidy).pay.toFixed(2);

/** Instant, free answers for the suggestion chips. The live model handles anything typed. */
export const SUGGESTIONS: Record<HelixMode, Suggestion[]> = {
  rider: [
    { q: 'When should I leave tomorrow?', a: `Leave by 7:35. Marcus picks up at 7:42 at the ${PLACES.pickup} bus bay, and with three of you the I-85 Express Lane is free, so you're in ${PLACES.work} around 8:16. If you run late, tap "Running 2 min late" and he'll see your live ETA.` },
    { q: 'Why Marcus over Jade?', a: `Marcus works at your company, pickup is a 2-minute walk, and with three in the car you ride the I-85 Express Lane toll-free. Your share is $${split(3)} versus $${split(2)} with Jade, who adds a 6-minute detour.` },
    { q: 'What if my ride cancels?', a: 'Merge rematches you right away with the next driver on your route. If no one is near, it opens Guaranteed Ride Home through Georgia Commute Options: up to 4 free rides a year.' },
    { q: 'How much have I saved?', a: `Sample year: ${SAMPLE_YEAR.rides} shared rides, ${SAMPLE_YEAR.carpoolMiles.toLocaleString()} carpool miles and $${SAMPLE_YEAR.tollsAvoided} in tolls avoided. Each ride costs you your share of the real cost at the IRS rate, never a markup.` },
  ],
  console: [
    { q: 'Where should we recruit drivers this week?', a: `${HOTSPOTS[0].place} in Area B: ${HOTSPOTS[0].unmatched} unmatched searches, mostly ${HOTSPOTS[0].window}. A $5 morning bonus there fits the budget and targets the gap directly. Second priority: ${HOTSPOTS[1].place.toLowerCase()} (${HOTSPOTS[1].unmatched}, ${HOTSPOTS[1].window}).` },
    { q: 'How is the incentive budget holding up?', a: `$${BONUSES.reduce((s, b) => s + b.spent, 0).toLocaleString()} of $${INCENTIVE_BUDGET.toLocaleString()} spent (${Math.round((BONUSES.reduce((s, b) => s + b.spent, 0) / INCENTIVE_BUDGET) * 100)}%). The 90-day guarantee ends May 8, which frees about $1,080 of its cap for a targeted Area B campaign.` },
    { q: 'What needs my attention today?', a: `Two drivers waiting on approval (one needs a record-check review), ${TICKETS.filter((t) => t.status === 'New').length} new support tickets, and one MyGCO trip rejected because the rider hasn't linked an account. Everything else is green.` },
    { q: 'Summarize this month for ARC.', a: `Rides are growing about 4-5% a week (${WEEKS[3].rides} to ${WEEKS[0].rides}). 97% of trips verified. Area B lags on match rate, driven by early-morning demand at the south edge; we're recruiting there. No safety incidents open beyond two routine reports.` },
  ],
};

/** The facts Helix may use. Built from the same sample data the screens show. */
export function knowledge(mode: HelixMode): string {
  if (mode === 'rider') {
    return [
      `Rider: Dana K., commutes from ${PLACES.start} via the ${PLACES.pickup} to ${PLACES.work} on I-85; ${TRIP.miles} miles, about ${TRIP.minutes} minutes; parking $${TRIP.parking}/day split; $${TRIP.subsidy} subsidy.`,
      ...MATCHES.map((m) => `Match: ${m.name}, ${m.tag.toLowerCase()}, rating ${m.rating}, ${m.rides} shared rides, ${m.year} ${m.make} ${m.model} (${m.color}), pickup ${m.pickup}, ${m.detour}, ${m.people} in car, ${m.express ? 'I-85 Express toll-free (3+)' : 'no Express Lane'}, Dana's share $${split(m.people)}.`),
      `Cost sharing: rider shares are capped at real cost at the IRS rate (${IRS_RATE * 100} cents/mile). Drivers recover cost, never profit, so rides stay not-for-hire.`,
      `Express Lanes: I-85 and I-85 Extension toll-free with 3+ people via the official Peach Pass Verify app (Peach Pass Toll Personal/Corporate account, $5 minimum). Carpools pay on I-75/I-575.`,
      'Safety: drivers are ID- and photo-verified; plate shown after booking; both sides confirm face, car and plate at pickup; rider photos are shown to drivers only after booking. Guaranteed Ride Home: up to 4 rides a year via Georgia Commute Options.',
      `Sample year: ${SAMPLE_YEAR.rides} rides, ${SAMPLE_YEAR.carpoolMiles} carpool miles, $${SAMPLE_YEAR.tollsAvoided} tolls avoided.`,
    ].join('\n');
  }
  return [
    `Pilot: two areas (A and B) chosen with ARC. Matching rules: ${RULES.windowHours}h window, ${RULES.maxDetourMin} min max detour, ${RULES.maxWalkMin} min max walk.`,
    ...HOTSPOTS.map((h) => `Unmatched hotspot: ${h.place}, Area ${h.area}, ${h.unmatched} unmatched, ${h.window}.`),
    ...DRIVERS.map((d) => `Driver ${d.id} ${d.name}, Area ${d.area}, ${d.status}, record check ${d.mvr}, insurance ${d.insurance}, ${d.rides} rides.`),
    ...BONUSES.map((b) => `Bonus ${b.name}: ${b.area}, ${b.window}, $${b.amount}/ride, $${b.spent} of $${b.budget}, ${b.status}.`),
    `Incentive budget: $${INCENTIVE_BUDGET}.`,
    ...WEEKS.map((w) => `Week of ${w.week}: ${w.rides} rides, driver payouts $${w.payouts}, ${w.capped} payouts held at cost.`),
    ...TICKETS.map((t) => `Ticket ${t.id} from ${t.from} (${t.role}): ${t.subject}, ${t.status}.`),
    ...SYNCS.map((s) => `MyGCO sync ${s.at}: ${s.sent} sent, ${s.accepted} accepted, ${s.rejected} rejected (${s.note}).`),
  ].join('\n');
}

export const HELIX_LIMIT = 8; // questions per visit, checked in the browser; the server also limits per visitor
