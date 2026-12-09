// Sound Suite listening + blind scoring (order SOUND-LISTEN-SCORE): types and the PURE rules shared by the media route,
// the listen/score route, the Sound Suite UI and the tests. No server imports and no production names: the data lives in
// private Blob, produced on the studio PC by mission-control sonic_media.py:
//   missioncontrol/media/<slug>/manifest.json              sonic.media/1: the files the media route may stream
//   missioncontrol/media/<slug>/<version>.m4a|.mp4         AAC 256k audio, 720p H.264 picture+mix
//   missioncontrol/media/<slug>/blind/<set>/<L>.mp4        blind letters under NEUTRAL names (no version mapping anywhere)
//   missioncontrol/blindkey/<slug>/<set>/*.json            the sealed key (+ per-letter level match, blind hashes): never
//                                                          listed in a manifest, read only after a score is submitted
//   missioncontrol/blindscores/<slug>/<set>.json           the human scores, written ONCE by a staff admin
// Shape follows the Client Workspace reuse plan: a manifest item is a playable asset with its files; a later client
// surface filters the same items (internal_control and sealed items are never offered to a client).
import type { PresentMap, PresentSet } from './present-sets.ts';

export const CRITERIA = ['emotional_impact', 'music_progression', 'ear_candy', 'dialogue', 'foley_realism', 'dynamics_silence', 'sonic_identity', 'technical_mixing'] as const;
export type Criterion = (typeof CRITERIA)[number];
/** CSI v1 weights, preserved exactly (csi_rubric.md). Never reweighted. */
export const WEIGHTS: Record<Criterion, number> = { emotional_impact: 20, music_progression: 20, ear_candy: 15, dialogue: 10, foley_realism: 10, dynamics_silence: 10, sonic_identity: 10, technical_mixing: 5 };
export const CRITERION_LABEL: Record<Criterion, string> = {
  emotional_impact: 'Emotional impact', music_progression: 'Music progression', ear_candy: 'Ear candy', dialogue: 'Dialogue',
  foley_realism: 'Foley realism', dynamics_silence: 'Dynamics & silence', sonic_identity: 'Sonic identity', technical_mixing: 'Technical mixing',
};
export const PASS = { overall: 90, each: 8 } as const;
export const DEVICES = ['headphones', 'speakers', 'phone', 'mono'] as const;
export type Device = (typeof DEVICES)[number];

export type MediaFile = { path: string; type: string; codec?: string; bytes?: number | null; sha256?: string | null; duration_s?: number | null; reused?: boolean };
export type MediaItem = {
  id: string; kind: 'version'; group: string; label: string; duration_s: number | null; gain_db: number | null; gain_ref: string | null;
  sealed_by: string | null; internal_control: boolean; files: { audio?: MediaFile; video?: MediaFile };
};
export type MediaTake = { id: string; kind: 'take'; group: string; title: string | null; take: string | null; duration_s: number | null; lufs: number | null; tp: number | null; gain_db: number | null; gain_ref: string; src: string; bytes?: number; sha256?: string };
export type BlindSet = {
  set_id: string; title: string; letters: string[]; duration_s: number | null; files: Record<string, { path: string; type: string }>;
  level_match: { target_I_LUFS: number | null; spread_LU: number | null; tolerance_LU: number | null; same_picture_stream?: boolean | null; note: string };
  rubric: { name: string; criteria: string[]; weights: Record<string, number>; formula: string; pass: { overall: number; each: number }; na: string[]; na_policy?: string | null };
  hard_gates: string[]; sealed_members: string[];
};
export type MediaManifest = { schema: 'sonic.media/1'; production: string; generated_at: string; tenant_id: string; reference_version: string | null; items: MediaItem[]; takes: MediaTake[]; blind: BlindSet[] };

export type LetterScore = {
  scores: Record<Criterion, number>; notes: Partial<Record<Criterion, string>>; timecoded_notes: { at: string; note: string }[];
  listened_on: Record<Device, boolean | null>;
};
export type Submission = {
  schema: 'sonic.blindscores/1'; production: string; set_id: string; submitted_at: string; reviewer: { id: string; name: string; role: string };
  rubric: 'CSI v1'; weights: Record<Criterion, number>; letters: Record<string, LetterScore & { index: number; pass: boolean; below: Criterion[] }>;
};

export const SLUG = /^[a-z0-9][a-z0-9-]{2,39}$/;
export const SET_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** a manifest-relative media path: version files or blind/<set>/<L>.mp4; no dots-only segments, no traversal */
export const FILE = /^(?:[A-Za-z0-9][A-Za-z0-9._-]{0,60}\.(?:m4a|mp4)|blind\/[a-z0-9][a-z0-9-]{1,39}\/[A-Z]\.mp4)$/;
export const TENANT = 'genovus';
export const mediaKey = (slug: string, file: string) => `missioncontrol/media/${slug}/${file}`;
export const manifestKey = (slug: string) => `missioncontrol/media/${slug}/manifest.json`;
export const scoresKey = (slug: string, set: string) => `missioncontrol/blindscores/${slug}/${set}.json`;
export const sealedKey = (slug: string, set: string, name: 'key' | 'level_per_letter' | 'media') => `missioncontrol/blindkey/${slug}/${set}/${name}.json`;

// ------------------------------------------------------------------ scoring math (CSI v1)
const r1 = (x: number) => Math.round(x * 10) / 10;
/** Index = Σ weight × rating / 10, only when every criterion is rated (null otherwise: never a partial total). */
export function csiIndex(s: Partial<Record<Criterion, number | null>>): number | null {
  let t = 0;
  for (const c of CRITERIA) {
    const v = s[c];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10) return null;
    t += WEIGHTS[c] * v;
  }
  return r1(t / 10);
}
/** The pass rule: ≥ 90 overall AND every criterion ≥ 8 (all eight apply: no N/A declared). Null until fully rated. */
export function csiPass(s: Partial<Record<Criterion, number | null>>): { index: number | null; pass: boolean | null; below: Criterion[] } {
  const index = csiIndex(s);
  if (index == null) return { index: null, pass: null, below: [] };
  const below = CRITERIA.filter((c) => (s[c] as number) < PASS.each);
  return { index, pass: index >= PASS.overall && below.length === 0, below };
}

const txt = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);

/** Validate a browser submission against the set: every letter, every criterion, a whole or half number 0–10. */
export function validateSubmission(body: unknown, set: Pick<BlindSet, 'letters' | 'rubric'>): { ok: true; letters: Submission['letters'] } | { ok: false; error: string } {
  if (set.rubric.criteria.join() !== CRITERIA.join() || CRITERIA.some((c) => set.rubric.weights[c] !== WEIGHTS[c])) return { ok: false, error: 'rubric mismatch: CSI v1 weights must be preserved' };
  const b = (body ?? {}) as { letters?: Record<string, Partial<LetterScore> & { scores?: Record<string, unknown> }> };
  if (!b.letters || typeof b.letters !== 'object') return { ok: false, error: 'no scores' };
  const extra = Object.keys(b.letters).filter((k) => !set.letters.includes(k));
  if (extra.length) return { ok: false, error: `unknown letter ${extra[0]}` };
  const out: Submission['letters'] = {};
  for (const L of set.letters) {
    const x = b.letters[L];
    if (!x?.scores) return { ok: false, error: `letter ${L} is not scored` };
    const scores = {} as Record<Criterion, number>;
    for (const c of CRITERIA) {
      const v = x.scores[c];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10 || Math.round(v * 2) !== v * 2) return { ok: false, error: `${L} ${CRITERION_LABEL[c]}: score 0–10 (halves allowed)` };
      scores[c] = v;
    }
    const notes: Partial<Record<Criterion, string>> = {};
    for (const c of CRITERIA) { const t = txt(x.notes?.[c], 600); if (t) notes[c] = t; }
    const tc = (Array.isArray(x.timecoded_notes) ? x.timecoded_notes : []).slice(0, 40)
      .map((n) => ({ at: txt((n as { at?: unknown })?.at, 12), note: txt((n as { note?: unknown })?.note, 400) })).filter((n) => n.note);
    const lo = {} as Record<Device, boolean | null>;
    for (const d of DEVICES) { const v = x.listened_on?.[d]; lo[d] = typeof v === 'boolean' ? v : null; }
    const p = csiPass(scores);
    out[L] = { scores, notes, timecoded_notes: tc, listened_on: lo, index: p.index!, pass: p.pass!, below: p.below };
  }
  return { ok: true, letters: out };
}

// ------------------------------------------------------------------ access
type ViewerLike = { staff: { role: string } | null } | null;
export type Deny = { ok: false; status: number; error: string };

/** Presentation rule for a production's sound media: hidden production, aliased production (the picture carries real
 *  title cards), hidden Sound window or hidden asset tag all answer 404. No set = everything shown. */
export function presentAllows(set: PresentSet | null, map: PresentMap, slug: string, tag: string): boolean {
  if (!map[slug]) return false;                                  // not a production the presentation knows: fail closed
  if (!set) return true;
  if (set.hide.productions.includes(slug) || set.alias.includes(slug) || set.hide.windows.includes('sound')) return false;
  return !(set.hide.assets[slug] ?? []).includes(tag);
}

export type MediaResolve = { ok: true; key: string; type: string; sealedBy: string | null; tag: string; blind: boolean } | Deny;
/** Which Blob key a media request may read. Staff only; the file must be listed in the production's manifest. Blind
 *  letters and named versions sealed by a blind set are internal: always 404 while presenting. A sealed version streams
 *  only once its set has a submitted score (the caller checks `submitted`). */
export function resolveMedia(v: ViewerLike, q: URLSearchParams, m: MediaManifest | null, submitted: (set: string) => boolean): MediaResolve {
  if (!v?.staff) return { ok: false, status: 401, error: 'staff only' };
  const slug = q.get('p') ?? '', f = q.get('f') ?? '';
  if (!SLUG.test(slug) || !FILE.test(f) || f.includes('..')) return { ok: false, status: 400, error: 'bad request' };
  if (!m || m.schema !== 'sonic.media/1' || m.production !== slug || m.tenant_id !== TENANT) return { ok: false, status: 404, error: 'not found' };
  const present = q.get('view') === 'present';
  const b = m.blind.find((s) => Object.values(s.files).some((x) => x.path === f));
  if (b) return present ? { ok: false, status: 404, error: 'not found' } : { ok: true, key: mediaKey(slug, f), type: 'video/mp4', sealedBy: null, tag: 'trailer', blind: true };
  const it = m.items.find((i) => i.files.audio?.path === f || i.files.video?.path === f);
  if (!it) return { ok: false, status: 404, error: 'not found' };
  if (present && (it.sealed_by || it.internal_control)) return { ok: false, status: 404, error: 'not found' };
  if (it.sealed_by && !submitted(it.sealed_by)) return { ok: false, status: 423, error: 'sealed until the blind set is scored' };
  const file = it.files.audio?.path === f ? it.files.audio! : it.files.video!;
  return { ok: true, key: mediaKey(slug, f), type: file.type, sealedBy: it.sealed_by, tag: it.group || 'trailer', blind: false };
}

/** A single byte range `bytes=a-b` / `bytes=a-` / `bytes=-n` (multi-range is not offered). Anything else is ignored. */
export const cleanRange = (h: string | null) => (h && /^bytes=(\d{1,15}-\d{0,15}|-\d{1,15})$/.test(h.trim()) ? h.trim() : null);

/** The staff listening document: sealed versions lose their files, gain and hashes until their set is scored; blind
 *  sets carry only neutral letter paths. `scored` maps set id -> submission (null when not submitted). */
export function listenView(m: MediaManifest, scored: Record<string, Submission | null>) {
  const items = m.items.map((i) => (i.sealed_by && !scored[i.sealed_by]
    ? { id: i.id, kind: i.kind, group: i.group, label: i.label, duration_s: null, gain_db: null, gain_ref: null, sealed_by: i.sealed_by, internal_control: i.internal_control, files: {} }
    : i));
  const blind = m.blind.map((s) => ({
    set_id: s.set_id, title: s.title, letters: s.letters, duration_s: s.duration_s, files: Object.fromEntries(s.letters.map((L) => [L, { path: s.files[L]?.path, type: 'video/mp4' }])),
    level_match: s.level_match, rubric: s.rubric, hard_gates: s.hard_gates, sealed_members: s.sealed_members, submitted: scored[s.set_id] ?? null,
  }));
  return { production: m.production, generated_at: m.generated_at, reference_version: m.reference_version, items, takes: m.takes, blind };
}
export type ListenView = ReturnType<typeof listenView> & { reveal?: Record<string, Reveal> };
export type Reveal = { key: unknown; mapping: Record<string, string> | null; level_per_letter: unknown; media: unknown };

/** Best-effort letter -> version mapping from a key whose exact shape is not fixed. Looks for an object with the set's
 *  letters as keys (top level or one level down), or for an object mapping versions to letters. Null = show raw. */
export function keyMapping(raw: unknown, letters: string[]): Record<string, string> | null {
  const label = (v: unknown): string | null => {
    if (typeof v === 'string') return v.slice(0, 120);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      for (const k of ['version', 'id', 'label', 'name', 'cut', 'file', 'source']) if (typeof o[k] === 'string') return (o[k] as string).slice(0, 120);
    }
    return null;
  };
  const tryObj = (o: unknown): Record<string, string> | null => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const r = o as Record<string, unknown>;
    if (letters.every((L) => L in r)) {
      const out: Record<string, string> = {};
      for (const L of letters) { const s = label(r[L]); if (!s) return null; out[L] = s; }
      return out;
    }
    const inv = Object.entries(r).filter(([, v]) => typeof v === 'string' && letters.includes(v as string));
    if (inv.length === letters.length) return Object.fromEntries(inv.map(([k, v]) => [v as string, k]));
    return null;
  };
  const top = tryObj(raw);
  if (top) return top;
  if (raw && typeof raw === 'object') for (const v of Object.values(raw as Record<string, unknown>)) { const m = tryObj(v); if (m) return m; }
  if (Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (const e of raw) {
      const o = (e ?? {}) as Record<string, unknown>;
      const L = typeof o.letter === 'string' ? o.letter : typeof o.blind === 'string' ? o.blind : null;
      const s = label(o);
      if (L && letters.includes(L) && s) out[L] = s;
    }
    if (letters.every((L) => out[L])) return out;
  }
  return null;
}

/** The Mission Control inbox payload for a submitted set (inbox.py turns it into a `csi.scored` ledger event). */
export const csiInboxPayload = (s: Submission) => ({
  project: s.production, set_id: s.set_id,
  letters: Object.fromEntries(Object.entries(s.letters).map(([L, x]) => [L, { index: x.index, pass: x.pass, scores: x.scores, below: x.below }])),
});
