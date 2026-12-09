// Presentation sets: what a shared screen may show, chosen by the operator per presentation.
// A set lists the productions to show, and for each one the asset tags to show (trailer, magazine, soundtrack, ...),
// plus the sensitive field groups that may appear at all (version counts, next-gate text, department/handoff stats,
// milestones). Everything not listed is hidden: a new set starts empty, an untagged item is hidden, and with no active
// set the presentation shows no production at all.
// The filter runs on the SERVER over the presentation projection (showcase.json), so hidden data never reaches the
// browser. It only removes: aliasing is applied upstream, so a set can hide anything but can never reveal a real name
// that was not approved (an unapproved production stays "Production B" even when it is shown).
// Pure (no I/O), never mutates its input (the snapshot is cached and shared between requests).
import type { FeedItem, MOrder, MProject, MissionState, Milestone } from './mission.ts';

export const FIELD_GROUPS = ['versions', 'next_gate', 'handoffs', 'milestones'] as const;
export type FieldGroup = (typeof FIELD_GROUPS)[number];
export const FIELD_LABEL: Record<FieldGroup, string> = {
  versions: 'Version counts', next_gate: 'Next gate text', handoffs: 'Department and handoff stats', milestones: 'Milestones',
};
/** Asset tags the private publisher may emit (unknown tags still work; they show under their own key). */
export const ASSET_LABEL: Record<string, string> = {
  trailer: 'Trailer', magazine: 'Living magazine', soundtrack: 'Soundtrack', teaser: 'Teaser', socials: 'Social cuts',
  'character-trailers': 'Character trailers', 'review-room': 'Review room', evidence: 'Evidence package', direction: 'Direction',
  other: 'Other work',
};

export type SetProduction = { assets: string[] };
export type PresentSet = { id: string; name: string; productions: Record<string, SetProduction>; fields: FieldGroup[]; updated_at?: string };
export type PresentSetsDoc = { schema: 'present.sets/1'; rev: number; active: string | null; sets: PresentSet[] };
/** staff-only (state.json `present` per production): how a production appears on a shared screen */
export type PresentEntry = { slug: string; alias: string | null; approved: boolean; assets: string[]; surprise: string[] };
export type PresentMap = Record<string, PresentEntry>;
/** what the presentation payload says about the set applied to it (no production names) */
export type AppliedSet = { name: string | null; fields: FieldGroup[]; rev: number };

export const emptyDoc = (): PresentSetsDoc => ({ schema: 'present.sets/1', rev: 0, active: null, sets: [] });
export const newSet = (id: string, name: string): PresentSet => ({ id, name, productions: {}, fields: [] });

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;
const TAG = /^[a-z][a-z0-9-]{0,30}$/;

/** Validate a document from the browser. Returns null when it is not a well-formed sets document. */
export function cleanDoc(x: unknown): PresentSetsDoc | null {
  if (!x || typeof x !== 'object') return null;
  const d = x as Partial<PresentSetsDoc>;
  if (!Array.isArray(d.sets) || d.sets.length > 40) return null;
  const sets: PresentSet[] = [];
  for (const s of d.sets) {
    if (!s || typeof s.id !== 'string' || !ID.test(s.id) || typeof s.name !== 'string') return null;
    const name = s.name.replace(/[^\w .,&'()+-]/g, '').trim().slice(0, 60);
    if (!name || sets.some((o) => o.id === s.id)) return null;
    const productions: Record<string, SetProduction> = {};
    for (const [slug, v] of Object.entries(s.productions ?? {})) {
      if (!SLUG.test(slug) || !v || !Array.isArray(v.assets)) return null;
      productions[slug] = { assets: [...new Set(v.assets.filter((a): a is string => typeof a === 'string' && TAG.test(a)))].slice(0, 30) };
    }
    const fields = [...new Set((Array.isArray(s.fields) ? s.fields : []).filter((f): f is FieldGroup => (FIELD_GROUPS as readonly string[]).includes(f as string)))];
    sets.push({ id: s.id, name, productions, fields, updated_at: typeof s.updated_at === 'string' ? s.updated_at.slice(0, 40) : undefined });
  }
  const active = typeof d.active === 'string' && sets.some((s) => s.id === d.active) ? d.active : null;
  return { schema: 'present.sets/1', rev: Number.isInteger(d.rev) && (d.rev as number) >= 0 ? (d.rev as number) : 0, active, sets };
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

const allowed = (tags: string[] | undefined, ok: Set<string>) => Array.isArray(tags) && tags.length > 0 && tags.every((t) => ok.has(t));

/**
 * Apply a set to the presentation projection. `map` translates the set's real slugs to the projection's (aliased) slugs;
 * a production missing from the map is not shown. Returns a new object; `show` is left untouched.
 */
export function applyPresentSet(show: MissionState, set: PresentSet | null, map: PresentMap, rev = 0): MissionState {
  const fields = new Set<FieldGroup>(set?.fields ?? []);
  const ok = new Map<string, Set<string>>();   // projection slug -> asset tags allowed
  for (const [real, sp] of Object.entries(set?.productions ?? {})) {
    const e = map[real];
    if (e) ok.set(e.slug, new Set(sp.assets.filter((a) => e.assets.includes(a))));
  }
  const keepItem = (project: string, tags: string[] | undefined) => ok.has(project) && allowed(tags, ok.get(project)!);
  const dropDept = <T extends object>(x: T): T => { if (fields.has('handoffs')) return x; const c = { ...x } as T & { dept?: string }; delete c.dept; return c; };

  const projects: MProject[] = show.projects.filter((p) => ok.has(p.slug)).map((p) => {
    const tags = ok.get(p.slug)!;
    const milestones: Milestone[] = !fields.has('milestones') ? [] : p.milestones
      .filter((m) => allowed((m as Milestone & { assets?: string[] }).assets, tags))
      .map((m) => { const c = { ...m }; if (!fields.has('next_gate')) delete c.gate; return c; });
    const c: MProject & { assets?: string[] } = { ...p, milestones, assets: [...tags].sort() };
    if (!fields.has('versions')) { delete (c as Partial<MProject>).versions; delete c.latest_version; }
    delete c.open_orders;
    return c;
  });
  const orders: MOrder[] = show.orders.filter((o) => keepItem(o.project, (o as MOrder & { assets?: string[] }).assets)).map((o) => dropDept({ ...o }));
  const feed: FeedItem[] = show.feed.filter((f) => keepItem(f.project, (f as FeedItem & { assets?: string[] }).assets)).map((f) => dropDept({ ...f }));
  const seqs = feed.map((f) => f.seq ?? 0);
  const totals = {
    events: projects.reduce((a, p) => a + (p.events ?? 0), 0),
    verified: projects.reduce((a, p) => a + (p.levels?.verified ?? 0), 0),
    ...(fields.has('versions') ? { versions: projects.reduce((a, p) => a + (p.versions ?? 0), 0) } : {}),
  } as MissionState['totals'];
  const applied: AppliedSet = { name: set?.name ?? null, fields: [...fields], rev };
  const { refs_index: _r, ...rest } = show;
  void _r;
  return { ...rest, projects, orders, feed, totals, cursor: seqs.length ? Math.max(...seqs) : 0, present_set: applied } as MissionState;
}

/** True when a field group may render. Staff views always render; presentation only when the active set allows it. */
export const presentShows = (m: Pick<MissionState, 'present_set'> | null | undefined, present: boolean, g: FieldGroup) =>
  !present || Boolean(m?.present_set?.fields.includes(g));
