// Genovus Motion project registry, shared by the Data Center and the Genovus Motion studio (table motion_projects).
// A project created in either place is framed at birth: its stage track, release gates, the services that will need to
// know about it (Data Center ledger tag, vault folders, Sovi's direction bridge, scope, continuity, review, delivery),
// and starter recipes. Once launched it shows up in Genovus Motion. Client names and costs stay in the database and
// private storage; this public repository holds only the code and the templates.
import { db } from './supabase/server';
import { listCommissions } from './commissions';

export const KINDS = {
  animation: 'Animated piece', series: 'Animated series', trailer: 'Trailer / teaser', short: 'Short film', 'feature-post': 'Feature post-production',
  musical: 'Musical', commercial: 'Commercial', rnd: 'R&D build',
} as const;
export type Kind = keyof typeof KINDS;
export const STATUSES = ['intake', 'scoping', 'launched', 'production', 'delivered', 'paused', 'archived'] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = { intake: 'Intake', scoping: 'Scoping', launched: 'Launched', production: 'In production', delivered: 'Delivered', paused: 'Paused', archived: 'Archived' };
export const NEXT_STATUS: Partial<Record<Status, Status>> = { intake: 'scoping', scoping: 'launched', launched: 'production', production: 'delivered' };
export const IN_MOTION: Status[] = ['launched', 'production', 'delivered'];

export type Stage = { key: string; label: string; holds: string };
export type Service = { key: string; name: string; prepared: string; href?: string };
export type Frame = {
  standard: string; stages: Stage[]; gates: { g: string; label: string }[]; services: Service[];
  folders: { vault: string; bridge: string[] }; ledger_tag: string; recipes: string[]; delivery: string; scope_file: string;
};
export type MotionProject = {
  id: string; slug: string; title: string; client: string | null; kind: Kind; logline: string | null; status: Status; sort: number;
  runtime_s: number | null; deadline: string | null; budget_cap_usd: number | null; created_from: 'datacenter' | 'motion' | 'import';
  frame: Frame; progress: Record<string, string>; created_at: string; updated_at: string; launched_at: string | null; archived_at: string | null;
};

const ANIMATION_STAGES: Stage[] = [
  { key: 'story', label: 'Story', holds: 'logline, beat sheet, script, story reel' },
  { key: 'look', label: 'Art & look dev', holds: 'style bible, colour script, model sheets, identity locks' },
  { key: 'animatic', label: 'Layout & animatic', holds: 'shot list, camera, timing locked to the voice track' },
  { key: 'actors', label: 'Characters & actors', holds: 'identity refs, character models, Digital Actor rigs' },
  { key: 'shots', label: 'Shot production', holds: 'keys, motion, performance, per-shot QC' },
  { key: 'light', label: 'Lighting & colour', holds: 'shots matched to the colour script' },
  { key: 'finish', label: 'Finishing', holds: 'upscale, 24 fps conform, comp fixes, colour management' },
  { key: 'sound', label: 'Sound', holds: 'approved voices, score, effects, stems, mix' },
  { key: 'deliver', label: 'Dailies & delivery', holds: 'review bay versions, masters, release sign-off' },
];
const POST_STAGES: Stage[] = [
  { key: 'intake', label: 'Intake & conform', holds: 'locked picture, EDL, media inventory' },
  { key: 'continuity', label: 'Continuity audit', holds: 'Continuity Engine pass, defect list by timecode' },
  { key: 'fixes', label: 'VFX & graphics fixes', holds: 'tracked replacements, paint-outs, versioned fixes' },
  { key: 'sound', label: 'ADR & sound', holds: 'ADR lines, mix, stems' },
  { key: 'colour', label: 'Colour', holds: 'grade, LUTs, look' },
  { key: 'deliver', label: 'Delivery', holds: 'masters, deliverables, sign-off' },
];
const STAGES: Record<Kind, Stage[]> = {
  animation: ANIMATION_STAGES, series: ANIMATION_STAGES, trailer: ANIMATION_STAGES, short: ANIMATION_STAGES, commercial: ANIMATION_STAGES,
  musical: [ANIMATION_STAGES[0], { key: 'music', label: 'Music & choreography', holds: 'song stems, lyric timing, performance capture plan' }, ...ANIMATION_STAGES.slice(1)],
  'feature-post': POST_STAGES,
  rnd: [{ key: 'plan', label: 'Plan', holds: 'goal, budget cap, acceptance tests' }, { key: 'build', label: 'Build', holds: 'tools, installs, recipes' },
    { key: 'benchmark', label: 'Benchmark', holds: 'measured speed, keep rate, cost' }, { key: 'adopt', label: 'Adopt', holds: 'recipe promoted, lessons, skills updated' }],
};
const RECIPES: Record<Kind, string[]> = {
  animation: ['R-KEY-QWEN', 'R-I2V-PREVIZ', 'R-I2V-FAST', 'R-S2V-DIALOG', 'R-GATE-CONT'],
  series: ['R-KEY-QWEN', 'R-I2V-PREVIZ', 'R-I2V-FAST', 'R-S2V-DIALOG', 'R-GATE-CONT'],
  trailer: ['R-KEY-QWEN', 'R-I2V-PREVIZ', 'R-I2V-FAST', 'R-I2V-HERO', 'R-GATE-CONT'],
  short: ['R-KEY-QWEN', 'R-I2V-PREVIZ', 'R-ANIMATE-TRANSFER', 'R-RIG-VISEME', 'R-SEEDVR2-UP', 'R-GATE-CONT'],
  musical: ['R-KEY-QWEN', 'R-I2V-PREVIZ', 'R-ANIMATE-TRANSFER', 'R-RIG-VISEME', 'R-RIFE-CONFORM', 'R-GATE-CONT'],
  commercial: ['R-KEY-QWEN', 'R-I2V-HERO', 'R-PAINTOUT-SIGN', 'R-GATE-CONT'],
  'feature-post': ['R-PAINTOUT-SIGN', 'R-SAM2-MASK', 'R-GATE-CONT'],
  rnd: [],
};
const DELIVERY: Record<Kind, string> = {
  animation: '1920x1080 24 fps, -16 LUFS / -1 dBTP, stems, MP4 review copy',
  series: 'per episode: 1920x1080 24 fps masters, stems, captions',
  trailer: '1920x1080 24 fps master + 9:16 cut-down after approval, stems',
  short: 'festival master: ProRes 4444 + MP4 screener, stems, captions; DCP on request',
  musical: 'projection-ready masters per number, click-synced audio stems, cue sheet',
  commercial: 'broadcast and social masters per placement, stems',
  'feature-post': 'graded master, ADR-replaced dialogue stem, deliverables list',
  rnd: 'benchmark report, adopted recipes, skills updated',
};

/** Frame a new project for every part of the ecosystem that will serve it. */
export function buildFrame(slug: string, kind: Kind): { frame: Frame; progress: Record<string, string> } {
  const stages = STAGES[kind];
  const frame: Frame = {
    standard: 'Genovus Motion project standard v1',
    stages,
    gates: [{ g: 'G0', label: 'Rights & assets' }, { g: 'G1', label: 'Story & animatic' }, { g: 'G2', label: 'Blocking & causal motion' },
      { g: 'G3', label: 'Identity & continuity' }, { g: 'G4', label: 'Sound & finish' }, { g: 'G5', label: 'Audience & release' }],
    services: [
      { key: 'datacenter', name: 'Data Center', prepared: `GPU sessions tagged [project=${slug}]; CACS and scorecards tracked`, href: `/console/datacenter?tab=projects&project=${slug}` },
      { key: 'motion', name: 'Genovus Motion', prepared: 'Workspace with stage track and gates; listed once launched', href: `/console/studio/projects/${slug}` },
      { key: 'vault', name: 'Model Vault', prepared: `/workspace/projects/${slug}/{refs,keys,takes,finals}` },
      { key: 'bridge', name: 'Director bridge (Sovi)', prepared: `01_direction/${slug} · 02_receipts/${slug} · 03_evidence/${slug} · 04_notes/${slug}` },
      { key: 'scope', name: 'Scope & quote', prepared: `scopes/${slug}.scope.json: runtime, shot mix, deadline → equipment, price, expansion` },
      { key: 'continuity', name: 'Continuity Engine', prepared: 'bible locks, identity refs, continuity gate before any delivery' },
      { key: 'review', name: 'Review bay', prepared: 'versioned dailies (v#.#), verdicts become lessons' },
    ],
    folders: { vault: `/workspace/projects/${slug}`, bridge: ['01_direction', '02_receipts', '03_evidence', '04_notes'].map((d) => `${d}/${slug}`) },
    ledger_tag: `BRIDGE_PROJECT=${slug}`,
    recipes: RECIPES[kind],
    delivery: DELIVERY[kind],
    scope_file: `scopes/${slug}.scope.json`,
  };
  const progress: Record<string, string> = {};
  stages.forEach((s, i) => (progress[s.key] = i === 0 ? 'in_progress' : 'next'));
  frame.gates.forEach((g) => (progress[g.g] = 'open'));
  return { frame, progress };
}

export const slugify = (t: string) => t.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project';

/** Stage progress as done / total, plus the stage now in work. */
export function progressOf(p: Pick<MotionProject, 'frame' | 'progress'>) {
  const stages = p.frame?.stages ?? [];
  const done = stages.filter((s) => p.progress?.[s.key] === 'done').length;
  const current = stages.find((s) => p.progress?.[s.key] === 'in_progress') ?? stages.find((s) => p.progress?.[s.key] !== 'done');
  const gates = (p.frame?.gates ?? []).filter((g) => p.progress?.[g.g] === 'approved').length;
  return { done, total: stages.length, pct: stages.length ? done / stages.length : 0, current: current?.label ?? 'Complete', gates, gatesTotal: p.frame?.gates?.length ?? 0 };
}

/** Every registered project (archived last). Returns [] if the registry table is not there yet. */
export async function listMotionProjects(): Promise<MotionProject[]> {
  const supabase = await db();
  const { data, error } = await supabase.from('motion_projects').select('*').order('sort').order('created_at');
  if (error) return [];
  return (data ?? []) as MotionProject[];
}

/** What Genovus Motion lists: launched registry projects plus the legacy JSON commissions, one row per slug. */
export async function motionWorkspaces() {
  const reg = (await listMotionProjects()).filter((p) => IN_MOTION.includes(p.status));
  const legacy = listCommissions().filter((c) => !reg.some((p) => p.slug === c.slug));
  return { reg, legacy };
}
