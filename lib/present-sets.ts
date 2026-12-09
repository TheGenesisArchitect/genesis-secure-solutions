// Presentation sets (v2, operator 2026-12-09): the operator presents only to people he has already approved, so a shared
// screen shows EVERYTHING by default (real names, every production, asset and field group) and the operator hides what a
// given meeting should not see, before or during the meeting. Per production he may also switch on "Alias name"
// (shown as Production B / Client A). Internal categories (costs, order/worker plumbing, the session journal, Sovi notes)
// stay hidden unless he turns them on. Secrets are never in any projection, so they can't be turned on at all.
// The filter runs on the SERVER: hidden data is not in the presentation payload. Pure (no I/O), never mutates input.
import type { FeedItem, JournalItem, MOrder, MProject, MissionState, Milestone } from './mission.ts';

export const FIELD_GROUPS = ['versions', 'next_gate', 'handoffs', 'milestones'] as const;
export type FieldGroup = (typeof FIELD_GROUPS)[number];
export const FIELD_LABEL: Record<FieldGroup, string> = {
  versions: 'Version counts', next_gate: 'Next gate text', handoffs: 'Department and handoff stats', milestones: 'Milestones',
};
export const WINDOWS = ['engineering', 'sound', 'agents', 'client'] as const;
export type WindowKey = (typeof WINDOWS)[number];
export const WINDOW_LABEL: Record<WindowKey, string> = { engineering: 'Engineering window', sound: 'Sound window', agents: 'Agents window', client: 'Client window' };
export const INTERNAL = ['costs', 'plumbing', 'journal', 'bridge'] as const;
export type Internal = (typeof INTERNAL)[number];
export const INTERNAL_LABEL: Record<Internal, string> = {
  costs: 'Internal costs (GPU minutes and dollars)', plumbing: 'Order ids and worker plumbing', journal: 'Session journal (decisions, asks)', bridge: 'Sovi / bridge notes',
};
/** Asset tags the private publisher may emit (unknown tags still work; they show under their own key). */
export const ASSET_LABEL: Record<string, string> = {
  trailer: 'Trailer', magazine: 'Living magazine', soundtrack: 'Soundtrack', teaser: 'Teaser', socials: 'Social cuts',
  'character-trailers': 'Character trailers', 'review-room': 'Review room', evidence: 'Evidence package', direction: 'Direction',
  other: 'Other work',
};

export type PresentSet = {
  id: string; name: string;
  /** everything is shown unless listed here */
  hide: { productions: string[]; assets: Record<string, string[]>; fields: FieldGroup[]; windows: WindowKey[] };
  /** productions shown under their alias (real slugs) */
  alias: string[];
  /** internal categories turned ON (default none) */
  internal: Internal[];
  updated_at?: string;
};
export type PresentSetsDoc = { schema: 'present.sets/2'; rev: number; active: string | null; sets: PresentSet[] };
/** staff-only (state.json `present` per production) */
export type PresentEntry = { slug: string; alias: string | null; alias_slug?: string; alias_client?: string | null; approved: boolean; assets: string[]; surprise: string[] };
export type PresentMap = Record<string, PresentEntry>;
type Tagged = { assets?: string[]; mentions?: string[] };
export type Block = { projects: (MProject & { milestones: (Milestone & Tagged & { label_safe?: string; gate_safe?: string | null })[] })[]; orders: (MOrder & Tagged & { title_safe?: string })[]; feed: (FeedItem & Tagged & { dept?: string; text_safe?: string })[]; capacity: MissionState['capacity'] };
export type PresentBlocks = {
  schema: 'present.blocks/1'; named: Block; aliased: Block;
  internal: {
    costs: Record<string, { gpu_minutes: number | null; gpu_usd: number | null; gpu_sessions?: number }>;
    plumbing: Record<string, { project: string; order: string; lane?: string | null; workers: string[]; notes: string[] }>;
    capacity: MissionState['capacity']['workers'];
    journal: JournalItem[];
    bridge: { title: string; kind: string; created_et: string; summary: string }[];
  };
};
/** what the presentation payload says about the set applied to it */
export type AppliedSet = { name: string | null; fields: FieldGroup[]; windows: WindowKey[]; internal: Internal[]; rev: number };

export const emptyDoc = (): PresentSetsDoc => ({ schema: 'present.sets/2', rev: 0, active: null, sets: [] });
export const newSet = (id: string, name: string): PresentSet => ({ id, name, hide: { productions: [], assets: {}, fields: [], windows: [] }, alias: [], internal: [] });

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;
const TAG = /^[a-z][a-z0-9-]{0,30}$/;
const pick = <T extends string>(xs: unknown, ok: readonly T[]): T[] => [...new Set((Array.isArray(xs) ? xs : []).filter((x): x is T => ok.includes(x as T)))];
const slugs = (xs: unknown) => [...new Set((Array.isArray(xs) ? xs : []).filter((x): x is string => typeof x === 'string' && SLUG.test(x)))].slice(0, 60);
export const cleanName = (s: string) => s.replace(/[^\w .,&'()+-]/g, '').trim().slice(0, 60);

/** Validate a document from the browser (or an older one from storage). Null when it is not a sets document. */
export function cleanDoc(x: unknown): PresentSetsDoc | null {
  if (!x || typeof x !== 'object') return null;
  const d = x as Partial<PresentSetsDoc>;
  if (!Array.isArray(d.sets) || d.sets.length > 40) return null;
  const sets: PresentSet[] = [];
  for (const s of d.sets as Partial<PresentSet>[]) {
    if (!s || typeof s.id !== 'string' || !ID.test(s.id) || typeof s.name !== 'string') return null;
    const name = cleanName(s.name);
    if (!name || sets.some((o) => o.id === s.id)) return null;
    const h = (s.hide ?? {}) as Partial<PresentSet['hide']>;
    const assets: Record<string, string[]> = {};
    for (const [slug, v] of Object.entries(h.assets ?? {})) {
      if (!SLUG.test(slug) || !Array.isArray(v)) return null;
      const tags = [...new Set(v.filter((a): a is string => typeof a === 'string' && TAG.test(a)))].slice(0, 30);
      if (tags.length) assets[slug] = tags;
    }
    sets.push({
      id: s.id, name,
      hide: { productions: slugs(h.productions), assets, fields: pick(h.fields, FIELD_GROUPS), windows: pick(h.windows, WINDOWS) },
      alias: slugs(s.alias), internal: pick(s.internal, INTERNAL),
      updated_at: typeof s.updated_at === 'string' ? s.updated_at.slice(0, 40) : undefined,
    });
  }
  const active = typeof d.active === 'string' && sets.some((s) => s.id === d.active) ? d.active : null;
  return { schema: 'present.sets/2', rev: Number.isInteger(d.rev) && (d.rev as number) >= 0 ? (d.rev as number) : 0, active, sets };
}

export const activeSet = (doc: PresentSetsDoc | null): PresentSet | null => (doc?.active ? doc.sets.find((s) => s.id === doc.active) ?? null : null);

/** The staff-only map, read from the staff snapshot's projects. */
export function presentMap(staff: MissionState | null): PresentMap {
  const out: PresentMap = {};
  for (const p of staff?.projects ?? []) {
    const e = (p as MProject & { present?: PresentEntry | null }).present;
    if (e && typeof e.slug === 'string') out[p.slug] = e;
  }
  return out;
}

/**
 * Build the presentation payload. `base` supplies the snapshot envelope (generated_at, contract); `blocks` the named and
 * aliased projections and the internal sections (staff-only, from state.json). With no set, everything is shown
 * (real names) and internal categories stay off. Returns a new object; inputs are untouched.
 */
export function applyPresentSet(base: Pick<MissionState, 'generated_at'> & Partial<MissionState>, blocks: PresentBlocks, set: PresentSet | null, map: PresentMap, rev = 0): MissionState {
  const s = set ?? newSet('default', 'Default');
  const hiddenFields = new Set(s.hide.fields), internal = new Set(s.internal);
  const fields = FIELD_GROUPS.filter((g) => !hiddenFields.has(g));
  const shown = (g: FieldGroup) => !hiddenFields.has(g);
  const hiddenProd = new Set(s.hide.productions), aliased = new Set(s.alias.filter((x) => map[x]?.alias));
  // productions whose real name must not appear anywhere: hidden ones (any client or Genovus) and aliased ones
  const masked = new Set([...hiddenProd, ...aliased]);
  const anyMasked = masked.size > 0;
  const conflict = (m?: string[]) => (m ?? []).some((x) => (x === '*' ? anyMasked : masked.has(x)));

  const projects: MProject[] = [], orders: MOrder[] = [], feed: FeedItem[] = [];
  const shownReal: string[] = [];
  for (const real of Object.keys(map)) {
    if (hiddenProd.has(real)) continue;
    const e = map[real];
    const isAlias = aliased.has(real);
    const src = isAlias ? blocks.aliased : blocks.named;
    const slug = isAlias ? e.alias_slug ?? e.slug : real;
    const proj = src.projects.find((p) => p.slug === slug);
    if (!proj) continue;
    shownReal.push(real);
    const hiddenTags = new Set(s.hide.assets[real] ?? []);
    const visible = (x: Tagged) => !(x.assets ?? []).some((t) => hiddenTags.has(t));
    const milestones: Milestone[] = !shown('milestones') ? [] : proj.milestones.filter(visible).map((m) => {
      const { assets: _a, mentions, label_safe, gate_safe, ...c } = m; void _a;
      const safe = conflict(mentions);
      const out: Milestone = { ...c, label: safe && label_safe ? label_safe : c.label, gate: safe ? gate_safe ?? null : c.gate };
      if (!shown('next_gate')) delete out.gate;
      return out;
    });
    const p: MProject & { assets?: string[] } = { ...proj, milestones, assets: e.assets.filter((t) => !hiddenTags.has(t)) };
    if (isAlias) p.visual = false;
    if (!shown('versions')) { delete (p as Partial<MProject>).versions; delete p.latest_version; }
    delete (p as Partial<MProject>).gpu_minutes;
    if (internal.has('costs') && !isAlias) Object.assign(p, blocks.internal.costs[real] ?? {});
    projects.push(p);
    for (const o of src.orders) {
      if (o.project !== slug || !visible(o)) continue;
      const { assets: _a, mentions, title_safe, ...c } = o; void _a;
      const out: MOrder & { dept?: string } = { ...c, title: conflict(mentions) && title_safe ? title_safe : c.title };
      const pl = !isAlias && internal.has('plumbing') ? blocks.internal.plumbing[o.order] : undefined;
      if (pl) { out.order = pl.order; out.lane = pl.lane ?? undefined; out.attempts = out.attempts.map((a, i) => ({ ...a, worker: pl.workers[i] ?? undefined })); }
      if (!shown('handoffs')) delete out.dept;
      orders.push(out);
    }
    for (const f of src.feed) {
      if (f.project !== slug || !visible(f)) continue;
      const { assets: _a, mentions, text_safe, ...c } = f; void _a;
      const out: FeedItem & { dept?: string } = { ...c, text: conflict(mentions) && text_safe ? text_safe : c.text };
      if (!shown('handoffs')) delete out.dept;
      feed.push(out);
    }
  }
  feed.sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0));
  const named = new Set(shownReal.filter((r) => !aliased.has(r)));
  const out: MissionState = {
    contract_version: base.contract_version, event_schema: base.event_schema, generated_at: base.generated_at, stale_after_s: base.stale_after_s,
    mode: 'presentation', projects, orders, feed,
    cursor: feed.length ? Math.max(...feed.map((f) => f.seq ?? 0)) : 0,
    // worker identities are plumbing: without it, agents are counted, not named
    capacity: internal.has('plumbing') ? { workers: blocks.internal.capacity, parallel_note: blocks.named.capacity.parallel_note }
      : { ...blocks.aliased.capacity, workers: blocks.aliased.capacity.workers.map((w) => (w.kind === 'agent' && /^agent\b/i.test(w.name) ? { ...w, name: 'Agent worker' } : w)) },
    totals: {
      events: projects.reduce((a, p) => a + (p.events ?? 0), 0), verified: projects.reduce((a, p) => a + (p.levels?.verified ?? 0), 0),
      ...(shown('versions') ? { versions: projects.reduce((a, p) => a + (p.versions ?? 0), 0) } : {}),
    },
    present_set: { name: set?.name ?? null, fields, windows: [...s.hide.windows], internal: [...internal], rev },
  };
  // journal: per production, free text, so only for productions shown under their real name
  if (internal.has('journal')) {
    const items = blocks.internal.journal.filter((j) => named.has(j.project));
    out.journal = { open_asks: items.filter((j) => j.kind === 'ask'), recent: items.filter((j) => j.kind !== 'ask') };
  }
  // Sovi notes are global free text (not scoped to a production): included only when nothing is hidden or aliased
  if (internal.has('bridge') && !anyMasked) out.bridge = { sovi: blocks.internal.bridge };
  return out;
}

/** True when a field group may render. Staff views always render; presentation unless the active set hides it. */
export const presentShows = (m: Pick<MissionState, 'present_set'> | null | undefined, present: boolean, g: FieldGroup) =>
  !present || !m?.present_set || m.present_set.fields.includes(g);
/** True when an internal category is on (staff views: always). */
export const internalOn = (m: Pick<MissionState, 'present_set'> | null | undefined, present: boolean, c: Internal) =>
  !present || Boolean(m?.present_set?.internal?.includes(c));
/** True when a workstation window may render in presentation. */
export const windowShown = (m: Pick<MissionState, 'present_set'> | null | undefined, present: boolean, w: string) =>
  !present || !(m?.present_set?.windows ?? []).includes(w as WindowKey);
