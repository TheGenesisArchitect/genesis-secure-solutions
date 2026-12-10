// Sound Laboratory (GEN-SONIC-LAB-019 v1.1, mastery-first): types and the PURE rules shared by the lab routes, the UI and
// the tests. STAFF ONLY, never in presentation mode, never in a client room. No server imports, no client names.
// The data lives in private Blob, produced on the studio PC (genovus-sound-lab) and uploaded by scripts/upload-sound-lab.mjs:
//   missioncontrol/media/sound-lab/lab.json                 sonic.lab/1: reference cards, drills, blind sets
//   missioncontrol/media/sound-lab/drills/<name>.m4a|.mp4   our ORIGINAL drill media (Genovus-made; no commercial audio)
//   missioncontrol/media/sound-lab/blind/<set>/<L>.m4a      blind letters under NEUTRAL names
//   missioncontrol/blindkey/sound-lab/<set>/key.json        the sealed key: never listed, read only after a score is submitted
//   missioncontrol/labscores/sound-lab/<set>.json           the human competency scores, written ONCE by a staff admin
// Commercial references (e.g. a studio film) are CARDS ONLY: technique notes in our own words + an official external link
// opened in a new tab. No commercial media is downloaded, hosted, embedded or excerpted here.
// Scoring is a declared COMPONENT COMPETENCY sheet (each criterion 0–10, target 8). It is NOT CSI: no weights, no index,
// no pass total. Scores are never invented or pre-filled.

export const LAB = 'sound-lab' as const;
export const TENANT = 'genovus';
export const TARGET = 8;
export const CATEGORIES = ['motif', 'instrument', 'sound_design', 'orchestration', 'picture'] as const;
export type Category = (typeof CATEGORIES)[number];
export const DEVICES = ['headphones', 'speakers', 'phone', 'mono'] as const;
export type Device = (typeof DEVICES)[number];

export type Criterion = { id: string; label: string; question: string; target: number };
export type LabFile = { role: string; label: string; path: string; type: string; sha256: string | null; bytes: number | null; duration_s: number | null; lufs: number | null };
export type Drill = {
  id: string; category: Category; title: string; version: string; status: 'review_ready' | 'pending'; technique_ref: string | null; brief: string;
  criteria: Criterion[]; files: LabFile[]; cue_map: { at_s: number; event: string }[]; recipe_path: string; provenance: string; scores: null;
};
export type Reference = {
  id: string; title: string; year: number | null; title_check: string | null;
  credits: { role: string; name: string; source_label: string; source_url: string }[];
  techniques: { id: string; name: string; what_to_listen_for: string }[];
  prompts: { id: string; prompt: string; at: string | null; status: string }[];
  official_links: { label: string; url: string; verified: boolean; checked_at: string | null }[];
  rights: string; paired_drills: string[];
};
export type LabBlind = {
  set_id: string; title: string; drill_ids: string[]; letters: string[]; files: Record<string, string>;
  level_match: { target_I_LUFS: number | null; spread_LU: number | null; tolerance_LU: number | null }; criteria: Criterion[]; instructions: string;
};
export type LabManifest = { schema: 'sonic.lab/1'; lab: typeof LAB; order: string; generated_at: string; tenant_id: string; note: string; references: Reference[]; drills: Drill[]; blind: LabBlind[] };

export type LabLetterScore = { scores: Record<string, number>; notes: Record<string, string>; timecoded_notes: { at: string; note: string }[]; listened_on: Record<Device, boolean | null>; below_target: string[] };
export type LabSubmission = {
  schema: 'sonic.labscores/1'; lab: typeof LAB; set_id: string; submitted_at: string; reviewer: { id: string; name: string; role: string };
  sheet: 'component competency (0-10, target 8; not CSI)'; criteria: Criterion[]; letters: Record<string, LabLetterScore>;
};
export type LabReveal = { key: unknown; mapping: Record<string, string> | null };

export const SET_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** a manifest-relative lab media path; nothing else in Blob is reachable through the lab media route */
export const FILE = /^(?:drills\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(?:m4a|mp4)|blind\/[a-z0-9][a-z0-9-]{1,39}\/[A-Z]\.m4a)$/;
const CRIT_ID = /^[a-z][a-z0-9_]{1,39}$/;
export const labKey = (file: string) => `missioncontrol/media/${LAB}/${file}`;
export const labManifestKey = () => `missioncontrol/media/${LAB}/lab.json`;
export const labScoresKey = (set: string) => `missioncontrol/labscores/${LAB}/${set}.json`;
export const labSealedKey = (set: string) => `missioncontrol/blindkey/${LAB}/${set}/key.json`;

const txt = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);
const okPath = (p: unknown): p is string => typeof p === 'string' && FILE.test(p) && !p.includes('..');
const httpsUrl = (u: unknown) => { try { return new URL(String(u)).protocol === 'https:'; } catch { return false; } };
const okCriteria = (c: unknown): c is Criterion[] => Array.isArray(c) && c.length > 0 && c.length <= 12
  && c.every((x) => x && CRIT_ID.test((x as Criterion).id) && typeof (x as Criterion).label === 'string' && (x as Criterion).target === TARGET)
  && new Set(c.map((x) => (x as Criterion).id)).size === c.length;

/** Structural validation of a lab manifest. Fails closed: a bad manifest serves nothing. */
export function validateManifest(m: unknown): { ok: true; m: LabManifest } | { ok: false; error: string } {
  const x = m as LabManifest;
  if (!x || x.schema !== 'sonic.lab/1' || x.lab !== LAB || x.tenant_id !== TENANT) return { ok: false, error: 'not a sonic.lab/1 manifest for sound-lab' };
  if (!Array.isArray(x.references) || !Array.isArray(x.drills) || !Array.isArray(x.blind)) return { ok: false, error: 'missing sections' };
  if (JSON.stringify(x).includes('blindkey')) return { ok: false, error: 'manifest mentions the sealed prefix' };
  if (/"(csi[a-z_]*|weights|index)"\s*:/i.test(JSON.stringify(x))) return { ok: false, error: 'lab drills carry no CSI, weights or index' };
  const ids = new Set<string>();
  for (const d of x.drills) {
    if (!d?.id || !SET_ID.test(d.id) || ids.has(d.id)) return { ok: false, error: `bad or duplicate drill id ${d?.id}` };
    ids.add(d.id);
    if (!CATEGORIES.includes(d.category)) return { ok: false, error: `${d.id}: unknown category` };
    if (d.status !== 'review_ready' && d.status !== 'pending') return { ok: false, error: `${d.id}: unknown status` };
    if (d.scores !== null) return { ok: false, error: `${d.id}: scores must be null (human review only)` };
    if (!okCriteria(d.criteria)) return { ok: false, error: `${d.id}: criteria must be declared with target ${TARGET}` };
    if (!Array.isArray(d.files) || d.files.some((f) => !okPath(f?.path) || !/^(audio|video)\/mp4$/.test(f.type))) return { ok: false, error: `${d.id}: bad file path or type` };
    if (d.status === 'review_ready' && (!d.files.length || d.files.some((f) => !f.sha256))) return { ok: false, error: `${d.id}: review_ready needs hashed files` };
  }
  for (const r of x.references) {
    if (!r?.id || !SET_ID.test(r.id)) return { ok: false, error: `bad reference id ${r?.id}` };
    if ((r.official_links ?? []).some((l) => !httpsUrl(l.url))) return { ok: false, error: `${r.id}: official links must be https` };
    if ((r.credits ?? []).some((c) => c.source_url && !httpsUrl(c.source_url))) return { ok: false, error: `${r.id}: credit sources must be https` };
    if (/"(path|file|files)"\s*:/.test(JSON.stringify(r))) return { ok: false, error: `${r.id}: reference cards carry no media` };
  }
  for (const b of x.blind) {
    if (!SET_ID.test(b?.set_id ?? '')) return { ok: false, error: `bad set id ${b?.set_id}` };
    if (!Array.isArray(b.letters) || !b.letters.length || b.letters.some((L) => !/^[A-Z]$/.test(L))) return { ok: false, error: `${b.set_id}: bad letters` };
    if (b.letters.some((L) => !okPath(b.files?.[L]) || !b.files[L].startsWith(`blind/${b.set_id}/`))) return { ok: false, error: `${b.set_id}: every letter needs blind/${b.set_id}/<L>.m4a` };
    if (!okCriteria(b.criteria)) return { ok: false, error: `${b.set_id}: criteria must be declared with target ${TARGET}` };
  }
  return { ok: true, m: x };
}

// ------------------------------------------------------------------ access
type ViewerLike = { staff: { role: string } | null } | null;
export type Deny = { ok: false; status: number; error: string };
export type LabResolve = { ok: true; key: string; type: string; blind: boolean } | Deny;

/** Which Blob key a lab media request may read: staff only, never while presenting, and only a file the manifest lists. */
export function resolveLabMedia(v: ViewerLike, q: URLSearchParams, m: LabManifest | null): LabResolve {
  if (!v?.staff) return { ok: false, status: 401, error: 'staff only' };
  if (q.get('view') === 'present') return { ok: false, status: 404, error: 'not found' };
  const f = q.get('f') ?? '';
  if (!okPath(f)) return { ok: false, status: 400, error: 'bad request' };
  if (!m) return { ok: false, status: 404, error: 'not found' };
  const b = m.blind.find((s) => Object.values(s.files).includes(f));
  if (b) return { ok: true, key: labKey(f), type: 'audio/mp4', blind: true };
  for (const d of m.drills) for (const x of d.files) if (x.path === f) return { ok: true, key: labKey(f), type: x.type, blind: false };
  return { ok: false, status: 404, error: 'not found' };
}

/** The staff lab document: blind sets carry neutral letter paths only and the submitted scores (if any). */
export function labView(m: LabManifest, scored: Record<string, LabSubmission | null>) {
  return {
    lab: m.lab, order: m.order, generated_at: m.generated_at, note: m.note, references: m.references, drills: m.drills,
    blind: m.blind.map((b) => ({ ...b, submitted: scored[b.set_id] ?? null })),
  };
}
export type LabView = ReturnType<typeof labView> & { reveal?: Record<string, LabReveal>; can_submit?: boolean };

/** Validate a submission: every letter, every declared criterion, a whole number 0–10. Nothing is weighted or totalled. */
export function validateLabSubmission(body: unknown, set: Pick<LabBlind, 'letters' | 'criteria'>): { ok: true; letters: LabSubmission['letters'] } | { ok: false; error: string } {
  const b = (body ?? {}) as { letters?: Record<string, { scores?: Record<string, unknown>; notes?: Record<string, unknown>; timecoded_notes?: unknown; listened_on?: Record<string, unknown> }> };
  if (!b.letters || typeof b.letters !== 'object') return { ok: false, error: 'no scores' };
  const extra = Object.keys(b.letters).filter((k) => !set.letters.includes(k));
  if (extra.length) return { ok: false, error: `unknown letter ${extra[0]}` };
  const out: LabSubmission['letters'] = {};
  for (const L of set.letters) {
    const x = b.letters[L];
    if (!x?.scores) return { ok: false, error: `letter ${L} is not scored` };
    const unknown = Object.keys(x.scores).filter((k) => !set.criteria.some((c) => c.id === k));
    if (unknown.length) return { ok: false, error: `${L}: unknown criterion ${unknown[0]}` };
    const scores: Record<string, number> = {};
    for (const c of set.criteria) {
      const v = x.scores[c.id];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 10) return { ok: false, error: `${L} ${c.label}: a whole number 0–10` };
      scores[c.id] = v;
    }
    const notes: Record<string, string> = {};
    for (const c of set.criteria) { const t = txt(x.notes?.[c.id], 600); if (t) notes[c.id] = t; }
    const tc = (Array.isArray(x.timecoded_notes) ? x.timecoded_notes : []).slice(0, 40)
      .map((n) => ({ at: txt((n as { at?: unknown })?.at, 12), note: txt((n as { note?: unknown })?.note, 400) })).filter((n) => n.note);
    const lo = {} as Record<Device, boolean | null>;
    for (const d of DEVICES) { const v = x.listened_on?.[d]; lo[d] = typeof v === 'boolean' ? v : null; }
    out[L] = { scores, notes, timecoded_notes: tc, listened_on: lo, below_target: set.criteria.filter((c) => scores[c.id] < c.target).map((c) => c.id) };
  }
  return { ok: true, letters: out };
}

/** letter -> what it was, from a key shaped { "A": "drill id or label", ... } or { "A": { label|id|version } }. Null = show raw. */
export function labKeyMapping(raw: unknown, letters: string[]): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = (raw as Record<string, unknown>).letters && typeof (raw as Record<string, unknown>).letters === 'object' ? (raw as Record<string, Record<string, unknown>>).letters : raw as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const L of letters) {
    const v = src[L];
    const s = typeof v === 'string' ? v : v && typeof v === 'object' ? ['label', 'id', 'version', 'file'].map((k) => (v as Record<string, unknown>)[k]).find((y) => typeof y === 'string') : null;
    if (typeof s !== 'string') return null;
    out[L] = s.slice(0, 160);
  }
  return out;
}

/** A single byte range `bytes=a-b` / `bytes=a-` / `bytes=-n` (multi-range is not offered). Anything else is ignored. */
export const cleanRange = (h: string | null) => (h && /^bytes=(\d{1,15}-\d{0,15}|-\d{1,15})$/.test(h.trim()) ? h.trim() : null);
