// Writer's Room review player, "Needs your ear" (Writers Console v2.1, operator 2026-12-14 "add both and build").
// PURE (relative .ts imports only; scripts/test-writers-ear.mts loads it in plain Node). Staff only.
//   - the queue: reviewer-flagged lines (REVIEW.json checks[].evidence), open-engine exception lines and retake results
//     (the worker's ear report, writers/ear/<jobId>.json), and the newest scene drops (a partial manifest's preview)
//   - marks per line: Keep / Redo / Change cue, kept in the room's private state key `staff_marks` (writer routes read
//     and write fixed keys only, so a writer never sees or changes it)
//   - the WORDS-IMMUTABLE guard: a cue is delivery tags only (the Voice DNA whitelist), anchored on the writer's exact
//     text; any field that could carry words is refused, and the tagged line must have exactly the writer's words
//   - the fix plan the worker runs (rows + new seeds + cues + ASR check with one retry), with its estimate first
//   - which flags are still open for the guarded release
import type { ScriptLine } from './writers-core.ts';

// ---------------------------------------------------------------- the Voice DNA tag whitelist (engine/voice_dna.py)
const TAG_SRC = `excited exasperated dry indignant distracted incredulous softly confused thoughtful alarmed concerned evasive
mischievously hesitant quietly impatient firm dismissive whispers decisive laughing laughs pointed serious defensive sincere brisk
warm teasing playful flirty sarcastic deadpan nervous anxious tense guarded relieved hopeful wistful sad tearful
angry furious frustrated annoyed shouting pleading desperate urgent bitter cold proud smug amused chuckles sighs
gasps surprised shocked awed tender gentle reassuring encouraging businesslike rushed fast slowly measured
hushed conspiratorial embarrassed awkward flustered stammering sheepish apologetic grateful determined resigned weary tired
cheerful bubbly theatrical dramatic mocking skeptical suspicious cautious hurt vulnerable shaky breathless
pause interrupts`;
/** tags the engine performs; "beat" is never sent (eleven_v4 has spoken it aloud: it maps to "pause") */
export const CUE_TAGS: ReadonlySet<string> = new Set([...TAG_SRC.split(/\s+/).filter(Boolean), 'deep sigh', 'choked up', 'over the top', 'long pause', 'trailing off', 'matter-of-fact']);
export const CUE_MAX_LEAD = 2;
export const CUE_MAX_INSERTS = 3;

/** the spoken words of a line with every [tag] removed (voice_dna.words) */
export const wordsOf = (t: string) => t.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();

export type Cue = { lead: string[]; inserts: { after: string; tag: string }[] };

/** voice_dna.apply: the writer's text with the cue's tags, or null when the cue is invalid or would touch a word */
export function applyCue(text: string, c: Cue): string | null {
  let out = text;
  for (const ins of [...c.inserts].sort((a, b) => b.after.length - a.after.length)) {
    const a = ins.after, tg = ins.tag.trim().toLowerCase();
    if (!CUE_TAGS.has(tg) || !a || out.split(a).length !== 2) return null;
    out = out.replace(a, `${a} [${tg}]`);
  }
  const lead = c.lead.map((t) => t.trim().toLowerCase()).slice(0, CUE_MAX_LEAD);
  if (lead.some((t) => !CUE_TAGS.has(t))) return null;
  out = (lead.map((t) => `[${t}]`).join(' ') + (lead.length ? ' ' : '') + out).replace(/\s+/g, ' ').trim();
  return wordsOf(out) === wordsOf(text) ? out : null;
}

// ---------------------------------------------------------------- marks
export type MarkKind = 'keep' | 'redo' | 'cue';
export type Mark = { mark: MarkKind; cue?: Cue; by: string; at: string; /** set when a queued fix includes this mark */ fixId?: string | null };
export type MarkDoc = { schema: 'writers.staff_marks/1'; marks: Record<string, Mark> };
export const MARKS_KEY = 'staff_marks';
export const emptyMarks = (): MarkDoc => ({ schema: 'writers.staff_marks/1', marks: {} });
export function readMarks(v: unknown): MarkDoc {
  const d = v as Partial<MarkDoc> | null;
  if (!d || d.schema !== 'writers.staff_marks/1' || !d.marks || typeof d.marks !== 'object') return emptyMarks();
  const marks: Record<string, Mark> = {};
  for (const [k, m] of Object.entries(d.marks)) {
    if (!/^\d{1,5}$/.test(k) || !m || !['keep', 'redo', 'cue'].includes((m as Mark).mark)) continue;
    marks[k] = m as Mark;
  }
  return { schema: 'writers.staff_marks/1', marks };
}

/** Any of these in a mark request is a refusal: the writer's words are never edited from the console. */
export const WORD_FIELDS = ['text', 'spoken', 'words', 'read_as', 'script', 'line_text', 'replace', 'say'];

/** Validate one mark request against the writer's exact line. A string is the refusal (400). */
export function validateMark(body: Record<string, unknown>, line: ScriptLine | null): { mark: MarkKind; cue?: Cue } | string {
  for (const k of WORD_FIELDS) if (k in body) return `"${k}" is not accepted: the writer's words are never edited here (cue tags only)`;
  if (!line) return 'no such line in this room';
  if (line.kind !== 'line' && line.kind !== 'direction') return 'only voiced lines (dialogue or narration) take marks';
  const mark = body.mark;
  if (mark !== 'keep' && mark !== 'redo' && mark !== 'cue') return 'mark must be keep, redo or cue';
  if (mark !== 'cue') return body.cue !== undefined ? 'a cue is only sent with mark "cue"' : { mark };
  const c = body.cue as { lead?: unknown; inserts?: unknown } | undefined;
  if (!c || typeof c !== 'object') return 'cue: { lead: [tags], inserts: [{ after, tag }] }';
  for (const k of Object.keys(c)) if (k !== 'lead' && k !== 'inserts') return `cue.${k} is not accepted (lead and inserts only)`;
  const lead = Array.isArray(c.lead) ? c.lead : c.lead === undefined ? [] : null;
  const inserts = Array.isArray(c.inserts) ? c.inserts : c.inserts === undefined ? [] : null;
  if (!lead || !inserts) return 'cue.lead and cue.inserts must be lists';
  if (lead.length > CUE_MAX_LEAD || inserts.length > CUE_MAX_INSERTS) return `at most ${CUE_MAX_LEAD} lead tags and ${CUE_MAX_INSERTS} inserts`;
  if (!lead.length && !inserts.length) return 'a cue needs at least one tag';
  const L: string[] = [];
  for (const t of lead) {
    if (typeof t !== 'string' || !CUE_TAGS.has(t.trim().toLowerCase())) return `unknown cue tag: ${String(t).slice(0, 30)} (delivery tags only, never words)`;
    L.push(t.trim().toLowerCase());
  }
  const I: Cue['inserts'] = [];
  for (const x of inserts) {
    const o = (x ?? {}) as { after?: unknown; tag?: unknown };
    for (const k of Object.keys(o)) if (k !== 'after' && k !== 'tag') return `cue insert.${k} is not accepted`;
    if (typeof o.tag !== 'string' || !CUE_TAGS.has(o.tag.trim().toLowerCase())) return `unknown cue tag: ${String(o.tag).slice(0, 30)} (delivery tags only, never words)`;
    if (typeof o.after !== 'string' || !o.after.trim()) return 'an insert is anchored "after" the writer\'s exact words';
    if (line.text.split(o.after).length !== 2) return 'an insert anchor must be the writer\'s exact words, found once in the line';
    I.push({ after: o.after, tag: o.tag.trim().toLowerCase() });
  }
  const cue = { lead: L, inserts: I };
  if (applyCue(line.text, cue) === null) return 'that cue would change the writer\'s words; refused';
  return { mark, cue };
}

export function setMark(doc: MarkDoc, line: number, m: { mark: MarkKind; cue?: Cue }, by: string, nowMs: number): MarkDoc {
  return { ...doc, marks: { ...doc.marks, [String(line)]: { mark: m.mark, ...(m.cue ? { cue: m.cue } : {}), by, at: new Date(nowMs).toISOString(), fixId: null } } };
}
export function clearMark(doc: MarkDoc, line: number): MarkDoc {
  const marks = { ...doc.marks };
  delete marks[String(line)];
  return { ...doc, marks };
}

// ---------------------------------------------------------------- the worker's ear report (writers/ear/<jobId>.json)
export type EarReport = {
  schema: 'writers.ear/1'; jobId: string; fixId: string | null; at: string;
  /** rows voiced on the open engine (the operator's logged exception): listen before release */
  open_engine: number[];
  /** the fix's ASR re-check per retaken row (one retry already spent on a fail) */
  fix_check: { line: number; ok: boolean; wer: number | null }[];
};
export function readEar(v: unknown): EarReport | null {
  const d = v as Partial<EarReport> | null;
  if (!d || d.schema !== 'writers.ear/1' || typeof d.jobId !== 'string') return null;
  const ints = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is number => Number.isInteger(x) && x >= 0 && x < 100000).slice(0, 5000) : []);
  return {
    schema: 'writers.ear/1', jobId: d.jobId, fixId: typeof d.fixId === 'string' ? d.fixId : null, at: typeof d.at === 'string' ? d.at : '',
    open_engine: ints(d.open_engine),
    fix_check: Array.isArray(d.fix_check) ? d.fix_check.filter((x) => x && Number.isInteger(x.line) && typeof x.ok === 'boolean').slice(0, 5000)
      .map((x) => ({ line: x.line, ok: x.ok, wer: typeof x.wer === 'number' ? Math.round(x.wer * 1000) / 1000 : null })) : [],
  };
}

// ---------------------------------------------------------------- the queue
export type EarSource = 'reviewer' | 'open_engine' | 'retake';
/** fail = a check failed (the reviewer's re-render list); listen = open-engine line or retake (a human must hear it);
 *  warn = warnings only (folded by default: the reviewer did not ask for a re-render) */
export type EarLevel = 'fail' | 'listen' | 'warn';
export type EarItem = {
  line: number; scene: number; who: string[]; text: string; start: number; end: number;
  sources: EarSource[];
  checks: { what: string; status: string }[];
  retake: { ok: boolean; wer: number | null; fixId: string | null } | null;
  mark: Mark | null;
  resolved: boolean;
  why: string;
  level: EarLevel;
};
export type SceneDrop = { scene: number; title: string; start: number; end: number; lines: number };
type ReviewDoc = { checks?: { id?: string; evidence?: { status?: string; what?: string; line?: number | null }[] }[] } | null;

/** Is this line's open flag settled? Keep, or a Redo/Cue whose fix was re-checked ok after the mark (same fix). */
export function lineResolved(m: Mark | null, retake: EarItem['retake']): boolean {
  if (!m) return false;
  if (m.mark === 'keep') return true;
  return !!(retake && retake.ok && m.fixId && retake.fixId === m.fixId);
}

export function buildEarQueue(x: { lines: ScriptLine[]; review: ReviewDoc; ear: EarReport | null; marks: MarkDoc; preview: { scenes_ready: number; scenes_total: number } | null;
  scenes: { n: number; title: string; start_s: number; end_s: number; lines: number }[] }): { items: EarItem[]; drops: SceneDrop[] } {
  const rows = new Map(x.lines.map((l) => [l.i, l]));
  const acc = new Map<number, { sources: Set<EarSource>; checks: { what: string; status: string }[] }>();
  const add = (i: number, s: EarSource, c?: { what: string; status: string }) => {
    if (!rows.has(i)) return;
    const a = acc.get(i) ?? { sources: new Set<EarSource>(), checks: [] };
    a.sources.add(s);
    if (c && a.checks.length < 6 && !a.checks.some((y) => y.what === c.what)) a.checks.push(c);
    acc.set(i, a);
  };
  for (const ck of x.review?.checks ?? []) {
    for (const ev of ck.evidence ?? []) {
      if (typeof ev.line !== 'number' || (ev.status !== 'fail' && ev.status !== 'warn')) continue;
      add(ev.line, 'reviewer', { what: `${ck.id ?? 'check'}: ${String(ev.what ?? '').slice(0, 140)}`, status: ev.status });
    }
  }
  for (const i of x.ear?.open_engine ?? []) add(i, 'open_engine', { what: 'voiced on the open engine (logged exception)', status: 'warn' });
  const fc = new Map((x.ear?.fix_check ?? []).map((r) => [r.line, r]));
  for (const r of fc.values()) add(r.line, 'retake', { what: r.ok ? `retake re-checked ok${r.wer != null ? ` (WER ${r.wer})` : ''}` : `retake still failing the ASR check${r.wer != null ? ` (WER ${r.wer})` : ''}`, status: r.ok ? 'pass' : 'fail' });
  const items: EarItem[] = [];
  for (const [i, a] of acc) {
    const l = rows.get(i)!;
    const f = fc.get(i);
    const retake = f ? { ok: f.ok, wer: f.wer, fixId: x.ear?.fixId ?? null } : null;
    const mark = x.marks.marks[String(i)] ?? null;
    const why = a.sources.has('reviewer') ? 'reviewer flag' : a.sources.has('open_engine') ? 'open-engine line' : 'retake';
    const level: EarLevel = a.checks.some((c) => c.status === 'fail') ? 'fail' : a.sources.has('open_engine') || a.sources.has('retake') ? 'listen' : 'warn';
    items.push({ line: i, scene: l.scene, who: l.who, text: l.text, start: l.start, end: l.end, sources: [...a.sources], checks: a.checks, retake, mark, level,
      // a passing retake with no reviewer/open-engine flag of its own still wants a listen, but it is not an open flag
      resolved: lineResolved(mark, retake) || (a.sources.size === 1 && a.sources.has('retake') && !!retake?.ok && !mark), why });
  }
  items.sort((a, b) => Number(a.resolved) - Number(b.resolved) || a.start - b.start);
  const drops: SceneDrop[] = [];
  if (x.preview && x.preview.scenes_ready < x.preview.scenes_total) {
    // the newest scene drops: the last scenes in the partial room (scene order = drop order for a table read)
    for (const s of [...x.scenes].sort((a, b) => b.n - a.n).slice(0, 3)) drops.push({ scene: s.n, title: s.title, start: s.start_s, end: s.end_s, lines: s.lines });
  }
  return { items, drops };
}

/** The per-line flags the guarded release checks (one per line in the queue that is not a passing retake alone). */
/** Shown by default: fails, must-listen lines, and anything already marked; warnings-only lines fold away. */
export const earShown = (it: Pick<EarItem, 'level' | 'mark'>) => it.level !== 'warn' || !!it.mark;

export const releaseLines = (items: EarItem[]) => items.filter((it) => it.sources.some((s) => s !== 'retake') || (it.retake && !it.retake.ok))
  .map((it) => ({ line: it.line, why: it.why, resolved: it.resolved, level: it.level }));

// ---------------------------------------------------------------- the fix plan + its estimate
export const CREDITS_PER_1K = 5;
export const RUNWAY_CREDIT_USD = 0.01;
/** engine/worker.py line_credits: every line billed on its own, rounded up, 1 credit minimum */
export const lineCredits = (text: string) => Math.max(1, Math.ceil((text.length * CREDITS_PER_1K) / 1000));

export type FixPlan = {
  schema: 'writers.fix_plan/1'; note: string; fixId: string; jobId: string | null; roomId: string;
  rows: number[]; seeds: Record<string, number>; cues: Record<string, Cue>; asr_check: number[];
};
export type FixEstimate = { rows: number; generations: number; generations_worst: number; credits: number; credits_worst: number; usd: number; usd_worst: number };

/** A new seed per row and fix round, never the worker default (11) or its ASR retry (+1000). */
export const fixSeed = (row: number, round: number) => 3000 + (round % 50) * 100 + (row % 97);

export function buildFixPlan(marks: MarkDoc, lines: ScriptLine[], o: { fixId: string; jobId: string | null; roomId: string; round: number }): { plan: FixPlan; estimate: FixEstimate } | string {
  const byI = new Map(lines.map((l) => [l.i, l]));
  const rows: number[] = [], seeds: Record<string, number> = {}, cues: Record<string, Cue> = {};
  let credits = 0;
  for (const [k, m] of Object.entries(marks.marks)) {
    if (m.mark === 'keep' || m.fixId) continue;        // already queued in an earlier fix: not again
    const i = Number(k), l = byI.get(i);
    if (!l) continue;
    if (m.mark === 'cue') {
      if (!m.cue || applyCue(l.text, m.cue) === null) return `line ${i}: the cue no longer fits the writer's words; mark it again`;
      cues[k] = m.cue;
    }
    rows.push(i);
    seeds[k] = fixSeed(i, o.round);
    credits += lineCredits(m.mark === 'cue' ? applyCue(l.text, m.cue!)! : l.text) * Math.max(1, l.who.length || 1);
  }
  if (!rows.length) return 'nothing marked Redo or Change cue';
  rows.sort((a, b) => a - b);
  const gens = rows.reduce((s, i) => s + Math.max(1, byI.get(i)!.who.length || 1), 0);
  return {
    plan: { schema: 'writers.fix_plan/1', note: `Console fix (marks): ${rows.length} row(s) re-taken, same voice, new seed; words never change; ASR check + one retry.`,
      fixId: o.fixId, jobId: o.jobId, roomId: o.roomId, rows, seeds, cues, asr_check: [...rows] },
    estimate: { rows: rows.length, generations: gens, generations_worst: gens * 2, credits, credits_worst: credits * 2,
      usd: Math.round(credits * RUNWAY_CREDIT_USD * 100) / 100, usd_worst: Math.round(credits * 2 * RUNWAY_CREDIT_USD * 100) / 100 },
  };
}

/** After a fix is queued, its marks carry the fix id (so the retake result can settle them). */
export function stampFix(doc: MarkDoc, plan: FixPlan): MarkDoc {
  const marks = { ...doc.marks };
  for (const i of plan.rows) { const m = marks[String(i)]; if (m && m.mark !== 'keep') marks[String(i)] = { ...m, fixId: plan.fixId }; }
  return { ...doc, marks };
}

/** Staff display for a `staff:<email>` id: the first name only, never the address. */
export const staffName = (by: string | null | undefined) => {
  const s = String(by ?? '').replace(/^(staff|agent):/, '');
  if (!s) return 'staff';
  if (by?.startsWith('agent:')) return 'Reviewer Agent';
  const local = s.split('@')[0].split(/[._+-]/)[0] || 'staff';
  return local.charAt(0).toUpperCase() + local.slice(1).toLowerCase();
};
