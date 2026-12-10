// Unit checks for the Mission Control asset workstation model (lib/asset-workstation.ts): presentation leak rules,
// "no record yet" for missing records, window order per asset type, Helix resolvers. Synthetic names only (this repo is
// public). If the private Mission Control checkout is on this machine, it also runs the model over the REAL presentation
// projection (out/showcase.json) and fails on any protected name from present_alias.py (read at runtime, never copied).
// Run: node scripts/test-asset-workstation.mts   (Node 24 strips the types; nothing to install)
import { existsSync, readFileSync } from 'node:fs';
import * as PS from '../lib/present-sets.ts';

const W = await import('../lib/asset-workstation.ts');
let pass = 0, fail = 0;
const check = (name: string, ok: unknown, info?: unknown) => { if (ok) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`  FAIL ${name}`, JSON.stringify(info ?? '').slice(0, 500)); } };

const NOW = Date.parse('2026-12-09T21:00:00Z');
const ms = (label: string, status: string, last_at: string | null, gate: string | null = null, n = 1) => ({ label, status, gate, evidence_count: status === 'evidence' ? n : 0, levels: {}, last_at });
const prod = (o: Record<string, unknown> = {}) => ({
  slug: 'studio-alpha', title: 'Northwind Saga', client: 'Acme Pictures', kind: 'trailer campaign', stage: 'Delivery package', events: 40, levels: {},
  last_verified_at: '2026-12-09T20:00:00Z', versions: 12, latest_version: 'Published to client room: Northwind Saga v1.4', gpu_minutes: 39, gpu_usd: 12.34,
  milestones: [ms('Direction', 'evidence', '2026-12-04T10:00:00Z'), ms('Final trailer (versions A to D)', 'evidence', '2026-12-06T10:00:00Z', null, 13), ms('Living magazine (two editions)', 'evidence', '2026-12-08T10:00:00Z', null, 10), ms('Evidence package: masters, hashes', 'gated', null, 'director ask')],
  ...o,
});
const staffState = (p: Record<string, unknown>) => ({
  generated_at: '2026-12-09T20:59:00Z', projects: [p],
  orders: [
    { order: 'NORTHWIND-FINAL-1209', project: 'studio-alpha', title: 'Final trailer delivery package', state: 'running', attempts: [{ worker: 'Agent: Zephyr Final', claimed_at: '2026-12-09T20:30:00Z', last_beat: '2026-12-09T20:40:00Z', beats: 2, note: 'secret checkpoint about rendering costs $41' }] },
    { order: 'NORTHWIND-OLD', project: 'studio-alpha', title: 'Old', state: 'completed', attempts: [] },
  ],
  feed: [
    { id: 'e1', seq: 1, project: 'studio-alpha', kind: 'commit', level: 'verified', title: 'Engineering built the cut', text: 'A build', at: '2026-12-09T19:00:00Z', dept: 'engineering' },
    { id: 'e2', seq: 2, project: 'studio-alpha', kind: 'version.published', level: 'published', title: 'Published v1.4 to the client', text: 'A version', at: '2026-12-09T19:30:00Z', dept: 'delivery' },
    { id: 'e3', seq: 3, project: 'studio-alpha', kind: 'order.claimed', level: 'logged', title: 'Quality claimed the package', text: 'An order', at: '2026-12-09T20:30:00Z', agent: 'Agent: Zephyr Final', dept: 'quality' },
  ],
  capacity: { workers: [{ name: 'Studio PC', kind: 'pc', state: 'idle' }], parallel_note: '' },
  journal: { open_asks: [{ at: '2026-12-09T20:33:00Z', kind: 'ask', project: 'studio-alpha', title: 'Operator blind listen on v2.3 before delivery', key: 'listen' }], recent: [] },
  bridge: { sovi: [{ title: 'Sovi says the score is great', kind: 'note', created_et: 'x', summary: 'internal director note' }] },
});
const payload = {
  slug: 'studio-alpha', room: 'https://rooms.example/northwind/', magazine: 'https://rooms.example/northwind/magazine/', album: 'Songs of the North',
  takes: [{ id: 'NS01A', title: 'Opening', track: 'Opening', take: 'take A', status: 'rendered', duration_s: 55, lufs: -13.2, tp: -1.5, listen: 'https://rooms.example/northwind/magazine/', audio: '/api/console/sonicforge/audio?id=NS01A' }],
  sound: { generated_at: '2026-12-09T21:00:00Z', selected: 'os-v2.3', csi_rubric: 'CSI v1', stages: [], peaks: [1, 5, 9, 3],
    versions: [
      { id: 'os-v2.2', built_at: '2026-12-08T18:40:00Z', duration_s: 128.3, lufs: -14.4, tp: -2.1, lra: 7, findings: 5, blocked: false, csi: null, csi_status: 'pending', mono_flag: false, output_sha: 'aaaa1111bbbb' },
      { id: 'os-v2.3', built_at: '2026-12-08T20:40:00Z', duration_s: 128.3, lufs: -14.2, tp: -1.2, lra: 7.8, findings: 5, blocked: false, csi: null, csi_status: 'pending human scoring', mono_flag: true, output_sha: '0d16deadbeef' },
    ] },
};

// ---- staff ----
const p = prod();
const m = staffState(p) as never;
const staff = W.buildWorkstation({ p: p as never, m, ws: payload as never, present: false, now: NOW });
check('staff: no registry → assets only from this production’s own records (takes in the payload are NOT a soundtrack chip)', staff.assets.map((a) => a.kind).join(',') === 'trailer,magazine', staff.assets);
check('staff: hero = latest score version (selected), not a literal', staff.hero.latest.startsWith('os-v2.3'), staff.hero.latest);
check('staff: trailer is not an in-page player; it links to the client room', staff.hero.media.length === 0 && staff.hero.link?.href === payload.room);
check('staff: trailer leads with Engineering then Sound', staff.windows.map((w) => w.id).join(',') === 'engineering,sound,agents,client');
const snd = staff.windows.find((w) => w.id === 'sound')!;
check('staff: sound window shows lint and CSI awaiting (null stays null)', snd.facts.some((f) => /−14\.2 LUFS/.test(f.v)) && snd.facts.some((f) => f.k === 'Blind CSI' && /no record yet/.test(f.v)), snd.facts);
check('staff: Sound Suite action is scoped to the production and version', snd.action.href === '/console/enterprise/sound?p=studio-alpha&v=os-v2.3', snd.action);
check('staff: waiting on comes from the journal open ask', staff.state.some((f) => f.k === 'Waiting on' && /blind listen/.test(f.v)));
check('staff: owner = running order worker', staff.state.some((f) => f.k === 'Owner' && /Zephyr/.test(f.v)));
const eng = staff.windows.find((w) => w.id === 'engineering')!;
check('staff: engineering spine 3/4 and next gate = gated milestone', eng.tag === '3 / 4' && eng.facts[0].v.startsWith('Evidence package'), eng);
const cli = staff.windows.find((w) => w.id === 'client')!;
check('staff: client unread notes / last visit = no record yet', cli.facts.filter((f) => f.v === W.NO_RECORD).length >= 2, cli.facts);
const ag = staff.windows.find((w) => w.id === 'agents')!;
check('staff: agents window has departments and handoffs from the feed', (ag.constellation?.length ?? 0) >= 2 && (ag.handoffs?.length ?? 0) >= 1, ag);
check('staff: no costs anywhere in the workstation', !/\$|12\.34|gpu/i.test(JSON.stringify(staff)));

const mag = W.buildWorkstation({ p: p as never, m, ws: payload as never, asset: 'magazine', present: false, now: NOW });
check('magazine leads with Client', mag.windows[0].id === 'client' && mag.hero.link?.href === payload.magazine);
// ---- asset + tool registry (operator 2026-12-09: no attribution by guess; tools differ per production) ----
const regTrailer = { title: 'Northwind Saga', tools: [{ id: 'sound', label: 'Sound Suite', href: '/console/enterprise/sound?p=studio-alpha' }],
  links: [{ kind: 'client_room', label: 'Client room', href: 'https://rooms.example/northwind/', client: true }],
  assets: [{ id: 'final-trailer-v1.4', kind: 'trailer', title: 'Final trailer · v1.4', version: 'v1.4', status: 'in client room', client_ready: true, plays_in: { label: 'Client room', href: 'https://rooms.example/northwind/' }, checked: 't' },
    { id: 'soundtrack', kind: 'soundtrack', title: 'Companion soundtrack', checked: 't', takes: [{ id: 'NS01A', title: 'Opening', take: 'take A', duration_s: 55, audio: '/api/console/sonicforge/audio?id=NS01A' }] }] };
const withReg = { ...payload, reg: regTrailer };
const st = W.buildWorkstation({ p: p as never, m, ws: withReg as never, asset: 'soundtrack', present: false, now: NOW });
check('registry soundtrack leads with Sound and has an in-page audio player', st.windows[0].id === 'sound' && st.hero.media[0]?.type === 'audio', st.hero);
const rv = W.buildWorkstation({ p: p as never, m, ws: withReg as never, present: false, now: NOW });
check('registry: chips are exactly the registry assets', rv.assets.map((a) => a.key).join(',') === 'final-trailer-v1.4,soundtrack', rv.assets);
check('registry: hero plays in the room the registry names', rv.hero.link?.href === 'https://rooms.example/northwind/' && /v1\.4/.test(rv.hero.latest), rv.hero);
check('registry: tools strip + links panel come from the registry', rv.tools.length === 1 && rv.links.some((l) => l.kind === 'client_room' && l.client), rv.links);
check('registry: client window = what the registry marks client-ready', rv.windows.find((w) => w.id === 'client')!.facts[0].v.includes('Final trailer · v1.4'));
// a feature-post title that uses the bay + Drive delivery, not the Sound Suite, even when the snapshot lists a site-root room
const regFeature = { title: 'Harbor Appeal', tools: [{ id: 'editors-bridge', label: 'Editors Bridge', href: 'https://rooms.example/', external: true }, { id: 'drive-delivery', label: 'Drive delivery', href: 'https://drive.google.com/drive/folders/X1' }],
  links: [{ kind: 'bay', label: 'Editors Bridge', href: 'https://rooms.example/', client: true }, { kind: 'delivery', label: 'Delivery folder', drive_id: 'DRV123' }],
  assets: [{ id: 'final-cut-v5', kind: 'cut', title: 'Final cut v5 · with credits', version: 'v5.0', status: 'in finishing', plays_in: { label: 'Editors Bridge', href: 'https://rooms.example/' }, client_ready: true, checked: 't' },
    { id: 'v5-4k-delivery', kind: 'delivery', title: '4K delivery', status: 'delivered', files: 56, delivered: [{ to: 'outside editor', at: '2026-12-09T20:49:03Z', files: 56 }], checked: 't' }] };
const pf2 = prod({ slug: 'harbor-appeal', title: 'Harbor Appeal', kind: 'feature post' });
const fv = W.buildWorkstation({ p: pf2 as never, m: staffState(pf2) as never, ws: { slug: 'harbor-appeal', room: 'https://rooms.example/', magazine: null, album: null, takes: payload.takes, sound: null, reg: regFeature } as never, present: false, now: NOW });
check('REGRESSION: another title’s takes never become this title’s soundtrack', !fv.assets.some((a) => a.kind === 'soundtrack') && fv.hero.media.length === 0, fv.assets);
check('feature post: final cut with credits leads; delivery chip present', fv.asset.key === 'final-cut-v5' && fv.assets.some((a) => a.kind === 'delivery'), fv.assets);
check('feature post: no Sound window when the title does not use the Sound Suite', !fv.windows.some((w) => w.id === 'sound'), fv.windows.map((w) => w.id));
check('feature post: Drive delivery folder link resolves to drive.google.com', fv.links.some((l) => l.href === 'https://drive.google.com/drive/folders/DRV123'));
const dv = W.buildWorkstation({ p: pf2 as never, m: staffState(pf2) as never, ws: { slug: 'harbor-appeal', room: null, magazine: null, album: null, takes: [], sound: null, reg: regFeature } as never, asset: 'v5-4k-delivery', present: false, now: NOW });
check('delivery hero shows delivered-to + files', dv.hero.meta.some((f) => f.k === 'Delivered' && /outside editor/.test(f.v) && /56 files/.test(f.v)), dv.hero.meta);
const pv = W.buildWorkstation({ p: pf2 as never, m: staffState(pf2) as never, ws: { reg: regFeature } as never, present: true, now: NOW });
check('present: no registry links/tools/people on a shared screen', pv.links.length === 0 && pv.tools.length === 0 && pv.people.length === 0);

// ---- presentation (the model must refuse staff fields even if a caller hands them over) ----
const leaksOf = (v: ReturnType<typeof W.buildWorkstation>) => W.presentLeaks(v, {
  workers: ['Agent: Zephyr Final', 'Zephyr'], orderIds: ['NORTHWIND-FINAL-1209', 'NORTHWIND-OLD'], journal: ['Operator blind listen', 'internal director note', 'Sovi says'],
  notes: ['secret checkpoint'], links: ['rooms.example'],
});
for (const asset of ['trailer', 'magazine', 'soundtrack', null] as const) {
  const v = W.buildWorkstation({ p: p as never, m, ws: payload as never, asset, present: true, now: NOW });
  check(`present (${asset ?? 'default'}): no worker, order id, journal, Sovi, notes, links, costs or staff routes`, leaksOf(v).length === 0, leaksOf(v));
  check(`present (${asset ?? 'default'}): no artwork for a production that is not operator-approved`, v.hero.image === null, v.hero.image);
  check(`present (${asset ?? 'default'}): nothing playable, no external link`, v.hero.media.length === 0 && v.hero.link === null);
  check(`present (${asset ?? 'default'}): Sound and Client windows stay private`, v.windows.find((w) => w.id === 'sound')!.tag === 'private' && v.windows.find((w) => w.id === 'client')!.tag === 'private room');
  check(`present (${asset ?? 'default'}): no Waiting on / Owner in the state line`, !v.state.some((f) => f.k === 'Waiting on' || f.k === 'Owner'));
}
const hideAll = { name: 't', fields: [], windows: [], internal: [], rev: 1 };
const veilV = W.buildWorkstation({ p: p as never, m: { ...m, present_set: hideAll } as never, ws: null, present: true, now: NOW });
check('present (set hides every field group): Behind the veil has five steps with no counts; staff view has none',
  veilV.veil.length === 5 && veilV.veil.slice(0, 3).every((x) => x.proof === '') && !JSON.stringify(veilV.veil).includes('12 versions') && staff.veil.length === 0, veilV.veil);
check('present (set hides every field group): no version count, no next gate anywhere on screen',
  !JSON.stringify({ ...veilV, strip: null }).match(/12 versions|Versions delivered|Next gate:/) && !veilV.state.some((f) => f.k === 'Next gate') && !veilV.windows.find((w) => w.id === 'client')!.facts.some((f) => /version/i.test(f.k)));
const allOn = W.buildWorkstation({ p: p as never, m: { ...m, present_set: { name: 'x', fields: ['versions', 'next_gate', 'handoffs', 'milestones'], windows: [], internal: [], rev: 1 } } as never, ws: null, present: true, now: NOW });
const noSound = W.buildWorkstation({ p: p as never, m: { ...m, present_set: { ...hideAll, fields: ['versions'], windows: ['sound'] } } as never, ws: null, present: true, now: NOW });
check('present: a window the set hides is not drawn (three windows left)', noSound.windows.length === 3 && !noSound.windows.some((w) => w.id === 'sound'));
check('present: internal journal and plumbing stay off unless the set turns them on', !allOn.state.some((f) => f.k === 'Waiting on' || f.k === 'Owner')
  && W.buildWorkstation({ p: p as never, m: { ...m, present_set: { ...hideAll, internal: ['journal', 'plumbing'] } } as never, ws: null, present: true, now: NOW }).state.some((f) => f.k === 'Owner'));
check('present (set shows versions + gates): the veil proof reads the count; next gate is on the state line',
  allOn.veil[0].proof === '12 versions on record' && allOn.state.some((f) => f.k === 'Next gate'), allOn.veil);
check('present: the client window labels the count truthfully (versions on record, never "delivered")',
  !allOn.windows.find((w) => w.id === 'client')!.facts.some((f) => /delivered/i.test(f.k)) && allOn.windows.find((w) => w.id === 'client')!.facts.some((f) => f.k === 'Versions on record'));
const approved = W.buildWorkstation({ p: prod({ visual: true }) as never, m, ws: null, present: true, now: NOW });
check('present: an approved (visual) production may show its artwork', approved.hero.image === '/api/console/thumb/studio-alpha');

// ---- empty records ----
const bare = prod({ milestones: [], latest_version: null, stage: null, kind: 'animation' });
const e = W.buildWorkstation({ p: bare as never, m: { ...staffState(bare), orders: [], feed: [], journal: undefined } as never, ws: null, present: false, now: NOW });
check('empty: no asset record → a production asset, hero says no record', e.asset.kind === 'production' && e.hero.latest === W.NO_RECORD, e.hero);
check('empty: stage / next gate read "no record yet"', e.state[0].v === W.NO_RECORD && e.state[1].v === W.NO_RECORD, e.state);
check('empty: sound window = no record yet', e.windows.find((w) => w.id === 'sound')!.facts[0].v === W.NO_RECORD);

// ---- Helix resolvers ----
const list = [{ slug: 'studio-alpha', title: 'Northwind Saga' }, { slug: 'studio-beta', title: 'Summer Jam' }];
check('resolveProduction: by a spoken word', (W.resolveProduction(list, 'northwind') as { slug: string }).slug === 'studio-alpha');
check('resolveProduction: unknown gives choices', 'error' in W.resolveProduction(list, 'nobody'));
check('resolveAsset: final trailer / magazine / soundtrack', W.resolveAsset('the final trailer') === 'trailer' && W.resolveAsset('magazine') === 'magazine' && W.resolveAsset('the soundtrack') === 'soundtrack');
check('resolveWindow: our last score → sound; what the client sees → client', W.resolveWindow('our last score') === 'sound' && W.resolveWindow('what the client sees') === 'client');
check('atSeconds: 1:04 → 64, "90s" → 90, junk → null', W.atSeconds('1:04') === 64 && W.atSeconds('90s') === 90 && W.atSeconds('soon') === null);

// ---- optional: the real presentation projection on this machine ----
const MC = 'C:/Users/mrbee/Projects/genovus-mission-control';
if (existsSync(`${MC}/out/showcase.json`) && existsSync(`${MC}/present_alias.py`)) {
  const src = readFileSync(`${MC}/present_alias.py`, 'utf8');
  const block = /PROTECTED\s*=\s*\[([\s\S]*?)\]/.exec(src)?.[1] ?? '';
  const pats = [...block.matchAll(/r'((?:[^'\\]|\\.)*)'/g)].map((x) => x[1].replace(/\\b/g, '\\b'));
  const approvedSlugs = [...(/PRESENT_APPROVED\s*=\s*\{([\s\S]*?)\}/.exec(src)?.[1] ?? '').matchAll(/'([a-z0-9-]+)'\s*:/g)].map((x) => x[1]);
  const re = new RegExp(pats.join('|'), 'i');
  const show = JSON.parse(readFileSync(`${MC}/out/showcase.json`, 'utf8'));
  let n = 0; const bad: string[] = [];
  for (const sp of show.projects) for (const asset of ['trailer', 'magazine', 'soundtrack', null] as const) {
    const v = W.buildWorkstation({ p: sp, m: show, ws: null, asset, present: true });
    const t = JSON.stringify(v); n++;
    const hit = approvedSlugs.includes(sp.slug) ? null : re.exec(t);
    if (hit) bad.push(`${sp.slug}/${asset}: ${hit[0]}`);
    if (v.hero.image && sp.visual !== true) bad.push(`${sp.slug}: image without approval`);
  }
  check(`real showcase.json: ${n} presentation workstations carry no protected name (${pats.length} patterns, approved: ${approvedSlugs.length})`, pats.length > 5 && !bad.length, bad);
  // the payload the presentation route actually serves now: the staff snapshot's blocks under a set that aliases every
  // production that has an alias. No protected name may appear anywhere (raw payload and every workstation), with no
  // approved exemption: aliasing must hold even for approved productions, cross-mentions included.
  const staff = existsSync(`${MC}/out/state.json`) ? JSON.parse(readFileSync(`${MC}/out/state.json`, 'utf8')) : null;
  if (staff?.present_blocks) {
    const map = PS.presentMap(staff);
    const set = PS.newSet('all-alias', 'All alias'); set.alias = Object.entries(map).filter(([, e]) => e.alias).map(([k]) => k);
    const pay = PS.applyPresentSet(staff, staff.present_blocks, set, map, 1);
    const raw = re.exec(JSON.stringify(pay));
    const bad2: string[] = raw ? [`payload: ${raw[0]}`] : [];
    let n2 = 0;
    for (const sp of pay.projects) for (const asset of ['trailer', 'magazine', 'soundtrack', null] as const) {
      const v = W.buildWorkstation({ p: sp, m: pay, ws: null, asset, present: true }); n2++;
      const hit = re.exec(JSON.stringify(v)); if (hit) bad2.push(`${sp.slug}/${asset}: ${hit[0]}`);
      if (v.hero.image && sp.visual !== true) bad2.push(`${sp.slug}: image while aliased`);
    }
    check(`real blocks, every client production aliased: payload + ${n2} workstations carry no protected name (${set.alias.length} aliased)`, set.alias.length > 0 && !bad2.length && !!re.exec(JSON.stringify(PS.applyPresentSet(staff, staff.present_blocks, null, map, 0))), bad2);   // the scan has teeth: the default (real-name) payload trips it
  }
} else console.log('  --  real showcase check skipped (private Mission Control checkout not on this machine)');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
