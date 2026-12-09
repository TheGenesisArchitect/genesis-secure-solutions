// Presentation sets: the server-side filter (lib/present-sets.ts). Run: node scripts/test-present-sets.mts
// Synthetic names only (public repo). An optional last block runs the filter over the real private snapshots on this PC
// (mission-control out/), choosing the production from the data at runtime, so no client name is written here.
import { existsSync, readFileSync } from 'node:fs';
import * as S from '../lib/present-sets.ts';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`  FAIL ${name}${detail !== undefined ? ` ${JSON.stringify(detail).slice(0, 400)}` : ''}`); }
};

const ms = (label: string, assets: string[] | undefined, gate: string | null = null) => ({ label, status: 'evidence', evidence_count: 2, levels: {}, last_at: '2026-12-01T10:00:00Z', gate, ...(assets ? { assets } : {}) });
const proj = (slug: string, title: string, client: string, milestones: unknown[], extra: object = {}) => ({ slug, title, client, kind: 'trailer', stage: 'In production', events: 40, levels: { verified: 5 }, last_verified_at: '2026-12-01T10:00:00Z', versions: 58, latest_version: 'v9', gpu_minutes: null, milestones, ...extra });
const feed = (seq: number, project: string, text: string, assets?: string[], dept = 'sound') => ({ seq, project, kind: 'log', level: 'logged', text, at: `2026-12-0${1 + (seq % 8)}T10:00:00Z`, dept, ...(assets ? { assets } : {}) });
const order = (o: string, project: string, title: string, assets?: string[]) => ({ order: o, project, title, state: 'completed', dept: 'engineering', attempts: [], ...(assets ? { assets } : {}) });

// The projection as the private publisher writes it: the unapproved production is already aliased upstream.
const SHOW = {
  generated_at: '2026-12-09T12:00:00Z', mode: 'presentation', cursor: 9,
  projects: [
    proj('studio-alpha', 'Northwind Saga', 'Harbor Pictures', [ms('Final trailer', ['trailer'], 'after picture lock'), ms('Living magazine', ['magazine']), ms('Teasers and socials', ['teaser', 'socials']), ms('Character cuts', ['character-trailers']), ms('Untagged milestone', undefined)], { visual: true }),
    proj('production-b', 'Production B', 'Client A', [ms('Review bay', ['review-room'])]),
    proj('lab', 'Genovus Lab', 'Genovus', [ms('Platform', ['other'])]),
  ],
  orders: [order('ORD-NS-01', 'studio-alpha', 'Final trailer delivery', ['trailer']), order('ORD-NS-02', 'studio-alpha', 'Character cut 1', ['character-trailers']), order('ORD-B-01', 'production-b', 'Review bay', ['review-room']), order('ORD-NS-03', 'studio-alpha', 'Untagged order')],
  feed: [feed(1, 'studio-alpha', 'New trailer version', ['trailer']), feed(2, 'studio-alpha', 'Teaser cut v0.2', ['teaser', 'review-room']), feed(3, 'studio-alpha', 'Magazine chapter', ['magazine']), feed(4, 'production-b', 'Production B review bay update', ['review-room']), feed(5, 'studio-alpha', 'untagged event'), feed(6, 'lab', 'Lab work', ['other']), feed(7, 'studio-alpha', 'Social cut v0.5', ['socials'])],
  capacity: { workers: [{ name: 'Studio PC', kind: 'compute', state: 'available' }], parallel_note: '' },
  totals: { events: 120, verified: 15, versions: 174 },
};
// staff-only map (state.json `present`): real slug -> how it appears; the unapproved one's real slug never reaches the screen
const MAP: S.PresentMap = {
  'northwind-saga': { slug: 'studio-alpha', alias: null, approved: true, assets: ['trailer', 'magazine', 'teaser', 'socials', 'character-trailers', 'review-room', 'other'], surprise: ['teaser', 'socials', 'character-trailers'] },
  'quiet-harbor': { slug: 'production-b', alias: 'Production B', approved: false, assets: ['review-room'], surprise: [] },
  'genovus-lab': { slug: 'lab', alias: null, approved: false, assets: ['other'], surprise: [] },
};
const frozen = JSON.stringify(SHOW);
const run = (set: S.PresentSet | null) => S.applyPresentSet(SHOW as never, set, MAP, 3);
const J = (x: unknown) => JSON.stringify(x);
const set = (productions: Record<string, string[]>, fields: S.FieldGroup[] = []): S.PresentSet => ({ id: 't', name: 'Test', productions: Object.fromEntries(Object.entries(productions).map(([k, a]) => [k, { assets: a }])), fields });

// 1. no active set: fail closed
const none = run(null);
check('no active set: no production, order or feed item reaches the payload', none.projects.length === 0 && none.orders.length === 0 && none.feed.length === 0);
check('no active set: no production name or slug anywhere in the payload', !/Northwind|studio-alpha|Production B|production-b|Genovus Lab/.test(J(none)));
check('no active set: totals carry no version count', none.totals?.versions === undefined && !('versions' in (none.totals ?? {})));

// 2. a new set (nothing toggled) shows nothing
check('a new set starts with everything hidden', run(S.newSet('n', 'New')).projects.length === 0);

// 3. the investor set: one production, trailer + magazine, no field groups
const inv = run(set({ 'northwind-saga': ['trailer', 'magazine'] }));
const invJ = J(inv);
check('a hidden production is absent from the payload (slug, title, orders, feed, totals)',
  !/production-b|Production B|Client A|review bay|Genovus Lab|"lab"/.test(invJ) && inv.totals?.events === 40, inv.totals);
check('shown production carries exactly the assets toggled on', J((inv.projects[0] as { assets?: string[] }).assets) === J(['magazine', 'trailer']));
check('surprise deliverables (teaser, socials, character cuts) never appear unless toggled', !/Teaser|teaser|Social|socials|Character|character/.test(invJ), invJ.match(/.{30}(Teaser|Social|Character).{30}/));
check('untagged items are hidden (default deny)', !/Untagged|untagged/.test(invJ));
check('version counts hidden by default: no versions / latest_version keys', !('versions' in inv.projects[0]) && !('latest_version' in inv.projects[0]) && !/"versions"/.test(invJ));
check('milestones hidden by default: the list is empty', inv.projects[0].milestones.length === 0);
check('trailer orders and feed survive; others do not', inv.orders.map((o) => o.order).join() === 'ORD-NS-01' && inv.feed.map((f) => f.seq).join() === '1,3');
check('department/handoff stats hidden by default: no dept on feed or orders', !/"dept"/.test(invJ));
check('the payload names the set fields, not the productions', J(inv.present_set) === J({ name: 'Test', fields: [], rev: 3 }));
check('refs_index never leaves the server in presentation', !('refs_index' in inv));

// 4. field groups
const ms1 = run(set({ 'northwind-saga': ['trailer', 'magazine'] }, ['milestones']));
check('milestones on: only milestones whose assets are all shown', ms1.projects[0].milestones.map((m) => m.label).join() === 'Final trailer,Living magazine');
check('next gate text stays hidden unless its own group is on', ms1.projects[0].milestones.every((m) => !('gate' in m)));
const gates = run(set({ 'northwind-saga': ['trailer'] }, ['milestones', 'next_gate', 'versions', 'handoffs']));
check('next gate + versions + handoffs on: gate, counts and dept return', gates.projects[0].milestones[0].gate === 'after picture lock' && gates.projects[0].versions === 58 && gates.totals?.versions === 58 && gates.feed.every((f) => (f as { dept?: string }).dept === 'sound'));
const teaser = run(set({ 'northwind-saga': ['teaser', 'socials', 'review-room'] }));
check('a surprise shows only once toggled (and every tag on the item must be on)', teaser.feed.map((f) => f.seq).join() === '2,7', teaser.feed.map((f) => f.seq));

// 5. aliasing still applies underneath
const alias = run(set({ 'quiet-harbor': ['review-room'] }));
check('an unapproved production shown in a set stays aliased', alias.projects.length === 1 && alias.projects[0].title === 'Production B' && alias.projects[0].slug === 'production-b' && !/quiet-harbor|Quiet Harbor/i.test(J(alias)));
check('a set cannot address a production by its on-screen alias (sets key real slugs only)', run(set({ 'production-b': ['review-room'] })).projects.length === 0);
check('a tag the production does not have is ignored', J((run(set({ 'quiet-harbor': ['review-room', 'trailer'] })).projects[0] as { assets?: string[] }).assets) === J(['review-room']));
check('a production missing from the staff map is never shown', S.applyPresentSet(SHOW as never, set({ 'northwind-saga': ['trailer'] }), {}, 0).projects.length === 0);

// 6. purity
check('the cached projection is never mutated', J(SHOW) === frozen);

// 7. document validation
check('cleanDoc: junk is refused', S.cleanDoc(null) === null && S.cleanDoc({ sets: 'x' }) === null && S.cleanDoc({ sets: [{ id: 'Bad Id', name: 'x' }] }) === null);
const cd = S.cleanDoc({ rev: 2, active: 'ghost', sets: [{ id: 'kb', name: 'Investors <script>', productions: { 'northwind-saga': { assets: ['trailer', 'BAD TAG', 5] } }, fields: ['versions', 'nope'] }] });
check('cleanDoc: strips bad tags, unknown fields and markup; active must name a set', !!cd && cd.active === null && cd.sets[0].name === 'Investors script' && J(cd.sets[0].productions['northwind-saga'].assets) === J(['trailer']) && J(cd.sets[0].fields) === J(['versions']), cd);
check('presentShows: staff always; presentation only when the set shows the group', S.presentShows(null, false, 'versions') && !S.presentShows(inv, true, 'versions') && S.presentShows(gates, true, 'versions'));

// 8. real snapshots on this PC (optional): the approved production with surprises, trailer + magazine only
const MC = 'C:/Users/mrbee/Projects/genovus-mission-control/out';
if (existsSync(`${MC}/showcase.json`) && existsSync(`${MC}/state.json`)) {
  const show = JSON.parse(readFileSync(`${MC}/showcase.json`, 'utf8'));
  const staff = JSON.parse(readFileSync(`${MC}/state.json`, 'utf8'));
  const map = S.presentMap(staff);
  const target = Object.entries(map).find(([, e]) => e.approved && e.surprise.length);
  if (target) {
    const [real, e] = target;
    const out = S.applyPresentSet(show, set({ [real]: ['trailer', 'magazine'] }), map, 1);
    const surpriseTags = new Set(e.surprise);
    const leaked = [...out.feed, ...out.orders].filter((x) => ((x as { assets?: string[] }).assets ?? []).some((a) => surpriseTags.has(a)));
    const others = Object.values(map).filter((x) => x.slug !== e.slug).map((x) => x.slug);
    check(`real snapshot: approved production with surprises, trailer + magazine only -> ${out.feed.length} feed / ${out.orders.length} orders, no surprise item, no other production, no counts`,
      out.projects.length === 1 && leaked.length === 0 && !others.some((s) => J(out).includes(`"${s}"`)) && !/"versions"|"gate"/.test(J(out)) && !/teaser|social|character/i.test(J(out)), { leaked: leaked.length });
    const unapproved = Object.entries(map).find(([, x]) => x.alias);
    if (unapproved) {
      const o2 = S.applyPresentSet(show, set({ [unapproved[0]]: unapproved[1].assets }), map, 1);
      check('real snapshot: an unapproved production shown with every asset still wears its alias', o2.projects.length === 1 && o2.projects[0].title === unapproved[1].alias && !J(o2).includes(unapproved[0]));
    }
  } else console.log('  --  real snapshot: no approved production with surprises (skipped)');
} else console.log('  --  real snapshots not on this machine (skipped)');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
