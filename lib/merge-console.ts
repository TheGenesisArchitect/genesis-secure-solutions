// Sample operating data for the Merge Console (ARC RFP902 demo). Every name, number and message is invented
// to show how Georgia Commute Options and ARC staff would run the pilot from day one.

export type Area = 'A' | 'B';
export type Activity = { at: string; who: string; text: string };

export const HOURS = ['6a', '7a', '8a', '9a', '3p', '4p', '5p', '6p'];
/** Rides searched and matched by hour, last 30 days. */
export const DEMAND: Record<Area, { searched: number[]; matched: number[] }> = {
  A: { searched: [310, 640, 520, 150, 120, 380, 520, 170], matched: [250, 520, 430, 110, 90, 300, 420, 120] },
  B: { searched: [260, 560, 470, 120, 90, 320, 380, 130], matched: [180, 400, 350, 80, 60, 230, 280, 86] },
};
export const HOTSPOTS = [
  { place: 'South edge, near the transit center', area: 'B' as Area, unmatched: 41, window: '7:00-8:00 AM' },
  { place: 'Apartment cluster off the parkway', area: 'B' as Area, unmatched: 27, window: '6:30-7:30 AM' },
  { place: 'Office park, east entrance', area: 'A' as Area, unmatched: 18, window: '5:00-6:00 PM' },
];
export const RULES = { windowHours: 24, maxDetourMin: 10, maxWalkMin: 5, sameEmployerFirst: true, expressFirst: true, returnTripLock: true };

export type Driver = { id: string; name: string; area: Area; status: 'approved' | 'pending' | 'expiring' | 'suspended'; mvr: 'Clear' | 'Pending' | 'Review'; insurance: 'Active' | 'Expires in 9 days' | 'Not verified'; rides: number; rating: number };
export const DRIVERS: Driver[] = [
  { id: 'D-1042', name: 'Marcus R.', area: 'A', status: 'approved', mvr: 'Clear', insurance: 'Active', rides: 31, rating: 4.9 },
  { id: 'D-1088', name: 'Jade L.', area: 'A', status: 'approved', mvr: 'Clear', insurance: 'Active', rides: 12, rating: 5.0 },
  { id: 'D-1107', name: 'Andre W.', area: 'B', status: 'pending', mvr: 'Pending', insurance: 'Active', rides: 0, rating: 0 },
  { id: 'D-1113', name: 'Priya S.', area: 'B', status: 'expiring', mvr: 'Clear', insurance: 'Expires in 9 days', rides: 22, rating: 4.8 },
  { id: 'D-1121', name: 'Tom H.', area: 'A', status: 'pending', mvr: 'Review', insurance: 'Not verified', rides: 0, rating: 0 },
  { id: 'D-1130', name: 'Keisha M.', area: 'B', status: 'approved', mvr: 'Clear', insurance: 'Active', rides: 44, rating: 4.9 },
  { id: 'D-1136', name: 'Luis G.', area: 'B', status: 'suspended', mvr: 'Clear', insurance: 'Active', rides: 9, rating: 3.6 },
];
export const INCIDENTS = [
  { id: 'I-207', area: 'B' as Area, kind: 'No-show', text: 'Rider reported the driver did not arrive; driver says rider was at the wrong curb.', open: true },
  { id: 'I-209', area: 'A' as Area, kind: 'Comfort', text: 'Rider asked not to be matched with the same driver again. No safety concern stated.', open: true },
  { id: 'I-201', area: 'B' as Area, kind: 'Driving', text: 'Two riders reported speeding on the same morning trip.', open: false },
];

export const WEEKS = [
  { week: 'Apr 26', rides: 1012, riderPaid: 4630.4, subsidies: 980, payouts: 5610.4, capped: 3 },
  { week: 'Apr 19', rides: 964, riderPaid: 4402.1, subsidies: 940, payouts: 5342.1, capped: 1 },
  { week: 'Apr 12', rides: 921, riderPaid: 4215.75, subsidies: 905, payouts: 5120.75, capped: 0 },
  { week: 'Apr 5', rides: 887, riderPaid: 4051.2, subsidies: 860, payouts: 4911.2, capped: 2 },
];
export type Bonus = { id: string; name: string; area: Area | 'Both'; window: string; amount: number; drivers: number; budget: number; spent: number; status: 'Running' | 'Scheduled' | 'Ended' };
export const BONUSES: Bonus[] = [
  { id: 'B-12', name: 'First 90 days: guaranteed driver pay', area: 'Both', window: 'Mar 29 - Jun 27', amount: 3, drivers: 384, budget: 6000, spent: 4920, status: 'Running' },
  { id: 'B-14', name: 'Third-seat bonus on I-85', area: 'A', window: 'Weekdays, 6-9 AM', amount: 2, drivers: 96, budget: 1500, spent: 610, status: 'Running' },
];
export const INCENTIVE_BUDGET = 12000;
export const NEAR_1099 = [
  { id: 'D-1130', name: 'Keisha M.', bonuses: 412 },
  { id: 'D-1042', name: 'Marcus R.', bonuses: 288 },
];

export type Ticket = { id: string; from: string; role: 'Rider' | 'Driver' | 'Employer'; subject: string; body: string; age: string; status: 'New' | 'Waiting' | 'Solved'; draft: string };
export const TICKETS: Ticket[] = [
  { id: 'T-5531', from: 'Dana K.', role: 'Rider', subject: 'Charged twice this morning?', age: '12 min', status: 'New',
    body: 'I see two charges of $5.74 for today\'s ride with Marcus.',
    draft: 'Hi Dana, thanks for flagging this. One of those is a pending hold that drops off within 24 hours; you were charged once, $5.74. If it is still there tomorrow, reply here and I\'ll refund it right away.' },
  { id: 'T-5529', from: 'Priya S.', role: 'Driver', subject: 'Insurance card update', age: '1 hr', status: 'New',
    body: 'My policy renews next week. How do I update it?',
    draft: 'Hi Priya, you can reconnect your insurer in Profile > Insurance; it checks the new policy in about a minute. Until it renews, you can keep driving.' },
  { id: 'T-5524', from: 'Northside Medical (HR)', role: 'Employer', subject: 'Carpool parking spaces', age: '3 hr', status: 'Waiting',
    body: 'We can reserve 20 carpool spaces. Can Merge verify who parks there?',
    draft: 'Thank you! Yes: Merge issues a daily carpool pass to verified crews, and your security team can check it at the gate. I\'ll send a one-page setup guide.' },
  { id: 'T-5518', from: 'Jade L.', role: 'Driver', subject: 'Running late button', age: 'Yesterday', status: 'Solved',
    body: 'Love the running-late button.', draft: '' },
];

export type Sync = { at: string; sent: number; accepted: number; rejected: number; note: string };
export const SYNCS: Sync[] = [
  { at: 'Today 6:00 AM', sent: 142, accepted: 141, rejected: 1, note: '1 rider has not linked a MyGCO account' },
  { at: 'Yesterday 6:00 AM', sent: 151, accepted: 151, rejected: 0, note: 'All accepted' },
  { at: 'Apr 26 6:00 AM', sent: 138, accepted: 136, rejected: 2, note: '2 trips under 1 mile (below the GCO minimum)' },
];
export const MAPPING: [string, string][] = [
  ['Verified trip ID', 'external_trip_id'], ['Rider and driver MyGCO IDs', 'member_id'], ['Trip date and times', 'trip_start, trip_end'],
  ['Mode', 'carpool (driver) / carpool (passenger)'], ['Miles', 'distance_miles'], ['Occupancy', 'occupants'],
];

export type Asset = { id: string; kind: string; title: string; status: 'Draft' | 'In GCO review' | 'Approved'; body: string };
export const ASSETS: Asset[] = [
  { id: 'A1', kind: 'Poster', title: 'Two commutes in. One car out.', status: 'In GCO review', body: 'Two commutes in. One car out.\nShare the ride to work with a verified coworker or neighbor. Ride home guaranteed.\nScan to join the Georgia Commute Options carpool pilot.' },
  { id: 'A2', kind: 'Employer one-pager', title: 'Give your team a better commute', status: 'Draft', body: 'Give your team a better commute.\nMerge matches employees who live along the same route, verifies every trip, and handles cost sharing in the app. Reserve carpool parking and Merge issues daily passes to verified crews. No cost to your company during the pilot.' },
  { id: 'A3', kind: 'Employee email', title: 'Your commute, shared', status: 'Approved', body: 'Subject: Your commute, shared\n\nThe drive in is about to get cheaper. Our company is part of the Georgia Commute Options carpool pilot: download Merge, add your work email, and see who is heading your way tomorrow morning. Your ride home is locked in when you book, and Guaranteed Ride Home has you covered if plans change.' },
  { id: 'A4', kind: 'Social post', title: 'Express Lanes, toll-free', status: 'Draft', body: 'Three in the car means the I-85 Express Lanes are toll-free with Peach Pass Verify. Merge finds your third seat. #GaCommuteOptions' },
  { id: 'A5', kind: 'Demo video', title: '60-second app walkthrough', status: 'In GCO review', body: 'Script: Morning match (0-10 s) -> Pickup Beacon (10-22 s) -> I-85 Express, toll-free (22-35 s) -> fair split (35-45 s) -> ride home locked (45-60 s).' },
];

export const TRAINING = [
  { date: 'Mar 1', who: 'GCO commute consultants', topic: 'Console tour, matching rules, support inbox', status: 'Scheduled' },
  { date: 'Mar 3', who: 'Area A TMA staff', topic: 'Recruiting employers, carpool parking passes', status: 'Scheduled' },
  { date: 'Mar 4', who: 'Area B TMA staff', topic: 'Recruiting employers, unmatched-demand map', status: 'Scheduled' },
  { date: 'Mar 17', who: 'Employer HR contacts', topic: 'Launching Merge at your site', status: 'Planned' },
];
export const MONTHS = [
  { month: 'April 2027', report: 'Ready to send', invoice: 'Draft ready' },
  { month: 'March 2027', report: 'Sent Apr 3', invoice: 'Paid' },
  { month: 'February 2027', report: 'Sent Mar 2', invoice: 'Paid' },
];

export const START_ACTIVITY: Activity[] = [
  { at: '7:58 AM', who: 'System', text: 'Morning matching run: 1,204 matches for 7-9 AM.' },
  { at: '6:00 AM', who: 'System', text: 'MyGCO sync: 142 verified trips sent, 141 accepted.' },
  { at: 'Yesterday', who: 'GCO staff', text: 'Approved driver D-1130 after a clear record check.' },
];
