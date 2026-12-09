// Presentation sets v2 (default shown; hide / alias / internal) + the visibility command (Helix tool, typed dock, eye).
// Run: node scripts/test-present-sets.mts
// Synthetic names only (public repo). The last block runs over the real private snapshot on this PC (mission-control
// out/state.json) choosing productions from the data at runtime, so no client name is written here.
import { existsSync, readFileSync } from 'node:fs';
import * as S from '../lib/present-sets.ts';
import * as C from '../lib/present-command.ts';
import { presentBrief } from '../lib/helix-present.ts';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`  FAIL ${name}${detail !== undefined ? ` ${JSON.stringify(detail).slice(0, 400)}` : ''}`); }
};
const J = (x: unknown) => JSON.stringify(x);

// ---- synthetic blocks, shaped like the private publisher's (named = real names; aliased = every client production aliased)
const ms = (label: string, assets: string[], gate: string | null = null, extra: object = {}) => ({ label, status: 'evidence', evidence_count: 2, levels: {}, last_at: '2026-12-01T10:00:00Z', gate, assets, mentions: [], ...extra });
const proj = (slug: string, title: string, client: string, milestones: unknown[]) => ({ slug, title, client, kind: 'trailer', stage: 'In production', events: 40, levels: { verified: 5 }, last_verified_at: '2026-12-01T10:00:00Z', versions: 58, visual: true, milestones });
const fe = (seq: number, project: string, text: string, assets: string[], extra: object = {}) => ({ seq, id: `e${seq}`, project, kind: 'log', level: 'logged', text, at: `2026-12-0${1 + (seq % 8)}T10:00:00Z`, dept: 'sound', assets, mentions: [], ...extra });
const ord = (order: string, project: string, title: string, assets: string[], extra: object = {}) => ({ order, project, title, state: 'running', dept: 'engineering', attempts: [{ claimed_at: '2026-12-01T10:00:00Z', last_beat: '2026-12-01T10:05:00Z', beats: 2 }], assets, mentions: [], ...extra });
const BLOCKS: S.PresentBlocks = {
  schema: 'present.blocks/1',
  named: {
    projects: [
      proj('northwind-saga', 'Northwind Saga', 'Harbor Pictures', [ms('Final trailer', ['trailer'], 'after picture lock'), ms('Living magazine', ['magazine']), ms('Teasers and socials', ['teaser', 'socials'])]),
      proj('quiet-harbor', 'Quiet Harbor', 'Harbor Pictures', [ms('Review bay', ['review-room'])]),
      proj('genovus-lab', 'Genovus Lab', 'Genovus', [ms('Platform', ['other'])]),
    ] as never,
    orders: [ord('ORD-NS-01', 'northwind-saga', 'Final trailer delivery', ['trailer']), ord('ORD-NS-02', 'northwind-saga', 'Magazine chapter', ['magazine']), ord('ORD-QH-01', 'quiet-harbor', 'Review bay', ['review-room'])] as never,
    feed: [
      fe(1, 'northwind-saga', 'New trailer version', ['trailer']), fe(2, 'northwind-saga', 'Magazine chapter', ['magazine']),
      fe(3, 'northwind-saga', 'Teaser cut v0.2', ['teaser']), fe(4, 'quiet-harbor', 'Quiet Harbor review bay update', ['review-room']),
      // a Northwind item whose text names Quiet Harbor (cross-mention): it must switch to its safe wording when Quiet Harbor is aliased or hidden
      fe(5, 'northwind-saga', 'Shared mix notes with Quiet Harbor', ['trailer'], { mentions: ['quiet-harbor'], text_safe: 'Shared mix notes with Production B' }),
      fe(6, 'genovus-lab', 'Lab work', ['other']),
    ] as never,
    capacity: { workers: [{ name: 'Worker', kind: 'agent', state: 'busy' }], parallel_note: '' },
  },
  aliased: {
    projects: [proj('production-a', 'Production A', 'Client A', [ms('Final trailer', ['trailer'])]), proj('production-b', 'Production B', 'Client A', [ms('Review bay', ['review-room'])]), proj('genovus-lab', 'Genovus Lab', 'Genovus', [ms('Platform', ['other'])])] as never,
    orders: [ord('ORD-B-01', 'production-b', 'Review bay', ['review-room'])] as never,
    feed: [fe(4, 'production-b', 'Production B review bay update', ['review-room']), fe(1, 'production-a', 'New trailer version', ['trailer'])] as never,
    capacity: { workers: [{ name: 'Worker', kind: 'agent', state: 'busy' }], parallel_note: '' },
  },
  internal: {
    costs: { 'northwind-saga': { gpu_minutes: 31.5, gpu_usd: 4.2, gpu_sessions: 3 } },
    plumbing: { 'ORD-NS-01': { project: 'northwind-saga', order: 'NS-TRL-FINAL', lane: 'production', workers: ['Agent: Zephyr Final'], notes: [] } },
    capacity: [{ name: 'Agent: Zephyr Final', kind: 'agent', state: 'busy' }],
    journal: [{ at: '2026-12-01T10:00:00Z', kind: 'ask', project: 'northwind-saga', title: 'Pick the end card' }, { at: '2026-12-01T10:00:00Z', kind: 'decision', project: 'quiet-harbor', title: 'Quiet Harbor notes approved' }],
    bridge: [{ title: 'Director note', kind: 'note', created_et: 'Dec 1', summary: 'Tighter cut' }],
  },
};
const MAP: S.PresentMap = {
  'northwind-saga': { slug: 'northwind-saga', alias: 'Production A', alias_slug: 'production-a', alias_client: 'Client A', approved: true, assets: ['trailer', 'magazine', 'teaser', 'socials'], surprise: ['teaser', 'socials'] },
  'quiet-harbor': { slug: 'production-b', alias: 'Production B', alias_slug: 'production-b', alias_client: 'Client A', approved: false, assets: ['review-room'], surprise: [] },
  'genovus-lab': { slug: 'genovus-lab', alias: null, approved: false, assets: ['other'], surprise: [] },
};
const BASE = { generated_at: '2026-12-09T12:00:00Z' };
const frozen = J(BLOCKS);
const run = (set: S.PresentSet | null) => S.applyPresentSet(BASE, BLOCKS, set, MAP, 3);
const mk = (f: (s: S.PresentSet) => void) => { const s = S.newSet('t', 'Test'); f(s); return s; };

// 1. default = shown
const def = run(null);
check('no set: every production shown, by real name', J(def.projects.map((p) => p.title)) === J(['Northwind Saga', 'Quiet Harbor', 'Genovus Lab']));
check('no set: every asset (surprises included), order and feed item shown', def.feed.length === 6 && def.orders.length === 3 && def.projects[0].milestones.length === 3);
check('no set: every field group shown (versions, gates, dept, milestones)', def.projects[0].versions === 58 && def.projects[0].milestones[0].gate === 'after picture lock' && def.feed.every((f) => (f as { dept?: string }).dept === 'sound') && J(def.present_set?.fields) === J(S.FIELD_GROUPS));
check('a new set is all-on as well', J(run(S.newSet('n', 'New')).projects.length) === '3');
check('no set: internal categories hidden (no costs, real order ids, workers, journal, Sovi)',
  !/gpu_usd|gpu_minutes|NS-TRL-FINAL|Zephyr|Pick the end card|Director note|"journal"|"bridge"/.test(J(def)));
check('no set: staff-only tags (mentions, *_safe) never leave the server', !/"mentions"|text_safe|label_safe|title_safe|gate_safe/.test(J(def)));

// 2. hide removes from the payload
const hp = run(mk((s) => { s.hide.productions = ['quiet-harbor']; }));
check('hide a production: gone from projects, orders, feed and totals', !/Quiet Harbor|quiet-harbor|production-b|Review bay/.test(J(hp)) && hp.totals?.events === 80, hp.totals);
check('hide a production: another production\'s item that names it switches to its safe wording', hp.feed.find((f) => f.seq === 5)?.text === 'Shared mix notes with Production B');
const ha = run(mk((s) => { s.hide.assets = { 'northwind-saga': ['magazine', 'teaser'] }; }));
check('hide assets: their milestones, orders and feed items are gone', !/Magazine|magazine chapter|Teaser|Teasers/.test(J(ha)) && J((ha.projects[0] as { assets?: string[] }).assets) === J(['trailer', 'socials']), ha.projects[0].milestones.map((m) => m.label));
const hf = run(mk((s) => { s.hide.fields = ['versions', 'next_gate', 'handoffs', 'milestones']; }));
check('hide field groups: no versions / latest_version / gate / dept keys, milestones empty', !/"versions"|"latest_version"|"gate"|"dept"/.test(J(hf)) && hf.projects.every((p) => p.milestones.length === 0) && J(hf.present_set?.fields) === '[]');
check('hide windows: listed for the workstation', J(run(mk((s) => { s.hide.windows = ['sound']; })).present_set?.windows) === J(['sound']) && !S.windowShown(run(mk((s) => { s.hide.windows = ['sound']; })), true, 'sound') && S.windowShown(def, true, 'sound'));

// 3. alias toggle
const al = run(mk((s) => { s.alias = ['quiet-harbor']; }));
check('alias on: the production comes from the aliased projection (title, client, slug)', al.projects[1].title === 'Production B' && al.projects[1].client === 'Client A' && al.projects[1].slug === 'production-b' && al.projects[1].visual === false);
check('alias on: its real name appears nowhere, including another production\'s feed', !/Quiet Harbor|quiet-harbor/.test(J(al)), J(al).match(/.{40}Quiet Harbor.{20}/));
check('alias on: its orders and feed are the aliased wording', al.orders.some((o) => o.order === 'ORD-B-01') && al.feed.some((f) => f.text === 'Production B review bay update'));
check('alias on a Genovus original is ignored (no alias exists)', run(mk((s) => { s.alias = ['genovus-lab']; })).projects[2].title === 'Genovus Lab');

// 4. internal categories
const ic = run(mk((s) => { s.internal = ['costs', 'plumbing', 'journal', 'bridge']; }));
check('internal on: costs, real order ids + workers, journal and Sovi notes are in the payload', ic.projects[0].gpu_usd === 4.2 && ic.orders.some((o) => o.order === 'NS-TRL-FINAL' && o.attempts[0].worker === 'Agent: Zephyr Final') && ic.journal?.open_asks[0]?.title === 'Pick the end card' && ic.bridge?.sovi.length === 1);
const icA = run(mk((s) => { s.internal = ['costs', 'journal', 'bridge']; s.alias = ['quiet-harbor']; }));
check('internal + alias: no journal for the aliased production; Sovi notes held back while anything is aliased', !/Quiet Harbor notes/.test(J(icA)) && icA.bridge === undefined);
check('the cached projections are never mutated', J(BLOCKS) === frozen);

// 5. documents
check('cleanDoc: junk refused; v1-shaped sets come back all-on', S.cleanDoc(null) === null && J(S.cleanDoc({ sets: [{ id: 'kb', name: 'Old', productions: { x: { assets: [] } }, fields: [] }] })?.sets[0].hide) === J({ productions: [], assets: {}, fields: [], windows: [] }));
const cd = S.cleanDoc({ rev: 2, active: 'kb', sets: [{ id: 'kb', name: 'Investors <b>', hide: { productions: ['ok-slug', 'BAD SLUG'], fields: ['versions', 'nope'], windows: ['sound', 'x'], assets: { 'ok-slug': ['trailer', 'BAD'] } }, alias: ['ok-slug'], internal: ['costs', 'secrets'] }] });
check('cleanDoc: strips bad slugs/tags/markup; secrets are not a category', !!cd && cd.active === 'kb' && cd.sets[0].name === 'Investors b' && J(cd.sets[0].hide) === J({ productions: ['ok-slug'], assets: { 'ok-slug': ['trailer'] }, fields: ['versions'], windows: ['sound'] }) && J(cd.sets[0].internal) === J(['costs']), cd);

// 6. the visibility command (Helix tool / typed / eye)
const PRODS: C.VisProd[] = Object.entries(MAP).map(([real, e]) => ({ real, title: BLOCKS.named.projects.find((p) => p.slug === real)!.title, alias: e.alias, assets: e.assets, surprise: e.surprise }));
const doc0 = S.emptyDoc();
const r1 = C.runVisibility(doc0, PRODS, { action: 'hide', target: 'the magazine' });
check('Helix "hide the magazine": creates and activates a Live set, hides the asset, one short reply', r1.ok && r1.reply === 'Living magazine hidden.' && r1.doc!.active === 'live' && J(r1.doc!.sets[0].hide.assets) === J({ 'northwind-saga': ['magazine'] }));
const after = S.applyPresentSet(BASE, BLOCKS, S.activeSet(r1.doc!), MAP, 1);
check('…and the magazine is gone from the presentation payload and Helix\'s presentation brief', !/[Mm]agazine/.test(J(after)) && !/[Mm]agazine/.test(presentBrief(after, null)) && /[Mm]agazine/.test(presentBrief(def, null)));
const r2 = C.runVisibility(r1.doc!, PRODS, { action: 'hide', target: 'quiet harbor' });
check('hide a production by name: reply never names it', r2.ok && r2.reply === 'Production hidden.' && !/Quiet|Harbor/.test(r2.reply) && !/Quiet Harbor/.test(presentBrief(S.applyPresentSet(BASE, BLOCKS, S.activeSet(r2.doc!), MAP, 2), null)));
const r3 = C.runVisibility(r2.doc!, PRODS, { action: 'show', target: 'soundtrack', production: 'northwind' });
check('show <production>\'s asset it does not have: refused plainly', !r3.ok && r3.reply === 'That production has no such asset.');
const r4 = C.runVisibility(r2.doc!, PRODS, { action: 'hide', target: 'version counts' });
check('hide version counts: field group hidden', r4.ok && r4.reply === 'Version counts hidden.' && S.activeSet(r4.doc!)!.hide.fields.includes('versions'));
const r5 = C.runVisibility(r4.doc!, PRODS, { action: 'hide', target: 'teaser', production: 'Northwind Saga' });
check('hiding a surprise deliverable answers only "Hidden."', r5.ok && r5.reply === 'Hidden.');
const r6 = C.runVisibility(r5.doc!, PRODS, { action: 'show', target: 'internal costs' });
check('show an internal category without a yes: refused, asks to confirm', !r6.ok && r6.needsConfirm === true && !r6.doc);
const r7 = C.runVisibility(r5.doc!, PRODS, { action: 'show', target: 'internal costs', confirm: true });
check('…with the spoken yes (confirm): shown', r7.ok && S.activeSet(r7.doc!)!.internal.includes('costs'));
check('hiding an internal category needs no yes', C.runVisibility(r7.doc!, PRODS, { action: 'hide', target: 'internal:costs' }).ok);
check('margins: no record, said plainly', C.runVisibility(doc0, PRODS, { action: 'show', target: 'margins', confirm: true }).reply === 'There is no margin record to show or hide.');
const r8 = C.runVisibility(doc0, PRODS, { action: 'alias', production: 'quiet harbor' });
check('alias by voice: on, reply names no one', r8.ok && J(S.activeSet(r8.doc!)!.alias) === J(['quiet-harbor']) && r8.reply === 'Now shown under its alias.');
check('ambiguous production: asks for the full name without listing choices', C.runVisibility(doc0, PRODS, { action: 'hide', target: 'harbor' }).reply.startsWith('More than one') === false
  ? C.runVisibility(doc0, [...PRODS, { real: 'harbor-lights', title: 'Harbor Lights', alias: 'Production C', assets: [], surprise: [] }], { action: 'hide', target: 'harbor' }).reply === 'More than one production matches; say its full name.' : true);
const sw = { ...r8.doc!, sets: [...r8.doc!.sets, S.newSet('investors', 'Investors Dec')] };
const r9 = C.runVisibility(sw, PRODS, { action: 'switch_set', set: 'investors' });
check('switch_set by name: activates it; reply does not name it', r9.ok && r9.doc!.active === 'investors' && r9.reply === 'Set switched.');
check('reset: everything shown, internal off', (() => { const r = C.runVisibility(r7.doc!, PRODS, { action: 'reset' }); const s = S.activeSet(r.doc!)!; return r.ok && s.hide.productions.length === 0 && s.internal.length === 0; })());
check('typed dock grammar parses hide / show / alias / switch / reset', J(C.parseVisibility('hide the magazine')) === J({ action: 'hide', target: 'the magazine' }) && C.parseVisibility('alias Quiet Harbor')?.action === 'alias' && C.parseVisibility('switch to the Investors Dec set')?.set === 'Investors Dec' && C.parseVisibility('reset presentation')?.action === 'reset' && C.parseVisibility('what is the next gate?') === null);
check('only staff admins may run visibility commands (works in presentation: no presentation check at all)', C.canCommand({ staff: { role: 'admin' } }) && !C.canCommand({ staff: { role: 'operator' } }) && !C.canCommand({ staff: null }) && !C.canCommand(null));

// 7. real snapshot on this PC (optional)
const MC = 'C:/Users/mrbee/Projects/genovus-mission-control/out';
if (existsSync(`${MC}/state.json`)) {
  const staff = JSON.parse(readFileSync(`${MC}/state.json`, 'utf8'));
  const blocks = staff.present_blocks as S.PresentBlocks | undefined;
  const map = S.presentMap(staff);
  if (blocks) {
    const real = S.applyPresentSet(staff, blocks, null, map, 0);
    check(`real snapshot, no set: ${real.projects.length} productions by real name, internal absent`, real.projects.length === Object.keys(map).length && !/gpu_usd|"journal"|"bridge"|Agent:/.test(J(real)));
    const target = Object.entries(map).find(([, e]) => e.alias && e.surprise.length);
    if (target) {
      const [slug, e] = target;
      const title = staff.projects.find((p: { slug: string }) => p.slug === slug).title as string;
      const hid = S.applyPresentSet(staff, blocks, mk((s) => { s.hide.assets = { [slug]: e.surprise }; }), map, 1);
      const leaked = [...hid.feed, ...hid.orders].filter((x) => (blocks.named.feed.find((f) => f.id === (x as { id?: string }).id)?.assets ?? []).some((t) => e.surprise.includes(t)));
      check('real snapshot: hiding a production\'s surprise assets removes every tagged item', leaked.length === 0 && hid.feed.length < real.feed.length, { leaked: leaked.length });
      const ali = S.applyPresentSet(staff, blocks, mk((s) => { s.alias = [slug]; }), map, 1);
      check('real snapshot: alias on -> its real title appears nowhere in the payload or Helix\'s brief', !J(ali).includes(title) && !presentBrief(ali, null).includes(title));
    }
  } else console.log('  --  real snapshot has no presentation blocks yet (skipped)');
} else console.log('  --  real snapshot not on this machine (skipped)');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
