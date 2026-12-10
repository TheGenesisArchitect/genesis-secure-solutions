// Mission Control ASSET WORKSTATION (ENT-ASSET-WS-BUILD, vision 14 v0.1): one production asset (its trailer, magazine or
// soundtrack) read at three depths: GLANCE (hero + state line + four room windows + a thin milestones strip with Replay),
// FOCUS (one window expands in place) and FULL (the room opens scoped to the asset; both rails collapse).
//
// Pure functions only, no server or Blob imports: the console component, Helix's resolver and the plain-Node leak check
// (scripts/test-asset-workstation.mts) all run the same code. Every value shown comes from a record: the Mission
// snapshot (projects, milestones, orders, feed, journal), the Sonic Mastery workbench summary and the Sonic Forge
// auditions (staff route /api/console/workstation). A missing record renders as NO_RECORD, never as an invented number.
//
// Presentation rule: callers pass the presentation projection (showcase.json) and NO workstation payload. The model also
// refuses staff-only fields itself when `present` is true (no journal, no worker names, no order ids, no attempt notes,
// no costs, no Sound internals, no client links, no artwork unless the operator approved the production: `visual`).
import { internalOn, presentShows, windowShown, type FieldGroup } from './present-sets.ts';
import { computeBrain, deptById, type DeptId } from './brain.ts';
import type { MissionState, MProject, Milestone } from '@/lib/mission';
import { linkHref, type RegAsset, type RegProduction } from './production-registry.ts';
import { wsMediaSrc } from './workstation-media.ts';

export const NO_RECORD = 'no record yet';

// ---- the staff payload (/api/console/workstation?p=<slug>), trimmed from private Blob ----
export type WsVersion = {
  id: string; built_at: string | null; duration_s: number | null;
  lufs: number | null; tp: number | null; lra: number | null; findings: number | null; blocked: boolean | null;
  csi: number | null; csi_status: string | null; mono_flag: boolean | null; output_sha: string | null;
};
export type WsTake = { id: string; title: string; track: string | null; take: string | null; status: string | null; duration_s: number | null; lufs: number | null; tp: number | null; listen: string | null; audio: string | null };
export type WsSound = { generated_at: string | null; selected: string | null; versions: WsVersion[]; stages: { id: string; label: string; status: string }[]; csi_rubric: string | null; peaks: number[] | null };
/** `reg`: this production's entry in the asset + tool registry (missioncontrol/registry.json); null = no record.
 *  Takes, room and magazine come ONLY from it (or the production's own Sound media manifest), never from URL guesses. */
export type WsPayload = { slug: string; sound: WsSound | null; takes: WsTake[]; album: string | null; room: string | null; magazine: string | null; withheld?: boolean;
  reg?: RegProduction | null; account?: { name: string; drive: { label: string; id: string; client?: boolean }[] } | null;
  /** Client Workspace overlay (private Blob state): what the client sees now, unread notes, last visit */
  client?: { visible: string[]; unread: number; last_visit: string | null } | null;
  /** the viewer's staff role (the Files panel offers uploads to admins only; the server re-checks) */
  role?: string | null };

export type AssetKind = 'trailer' | 'magazine' | 'soundtrack' | 'cut' | 'delivery' | 'document' | 'production';
/** `key`: the registry asset id (or the kind for record-derived assets); chips and Helix select by key, then by kind. */
export type Asset = { key: string; kind: AssetKind; label: string; source: string; milestone: string | null; reg?: RegAsset };
export type WindowId = 'engineering' | 'sound' | 'agents' | 'client';
export const WINDOW_IDS: WindowId[] = ['engineering', 'sound', 'agents', 'client'];
export const WINDOW_NAME: Record<WindowId, string> = { engineering: 'Engineering Chamber', sound: 'Sound Studio', agents: 'Agent Universe', client: 'Client side' };
export const WINDOW_GLYPH: Record<WindowId, string> = { engineering: '◇', sound: '≋', agents: '◎', client: '▥' };
export const WINDOW_ACCENT: Record<WindowId, string> = { engineering: '#8CB7CF', sound: '#B6A3D6', agents: '#D5AC81', client: '#C3A6D8' };

/** The room that leads for each asset type (vision board 5): trailer = Engineering + Sound, magazine = Client, soundtrack = Sound. */
export const WINDOW_ORDER: Record<AssetKind, WindowId[]> = {
  trailer: ['engineering', 'sound', 'agents', 'client'],
  magazine: ['client', 'engineering', 'agents', 'sound'],
  soundtrack: ['sound', 'client', 'agents', 'engineering'],
  production: ['engineering', 'agents', 'client', 'sound'],
  cut: ['client', 'engineering', 'agents', 'sound'],
  delivery: ['client', 'engineering', 'agents', 'sound'],
  document: ['engineering', 'client', 'agents', 'sound'],
};

const has = (re: RegExp, s?: string | null) => !!s && re.test(s);
const ASSET_RE: Record<'trailer' | 'magazine' | 'soundtrack', RegExp> = { trailer: /trailer/i, magazine: /magazine/i, soundtrack: /soundtrack|album|score/i };

const REG_KIND: Record<string, AssetKind> = { trailer: 'trailer', cut: 'cut', magazine: 'magazine', soundtrack: 'soundtrack', delivery: 'delivery', document: 'document', score: 'trailer', still: 'document' };
const LABEL: Record<AssetKind, string> = { trailer: 'Trailer', magazine: 'Magazine', soundtrack: 'Soundtrack', cut: 'Cut', delivery: 'Delivery', document: 'Document', production: 'Production' };
/** The assets a production has, each traced to the record that proves it. With a registry entry the chips are EXACTLY
 *  its assets (nothing inferred). Without one, only this production's own records count (its score workbench and its
 *  milestones); another production's media is never attributed by URL. */
export function assetsFor(p: MProject, ws: WsPayload | null): Asset[] {
  const out: Asset[] = [];
  const tags = (p as MProject & { assets?: string[] }).assets;
  const ms = (re: RegExp) => p.milestones.find((m) => re.test(m.label) && /final/i.test(m.label)) ?? p.milestones.find((m) => re.test(m.label)) ?? null;
  const tm = ms(ASSET_RE.trailer);
  if (Array.isArray(tags)) {   // presentation: exactly the assets the active presentation set shows, nothing inferred
    if (tags.includes('trailer')) out.push({ key: 'trailer', kind: 'trailer', label: tm && /final/i.test(tm.label) ? 'Final trailer' : 'Trailer', source: 'presentation set', milestone: tm?.label ?? null });
    if (tags.includes('magazine')) out.push({ key: 'magazine', kind: 'magazine', label: 'Magazine', source: 'presentation set', milestone: ms(ASSET_RE.magazine)?.label ?? null });
    if (tags.includes('soundtrack')) out.push({ key: 'soundtrack', kind: 'soundtrack', label: 'Soundtrack', source: 'presentation set', milestone: ms(ASSET_RE.soundtrack)?.label ?? null });
    if (!out.length) out.push({ key: 'production', kind: 'production', label: p.kind || 'Production', source: 'presentation set', milestone: null });
    return out;
  }
  if (ws?.reg) {
    for (const a of ws.reg.assets ?? []) {
      const kind = REG_KIND[a.kind] ?? 'document';
      out.push({ key: a.id, kind, label: a.title || LABEL[kind], source: `asset registry${a.checked ? ` · checked: ${a.checked}` : ''}`, milestone: null, reg: a });
    }
    if (!out.length) out.push({ key: 'production', kind: 'production', label: p.kind || 'Production', source: 'asset registry (no assets listed)', milestone: null });
    return out;
  }
  if (ws?.sound?.versions.length) out.push({ key: 'trailer', kind: 'trailer', label: 'Final trailer', source: `score workbench · ${ws.sound.versions.length} versions`, milestone: tm?.label ?? null });
  else if (tm || has(/trailer/i, p.kind)) out.push({ key: 'trailer', kind: 'trailer', label: tm && /final/i.test(tm.label) ? 'Final trailer' : 'Trailer', source: tm ? `milestone · ${tm.label}` : `production kind · ${p.kind}`, milestone: tm?.label ?? null });
  const mm = ms(ASSET_RE.magazine);
  if (mm) out.push({ key: 'magazine', kind: 'magazine', label: 'Magazine', source: `milestone · ${mm.label}`, milestone: mm.label });
  if (!out.length) out.push({ key: 'production', kind: 'production', label: p.kind || 'Production', source: 'production record', milestone: null });
  return out;
}

const ET = (iso?: string | null, withDay = true) =>
  iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...(withDay ? { month: 'short', day: 'numeric' } : {}), hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' ET' : NO_RECORD;
/** "1:04", "64", "64s" or a number → seconds (null when unreadable); the same reading Helix's Mission Control tools use. */
export function atSeconds(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  const s = String(v ?? '').trim();
  const m = /^(\d{1,2}):(\d{2})(?:\.(\d))?$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 10 : 0);
  const n = /^(\d+(?:\.\d+)?)\s*s?$/.exec(s);
  return n ? Number(n[1]) : null;
}
export const clock = (s?: number | null) => (s == null ? NO_RECORD : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
const num = (v: number | null | undefined, unit: string) => (v == null ? NO_RECORD : `${v.toFixed(1).replace('-', '−')} ${unit}`);

export type Fact = { k: string; v: string; tone?: 'warn' | 'soft' };
export type WinView = {
  id: WindowId; name: string; glyph: string; accent: string; tag: string;
  facts: Fact[];
  /** the window's one action: expand in place, or a route */
  action: { label: string; href?: string; external?: boolean };
  /** what Helix reads from the screen */
  helixFacts: string;
  spine?: Milestone['status'][];
  constellation?: { id: DeptId; name: string; color: string; weight: number }[];
  edges?: { a: DeptId; b: DeptId; n: number }[];
  handoffs?: { at: string; text: string }[];
  versions?: WsVersion[];
  peaks?: number[] | null;
  takes?: WsTake[];
  milestones?: { label: string; status: Milestone['status']; at: string | null; gate: string | null; evidence: number; related: boolean }[];
};
export type HeroView = {
  kind: AssetKind; title: string;
  image: string | null;
  /** the latest version line (id · built time) */
  latest: string;
  meta: Fact[];
  /** an in-page player source (audio/video) when one exists */
  media: { type: 'audio' | 'video'; src: string; label: string }[];
  /** where the asset plays when it isn't in this page */
  link: { href: string; label: string } | null;
  note: string;
};
export type StripMark = { label: string; at: string | null; status: Milestone['status'] | 'version'; x: number };
export type WorkstationView = {
  slug: string; production: string; client: string; asset: Asset; assets: Asset[]; present: boolean;
  state: Fact[];
  hero: HeroView;
  windows: WinView[];
  strip: { marks: StripMark[]; from: string | null; gated: number; evidence: number; total: number };
  orders: { label: string; state: string }[];
  /** presentation only (vision v0.2 board 9, "Behind the veil"): why Genovus Just Knows, each step backed by the projection */
  veil: { step: string; line: string; proof: string }[];
  /** staff only, from the asset + tool registry: where the work lives and which console tools this production uses */
  links: { kind: string; label: string; href: string; client: boolean; note?: string }[];
  tools: { id: string; label: string; href: string | null; external: boolean; internal: boolean; use: string }[];
  people: { role: string; name: string; note?: string }[];
  summary: string | null;
};

const nextGate = (p: MProject) => p.milestones.find((m) => m.status !== 'evidence') ?? null;
const lastEvidence = (p: MProject) => p.milestones.filter((m) => m.status === 'evidence' && m.last_at).sort((a, b) => (b.last_at ?? '').localeCompare(a.last_at ?? ''))[0] ?? null;

/** Build the whole workstation for one production + asset. `ws` must be null in presentation (the route withholds it). */
export function buildWorkstation(input: { p: MProject; m: MissionState; ws: WsPayload | null; asset?: AssetKind | string | null; present: boolean; now?: number }): WorkstationView {
  const { p, m, present } = input;
  const now = input.now ?? Date.now();
  const ws = present ? null : input.ws;   // fail closed: never read the staff payload on a shared screen
  const assets = assetsFor(p, ws);
  const asset = assets.find((a) => a.key === input.asset) ?? assets.find((a) => a.kind === input.asset) ?? assets[0];
  const reg = present ? null : ws?.reg ?? null;
  const sound = ws?.sound ?? null;
  const latestV = sound ? sound.versions.find((v) => v.id === sound.selected) ?? [...sound.versions].sort((a, b) => (b.built_at ?? '').localeCompare(a.built_at ?? ''))[0] ?? null : null;
  const orders = m.orders.filter((o) => o.project === p.slug && !['cancelled', 'declined'].includes(o.state));
  const live = orders.filter((o) => ['running', 'queued', 'stale', 'draft'].includes(o.state));
  // the journal reaches a presentation only when the operator turned the internal "journal" category on
  const asks = internalOn(m, present, 'journal') ? (m.journal?.open_asks ?? []).filter((a) => a.project === p.slug) : [];
  const gate = nextGate(p);
  const lastEv = lastEvidence(p);
  const done = p.milestones.filter((x) => x.status === 'evidence').length;
  // presentation: field groups render only when the active presentation set turns them on (the server already removed
  // the data; these guards keep the screen from drawing empty labels or zero counts in their place)
  const shows = (g: FieldGroup) => presentShows(m, present, g);
  const showMs = shows('milestones') && p.milestones.length > 0, showGate = showMs && shows('next_gate'), showVer = shows('versions') && p.versions != null;
  const showHand = shows('handoffs');

  // ---- state line: stage · next gate · waiting on · owner ----
  const ownerOrder = live.find((o) => o.state === 'running') ?? live[0] ?? null;
  const ownerWorker = ownerOrder?.attempts[ownerOrder.attempts.length - 1]?.worker ?? null;
  const state: Fact[] = [
    { k: 'Stage', v: p.stage ?? NO_RECORD },
  ];
  if (!present || showGate) state.push({ k: 'Next gate', v: gate ? `${gate.label}${gate.gate ? ` (${/^(after|before|waiting)\b/i.test(gate.gate) ? gate.gate : `waiting on ${gate.gate}`})` : ''}` : p.milestones.length ? 'All milestones evidenced' : NO_RECORD });
  if (!present || internalOn(m, present, 'journal')) {
    state.push({ k: 'Waiting on', v: asks.length ? `${asks[0].title}${asks.length > 1 ? ` (+${asks.length - 1} more)` : ''}` : 'nothing recorded', tone: asks.length ? 'warn' : undefined });
  }
  if (!present || internalOn(m, present, 'plumbing')) {
    state.push({ k: 'Owner', v: ownerOrder ? `${ownerWorker ?? 'unclaimed'} · ${ownerOrder.title ?? ownerOrder.order}` : 'no live order' });
  } else {
    state.push({ k: 'Work in motion', v: live.length ? `${live.length} order${live.length > 1 ? 's' : ''} live` : 'no live order' });
  }

  // ---- hero ----
  const image = present ? (p.visual === true ? `/api/console/thumb/${encodeURIComponent(p.slug)}` : null) : `/api/console/thumb/${encodeURIComponent(p.slug)}`;
  // In presentation the thumb route is staff-auth'd but the projection decides: only approved (`visual`) art may load.
  const hero: HeroView = { kind: asset.kind, title: asset.label, image, latest: NO_RECORD, meta: [], media: [], link: null, note: '' };
  if (asset.reg) {
    const r = asset.reg;
    hero.latest = [r.version, r.status].filter(Boolean).join(' · ') || NO_RECORD;
    const last = (r.delivered ?? []).slice(-1)[0];
    hero.meta = [
      { k: 'Status', v: r.status ?? NO_RECORD },
      ...(r.files ? [{ k: 'Files', v: String(r.files) }] : []),
      ...(last ? [{ k: 'Delivered', v: `${last.to}${last.at ? ` · ${/T/.test(last.at) ? ET(last.at) : last.at}` : ''}${last.files ? ` · ${last.files} files` : ''}` }] : []),
      ...(r.locations ?? []).slice(0, 3).map((l) => ({ k: l.kind === 'drive' ? 'Drive' : l.kind === 'local' ? 'On the studio PC' : 'Stored', v: l.kind === 'drive' ? l.label : `${l.label}${l.path ? ` · ${l.path.split('/').slice(-2).join('/')}` : ''}`, tone: 'soft' as const })),
      { k: 'Client sees it', v: ws?.client ? (ws.client.visible.includes(r.id) ? 'yes · client-ready' : 'no') : r.client_ready ? 'yes · client-ready (registry)' : r.internal ? `no · internal (${r.internal_why ?? 'staff only'})` : 'no' },
    ];
    const href = r.plays_in ? linkHref(r.plays_in) : null;
    hero.link = href ? { href, label: `Play in the ${r.plays_in!.label} ↗` } : null;
    if (r.kind === 'soundtrack') hero.media = (ws?.takes ?? []).filter((t) => t.audio).map((t) => ({ type: 'audio' as const, src: t.audio!, label: `${t.track ?? t.title} · ${t.take ?? t.id}` }));
    // the registry's own review copy (private Blob under missioncontrol/media/<slug>/) plays in the hero; staff only
    const own = !present && r.media ? wsMediaSrc(p.slug, r) : null;
    if (own && !hero.media.length) hero.media = [{ type: r.media!.type, src: own, label: `${r.title}${r.version ? ` · ${r.version}` : ''}` }];
    hero.note = r.detail ?? (own ? `Review copy plays here${href ? `; the full master plays in the ${r.plays_in!.label}` : ''}.` : href ? `Plays in the ${r.plays_in!.label}.` : 'No playable copy is on record for this console yet.');
  } else if (asset.kind === 'trailer') {
    hero.latest = latestV ? `${latestV.id} · ${ET(latestV.built_at)}` : present ? (showVer && p.versions ? `${p.versions} versions on record` : 'in production') : p.latest_version ?? NO_RECORD;
    if (latestV) hero.meta = [
      { k: 'Running time', v: clock(latestV.duration_s) },
      { k: 'Loudness', v: latestV.lufs == null ? NO_RECORD : `${num(latestV.lufs, 'LUFS')} · ${num(latestV.tp, 'dBTP')}` },
      { k: 'Output', v: latestV.output_sha ? `sha ${latestV.output_sha.slice(0, 8)}…` : NO_RECORD },
    ];
    hero.link = !present && ws?.room ? { href: ws.room, label: 'Play in the client room ↗' } : null;
    hero.note = present ? 'The cut plays in the client’s private room; this screen shows its structure and status.' : ws?.room ? 'The trailer plays in the client room on motion.genovus.io (access-code gated); no in-page copy is on record.' : 'No playable copy is on record for this console yet.';
  } else if (asset.kind === 'magazine') {
    const mm = p.milestones.find((x) => x.label === asset.milestone) ?? null;
    hero.latest = mm ? `${mm.label} · ${mm.status === 'evidence' ? `${mm.evidence_count} records · ${ET(mm.last_at)}` : mm.status}` : present ? 'in production' : NO_RECORD;
    hero.meta = mm && !present ? [{ k: 'Evidence', v: `${mm.evidence_count} records` }, { k: 'Last', v: ET(mm.last_at) }] : [];
    hero.link = !present && (ws?.magazine || ws?.room) ? { href: ws.magazine ?? ws.room!, label: ws.magazine ? 'Open the magazine ↗' : 'Open the client room ↗' } : null;
    hero.note = present ? 'The magazine lives in the client’s private room.' : ws?.magazine ? 'The magazine spread lives on motion.genovus.io (password gated).' : 'No magazine address is on record; the client room link is the nearest record.';
  } else if (asset.kind === 'soundtrack') {
    const takes = ws?.takes ?? [];
    hero.latest = ws?.album ? `${ws.album} · ${takes.length} takes` : `${takes.length} takes`;
    hero.media = takes.filter((t) => t.audio).map((t) => ({ type: 'audio' as const, src: t.audio!, label: `${t.track ?? t.title} · ${t.take ?? t.id}` }));
    const total = takes.reduce((a, t) => a + (t.duration_s ?? 0), 0);
    hero.meta = [{ k: 'Takes', v: String(takes.length) }, { k: 'Running time', v: total ? clock(total) : NO_RECORD }];
    hero.link = !present && takes.find((t) => t.listen)?.listen ? { href: takes.find((t) => t.listen)!.listen!, label: 'Listening Room ↗' } : null;
    hero.note = 'Takes stream from private storage to staff only; nothing here is released to the client.';
  } else {
    hero.latest = present ? (showVer && p.versions ? `${p.versions} versions on record` : 'in production') : p.latest_version ?? NO_RECORD;
    hero.note = 'No asset record (trailer, magazine or soundtrack) exists for this production yet.';
  }

  // ---- windows ----
  const kw = (ASSET_RE as Record<string, RegExp>)[asset.kind] ?? null;
  const eng: WinView = {
    id: 'engineering', name: WINDOW_NAME.engineering, glyph: WINDOW_GLYPH.engineering, accent: WINDOW_ACCENT.engineering,
    tag: p.milestones.length ? `${done} / ${p.milestones.length}` : present ? '' : NO_RECORD,
    spine: p.milestones.map((x) => x.status),
    facts: present && !showMs ? [{ k: 'Plan vs build', v: 'Tracked milestone by milestone', tone: 'soft' }] : [
      ...(!present || showGate ? [{ k: 'Next gate', v: gate ? gate.label : p.milestones.length ? 'none open' : NO_RECORD }] : []),
      { k: 'Last evidence', v: lastEv ? `${lastEv.label} · ${ET(lastEv.last_at)}` : NO_RECORD, tone: 'soft' as const },
    ],
    action: { label: 'Open plan vs build' },
    milestones: p.milestones.map((x) => ({ label: x.label, status: x.status, at: x.last_at, gate: x.gate ?? null, evidence: x.evidence_count, related: !!kw && kw.test(x.label) })),
    helixFacts: present && !showMs ? 'milestones not shown in this presentation' : `${done} of ${p.milestones.length} milestones with evidence;${!present || showGate ? ` next gate ${gate?.label ?? 'none'};` : ''} last evidence ${lastEv?.label ?? 'none'}`,
  };
  if (present && !showGate) eng.milestones = eng.milestones?.map((x) => ({ ...x, gate: null }));

  const soundWin: WinView = present
    ? { id: 'sound', name: WINDOW_NAME.sound, glyph: WINDOW_GLYPH.sound, accent: WINDOW_ACCENT.sound, tag: 'private', facts: [{ k: 'Scoring session', v: 'Stays private on a shared screen', tone: 'soft' }], action: { label: 'Private in presentation' }, helixFacts: 'private in presentation mode' }
    : asset.kind === 'soundtrack'
      ? {
          id: 'sound', name: WINDOW_NAME.sound, glyph: WINDOW_GLYPH.sound, accent: WINDOW_ACCENT.sound, tag: `${ws?.takes.length ?? 0} takes`,
          takes: ws?.takes ?? [],
          facts: [
            { k: 'Album', v: ws?.album ?? NO_RECORD },
            { k: 'Rendered', v: ws?.takes.length ? `${ws.takes.filter((t) => t.status === 'rendered').length} of ${ws.takes.length}` : NO_RECORD },
            { k: 'Blind CSI', v: 'awaiting listen · no record yet', tone: 'warn' },
          ],
          action: { label: 'Open Sound Suite ↗', href: `/console/enterprise/sound?p=${encodeURIComponent(p.slug)}` },
          helixFacts: `${ws?.takes.length ?? 0} Sonic Forge takes; album ${ws?.album ?? 'none on record'}`,
        }
      : {
          id: 'sound', name: WINDOW_NAME.sound, glyph: WINDOW_GLYPH.sound, accent: WINDOW_ACCENT.sound,
          tag: latestV ? (latestV.csi == null ? 'listen' : `CSI ${latestV.csi}`) : NO_RECORD,
          versions: sound?.versions ? [...sound.versions].sort((a, b) => (b.built_at ?? '').localeCompare(a.built_at ?? '')) : [],
          peaks: sound?.peaks ?? null,
          facts: latestV ? [
            { k: 'Latest score', v: `${latestV.id} · ${ET(latestV.built_at)}` },
            { k: 'Lint', v: `${num(latestV.lufs, 'LUFS')} · ${num(latestV.tp, 'dBTP')} · ${latestV.findings ?? NO_RECORD} flag${latestV.findings === 1 ? '' : 's'} for a human ear` },
            { k: 'Blind CSI', v: latestV.csi == null ? 'awaiting listen · no record yet' : String(latestV.csi), tone: latestV.csi == null ? 'warn' : undefined },
          ] : [{ k: 'Score', v: NO_RECORD, tone: 'soft' }],
          action: { label: 'Open Sound Suite ↗', href: `/console/enterprise/sound?p=${encodeURIComponent(p.slug)}${latestV ? `&v=${encodeURIComponent(latestV.id)}` : ''}` },
          helixFacts: latestV ? `latest score ${latestV.id}, ${latestV.lufs ?? 'n/a'} LUFS, ${latestV.tp ?? 'n/a'} dBTP, ${latestV.findings ?? 'n/a'} lint flags, blind CSI ${latestV.csi ?? 'not scored yet'}; ${sound!.versions.length} score versions` : 'no score record',
        };

  const brain = computeBrain(m, now);
  const node = brain.projects.find((x) => x.p.slug === p.slug);
  const allHand = brain.handoffs.filter((h) => h.project === p.slug);
  const hand = allHand.slice(-4).reverse();
  const edgeMap = new Map<string, { a: DeptId; b: DeptId; n: number }>();
  for (const h of allHand) { const [a, b] = [h.from, h.to].sort() as [DeptId, DeptId]; const e = edgeMap.get(`${a}|${b}`) ?? { a, b, n: 0 }; e.n++; edgeMap.set(`${a}|${b}`, e); }
  const agents: WinView = present && !showHand ? {
    id: 'agents', name: WINDOW_NAME.agents, glyph: WINDOW_GLYPH.agents, accent: WINDOW_ACCENT.agents, tag: '',
    constellation: [], edges: [], handoffs: [],
    facts: [{ k: 'Departments', v: 'Work in parallel; every step leaves evidence', tone: 'soft' }],
    action: { label: 'Open in Agent Universe', href: `/console/enterprise/agents` },
    helixFacts: 'department and handoff stats not shown in this presentation',
  } : {
    id: 'agents', name: WINDOW_NAME.agents, glyph: WINDOW_GLYPH.agents, accent: WINDOW_ACCENT.agents,
    tag: node?.weights.length ? `${node.weights.length} dept${node.weights.length > 1 ? 's' : ''}` : NO_RECORD,
    constellation: (node?.weights ?? []).slice(0, 5).map(([id, n]) => ({ id, name: deptById(id)!.name, color: deptById(id)!.color, weight: n })),
    edges: [...edgeMap.values()],
    handoffs: hand.map((h) => ({ at: h.at, text: `${deptById(h.from)!.name} → ${deptById(h.to)!.name}${present ? '' : ` · ${h.title}`}` })),
    facts: [{ k: 'Recent handoffs', v: hand.length ? String(hand.length) : NO_RECORD, tone: hand.length ? undefined : 'soft' }],
    action: { label: 'Open in Agent Universe', href: `/console/enterprise/agents` },
    helixFacts: `${node?.weights.map(([id, n]) => `${deptById(id)!.name} ${n}`).join(', ') || 'no departments on record'}; ${hand.length} recent handoffs`,
  };

  const published = m.feed.filter((f) => f.project === p.slug && f.kind === 'version.published').sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
  const client: WinView = present
    ? { id: 'client', name: `${WINDOW_NAME.client} · ${p.client}`, glyph: WINDOW_GLYPH.client, accent: WINDOW_ACCENT.client, tag: 'private room', facts: [{ k: 'What the client sees', v: 'Their own private, access-gated room', tone: 'soft' }, ...(showVer ? [{ k: 'Versions on record', v: String(p.versions) }] : [])], action: { label: 'Private in presentation' }, helixFacts: 'the client works in their own private room' }
    : {
        id: 'client', name: `${WINDOW_NAME.client} · ${p.client}`, glyph: WINDOW_GLYPH.client, accent: WINDOW_ACCENT.client, tag: 'client room',
        facts: [
          { k: 'What the client sees now', v: p.latest_version ?? NO_RECORD },
          { k: 'Last published', v: published ? ET(published.at) : NO_RECORD },
          { k: 'Unread notes', v: NO_RECORD, tone: 'soft' },
          { k: 'Last visit', v: NO_RECORD, tone: 'soft' },
        ],
        action: ws?.room ? { label: 'Open client room ↗', href: ws.room, external: true } : { label: 'No client room on record' },
        helixFacts: `client sees ${p.latest_version ?? 'nothing on record'}; last published ${published ? ET(published.at) : 'never'}; unread notes and last visit have no record yet`,
      };

  if (reg) {   // the registry says what the client sees, where, and what is waiting
    const reach = (reg.links ?? []).filter((l) => l.client && linkHref(l));
    const room = (reg.links ?? []).find((l) => l.kind === 'client_room' && linkHref(l)) ?? reach[0] ?? null;
    const sees = (reg.assets ?? []).filter((a) => (ws?.client ? ws.client.visible.includes(a.id) : a.client_ready === true));
    client.tag = room ? 'client room' : 'no room on record';
    client.facts = [
      { k: 'What the client sees now', v: sees.length ? sees.map((a) => `${a.title}${a.version ? ` (${a.version})` : ''}`).join(' · ') : 'nothing marked client-ready' },
      { k: 'Client reaches it at', v: reach.length ? reach.map((l) => l.label).join(' · ') : NO_RECORD },
      { k: 'Unread notes', v: ws?.client ? String(ws.client.unread) : NO_RECORD, tone: ws?.client?.unread ? 'warn' : 'soft' },
      { k: 'Last visit', v: ws?.client?.last_visit ? ET(ws.client.last_visit) : NO_RECORD, tone: 'soft' },
    ];
    client.action = room ? { label: `Open ${room.label} ↗`, href: linkHref(room)!, external: /^https:/.test(linkHref(room)!) } : { label: 'No client room on record' };
    client.helixFacts = `client sees ${sees.map((a) => a.title).join(', ') || 'nothing marked client-ready'}; reaches it at ${reach.map((l) => l.label).join(', ') || 'no room on record'}; unread notes ${ws?.client?.unread ?? 'no record'}; last visit ${ws?.client?.last_visit ?? 'no record'}`;
  }
  const byId: Record<WindowId, WinView> = { engineering: eng, sound: soundWin, agents, client };
  // A production shows the Sound window only when it uses the Sound Suite (or the asset is a soundtrack): tools differ per title.
  const usesSound = !reg || (reg.tools ?? []).some((t) => t.id === 'sound') || asset.kind === 'soundtrack' || !!sound;
  const windows = WINDOW_ORDER[asset.kind].filter((id) => windowShown(m, present, id) && (id !== 'sound' || usesSound)).map((id) => byId[id]);   // presentation: hidden windows are not drawn

  // ---- strip: milestones placed by their evidence time, gated ones at the end; score builds as version ticks ----
  const times = [...p.milestones.map((x) => x.last_at), ...(sound?.versions.map((v) => v.built_at) ?? [])].filter((t): t is string => !!t).map(Date.parse);
  const t0 = times.length ? Math.min(...times) : now, t1 = Math.max(now, ...times);
  const x = (iso: string | null) => (iso ? ((Date.parse(iso) - t0) / Math.max(1, t1 - t0)) * 92 : 96);
  const marks: StripMark[] = [
    ...p.milestones.map((ms) => ({ label: ms.label, at: ms.last_at, status: ms.status, x: ms.status === 'evidence' ? x(ms.last_at) : 96 + Math.min(3, p.milestones.filter((y) => y.status !== 'evidence').indexOf(ms)) })),
    ...(sound?.versions ?? []).map((v) => ({ label: v.id, at: v.built_at, status: 'version' as const, x: x(v.built_at) })),
  ];

  // each proof appears only when its field group is shown; otherwise the step reads as a plain line (no count, no placeholder)
  const veil = present ? [
    { step: 'One record for every asset', line: `${assets.map((a) => a.label).join(', ')}: each carries its whole history.`, proof: showVer && p.versions ? `${p.versions} versions on record` : '' },
    { step: 'The rooms work on it', line: 'Departments work in parallel; every step leaves evidence behind.', proof: showHand && node?.weights.length ? `${node.weights.length} departments · ${allHand.length} handoffs recorded` : '' },
    { step: 'Gates before anything ships', line: showGate && gate ? `Next gate: ${gate.label}.` : 'Nothing ships before its gate is evidenced.', proof: showMs ? `${done} of ${p.milestones.length} milestones with evidence` : '' },
    { step: 'Helix knows it', line: 'Helix reads the same record, so it brings up the right cut, score and note.', proof: 'acts only with a signed yes' },
    { step: 'You see it in your Creative Studio', line: 'Watch, comment and request in a private room; your Helix knows only your productions.', proof: `${live.length ? `${live.length} order${live.length > 1 ? 's' : ''} in motion now` : 'nothing in motion right now'}` },
  ] : [];

  return {
    veil,
    links: reg ? [
      ...(reg.links ?? []).map((l) => ({ kind: l.kind, label: l.label, href: linkHref(l), client: l.client === true, note: l.note })).filter((l): l is { kind: string; label: string; href: string; client: boolean; note: string | undefined } => !!l.href),
      ...(ws?.account?.drive ?? []).map((d) => ({ kind: 'drive', label: d.label, href: linkHref({ drive_id: d.id })!, client: d.client === true, note: undefined })),
    ] : [],
    tools: reg ? (reg.tools ?? []).map((t) => ({ id: t.id, label: t.label, href: t.href ? linkHref({ href: t.href }) : null, external: t.external === true, internal: t.internal === true, use: t.use ?? '' })) : [],
    people: reg ? reg.people ?? [] : [],
    summary: reg?.summary ?? null,
    slug: p.slug, production: p.title, client: p.client, asset, assets, present, state, hero, windows,
    strip: { marks, from: times.length ? new Date(t0).toISOString() : null, gated: p.milestones.filter((y) => y.status === 'gated').length, evidence: done, total: p.milestones.length },
    orders: live.map((o) => ({ label: present && !internalOn(m, present, 'plumbing') ? o.title ?? 'Production order' : `${o.order}${o.title ? ` · ${o.title}` : ''}`, state: o.state })),
  };
}

/** Words → a production (by slug, title words), the same tolerance Helix's Mission Control tools use. */
export function resolveProduction(projects: { slug: string; title: string }[], raw: unknown): { slug: string; title: string } | { error: string; choices: string[] } {
  const norm = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const w = norm(String(raw ?? ''));
  if (!w) return { error: 'Which production?', choices: projects.map((p) => p.title) };
  const exact = projects.find((p) => p.slug === w || norm(p.title) === w);
  if (exact) return exact;
  const hits = projects.filter((p) => norm(`${p.slug} ${p.title}`).includes(w) || w.split(' ').every((t) => norm(`${p.slug} ${p.title}`).includes(t)));
  if (hits.length === 1) return hits[0];
  return { error: hits.length ? `“${raw}” matches more than one production.` : `No production called “${raw}”.`, choices: (hits.length ? hits : projects).map((p) => p.title) };
}

/** Words → an asset kind ("final trailer", "the magazine", "soundtrack", "score" means the trailer's score window). */
export function resolveAsset(raw: unknown): AssetKind | null {
  const s = String(raw ?? '').toLowerCase();
  if (/deliver|package|prores|overlay/.test(s)) return 'delivery';
  if (/final cut|credits|cut|film/.test(s)) return 'cut';
  if (/audit|document|report/.test(s)) return 'document';
  if (/magazine|spread|one.?sheet/.test(s)) return 'magazine';
  if (/soundtrack|album|takes?\b|tracks?\b/.test(s)) return 'soundtrack';
  if (/trailer|cut|score/.test(s)) return 'trailer';
  return null;
}
export function resolveWindow(raw: unknown): WindowId | null {
  const s = String(raw ?? '').toLowerCase();
  if (/sound|score|music|mix|csi|lint/.test(s)) return 'sound';
  if (/engineer|chamber|milestone|plan|gate|build/.test(s)) return 'engineering';
  if (/agent|universe|department|handoff|team/.test(s)) return 'agents';
  if (/client|customer|what .* sees|room/.test(s)) return 'client';
  return null;
}

/** Strings that must never appear in a presentation workstation (used by the leak check and as a last-line guard). */
export function presentLeaks(view: WorkstationView, staff: { workers: string[]; orderIds: string[]; journal: string[]; notes: string[]; links: string[] }): string[] {
  const t = JSON.stringify(view);
  const hits: string[] = [];
  for (const [kind, xs] of Object.entries(staff)) for (const x of xs) if (x && x.length > 3 && t.includes(x)) hits.push(`${kind}: ${x}`);
  if (/\$\s?\d|usd|gpu_/i.test(t)) hits.push('cost');
  if (/\/api\/console\/(workstation|sonicforge)/.test(t)) hits.push('staff route');
  return hits;
}
