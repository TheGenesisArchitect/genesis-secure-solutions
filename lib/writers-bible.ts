// Writer's Room Character Bible (genovus.character_bible/1), the PURE half: types, the measured idiolect (code, no
// model), the prompts and output schemas for the two generation passes, the VALIDATOR every generated bible and every
// studio seed passes before it is stored, the rebuild merge (a writer's edits and answers always survive), the
// version log, and the seed transform from genovus.character_profile/0.2.
// Built with Genovus Narrative Intelligence: evidence first (NI-101), causal spine (NI-102), time-scoped state
// (NI-103), directed relationships (NI-104), knowledge (NI-105), subtext with abstention (NI-106), culture only from
// the page (NI-107), plus anti-slop gates. The writer's script words are NEVER changed: the bible only suggests.
// No server imports: scripts/test-writers.mts runs these rules on synthetic data.
import type { ReadScript, RoomManifest } from './writers-core.ts';
import { formatET } from './writers-handlers.ts';

export const BIBLE_SCHEMA = 'genovus.character_bible/1';
export const BIBLE_HEAD_KEY = 'bible';
/** Open questions shown to the writer (operator 2026-12-13, first tier): the 2 that matter most per character, 4 for the
 *  whole script. Answered questions are always kept. */
export const BIBLE_Q_PER_CHARACTER = 2;
export const BIBLE_Q_SCRIPT = 4;
/** The questions to show: every answered one, then the first open ones up to the cap. */
export function visibleQuestions<T extends { answer?: string }>(qs: T[], cap: number): T[] {
  let open = 0;
  return qs.filter((q) => (q.answer ? true : open++ < cap));
}
export const BIBLE_USAGE_KEY = 'bible_usage';
export const BIBLE_DAILY_CAP = 3;
export const BIBLE_VERSIONS_CAP = 100;
export const BIBLE_STALE_MS = 15 * 60 * 1000;      // a build still "building" after this died with its function
export const BIBLE_EDIT_MAX = 2000;
export const BIBLE_ANSWER_MAX = 1000;
export const BIBLE_SCRIPT_MAX = 600_000;            // characters of script text for pass 1
export const BIBLE_BATCH_SCRIPT_MAX = 320_000;      // characters of script text per pass-2 batch
export const MAIN_BATCH = 3;                        // main characters per pass-2 call
export const REST_BATCH = 6;                        // everyone else per pass-2 call

// ---------------------------------------------------------------- types

export type Cite = { scene: number; quote: string };
export type ClaimKind = 'on_page' | 'our_reading' | 'writer';
/** One sentence of the bible and the lines of the script it stands on. A writer's own text carries kind 'writer'. */
export type Claim = { text: string; kind: ClaimKind; ev: Cite[] };
export type Measured = {
  stats: { lines: number; avg_words: number; question_rate: number; exclamation_rate: number; trail_rate: number };
  signature_words: string[];
  phrases: string[];
  how_they_address: Record<string, string>;
};
export type ArcPhase = { scenes: string; from: number; to: number; state: Claim[] };
export type Relationship = { text: Claim[]; turns_at?: number };
export type Knowledge = { kind: 'hides' | 'false_belief' | 'knows'; text: string; from_scene?: number; revealed_scene?: number; ev: Cite[]; by_writer?: true };
export type TurningPoint = { scene: number; want: string; obstacle: string; choice: string; consequence: string; quote: string };
export type Question = { id: string; text: string; answer?: string; answeredBy?: string; answeredAt?: string };
export type Suggestion = { id: string; scene?: number; text: string };
export type Evidence = { scene: number; quote: string; kind: 'on_page' | 'our_reading' };
export type BibleCharacter = {
  id: string; name: string; role?: 'main' | 'supporting' | 'minor';
  summary: Claim[];
  speech: { register: Claim[]; rhythm: Claim[]; tells: Claim[]; measured?: Measured };
  turning_points: TurningPoint[];
  arc: ArcPhase[];
  relationships: Record<string, Relationship>;
  knows_hides: Knowledge[];
  palette: string[];
  evidence: Evidence[];
  questions: Question[];
  suggestions: Suggestion[];
  edited_by_writer: Record<string, true>;
};
export type Bible = {
  schema: typeof BIBLE_SCHEMA; version: string; builtAt: string; source: 'studio_seed' | 'generated';
  story: Claim[];
  characters: Record<string, BibleCharacter>;
  open_questions: Question[];
  /** what the validator removed (staff/seed report only; never sent to a writer) */
  checks?: string[];
};

export type BibleEntry = {
  v: number; key: string; label: string; at: string; by: string;
  kind: 'build' | 'seed' | 'edit' | 'answer' | 'restore';
  characterId?: string; field?: string; from?: number; text?: string;
};
export type BuildRun = {
  id: string; state: 'building' | 'done' | 'failed'; by: string; startedAt: string; finishedAt?: string;
  progress: { done: number; total: number; stage: string };
  pages?: { done: number; total: number };
  error?: string; note?: string;
  /** staff only: the technical reason a build failed */
  detail?: string;
};
export type BibleHead = {
  schema: 'writers.bible_state/1';
  current: number | null;
  versions: BibleEntry[];
  build: BuildRun | null;
  /** startedAt of every build (the daily cap counts these; failed builds count, they cost the same) */
  builds: string[];
  performanceStale?: boolean;
  staleSince?: string;
};
export const EMPTY_HEAD: BibleHead = { schema: 'writers.bible_state/1', current: null, versions: [], build: null, builds: [] };

export const BUILD_STEPS = [
  'Reading your script',
  'Measuring how each character talks',
  'Mapping the story and its turning points',
  'Writing the character pages',
  'Checking every quote against your pages',
  'Saving your Character Bible',
] as const;

// ---------------------------------------------------------------- small helpers

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const s = (v: unknown) => (typeof v === 'string' ? v : '');
const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d{1,4}$/.test(v.trim()) ? Number(v.trim()) : NaN);
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TAGS = /\[[^\]]*\]/g;

/** Plain text: no HTML, no markdown emphasis, no control characters, single spaces, length-capped at a word. */
export function plain(v: unknown, max = 600): string {
  let t = s(v).replace(/<[^>]*>/g, ' ').replace(/\*\*|__|`/g, '').replace(/^#+\s*/, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
  if (t.length > max) { const cut = t.slice(0, max); t = cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 20)).replace(/[\s,;:]+$/, '') + '…'; }
  return t;
}

/** Quote normalization: performance [tags] out, curly quotes and dashes straightened, case and spacing folded. */
export function normQuote(x: string): string {
  return x.replace(TAGS, ' ').replace(/[‘’‛`´]/g, "'").replace(/[“”„]/g, '"')
    .replace(/[‐-―]/g, '-').replace(/…/g, '...').toLowerCase().replace(/\s+/g, ' ').replace(/ ([.,!?;:])/g, '$1').trim();
}
const edgeTrim = (p: string) => p.trim().replace(/^[\s"'.,!?;:()-]+|[\s"'.,!?;:()-]+$/g, '');

/** True when every fragment of the quote (split at ellipses) appears, in order, in the normalized scene text. */
export function quoteIn(quote: string, hay: string): boolean {
  const parts = normQuote(quote).split(/\.{3,}/).map(edgeTrim).filter((p) => p.length >= 2);
  if (!parts.length || parts.join('').length < 6) return false;
  let at = 0;
  for (const p of parts) { const k = hay.indexOf(p, at); if (k < 0) return false; at = k + p.length; }
  return true;
}

// ---------------------------------------------------------------- the script, as the bible reads it

export type CastMember = { id: string; name: string; lines: number };
export type BibleCtx = {
  cast: CastMember[];                         // manifest characters (never the narrator)
  byId: Map<string, CastMember>;
  byName: Map<string, CastMember>;            // lower-case display name -> member
  sceneText: Map<number, string>;             // normalized text of every row in the scene (writer's words only)
  scenes: number[];                           // scene numbers in order
  rowScene: Map<number, number>;              // script row i -> scene (seed conversion only)
  script: ReadScript;
  m: RoomManifest;
};

export function bibleCtx(m: RoomManifest, script: ReadScript): BibleCtx {
  const cast = m.characters.filter((c) => c.id !== 'narrator').map((c) => ({ id: c.id, name: c.name, lines: c.lines }));
  const raw = new Map<number, string[]>();
  const rowScene = new Map<number, number>();
  for (const l of script.lines) {
    rowScene.set(l.i, l.scene);
    if (!raw.has(l.scene)) raw.set(l.scene, []);
    raw.get(l.scene)!.push(l.text);
  }
  const sceneText = new Map([...raw].map(([n, t]) => [n, normQuote(t.join(' \n '))]));
  return {
    cast, byId: new Map(cast.map((c) => [c.id, c])), byName: new Map(cast.map((c) => [c.name.toLowerCase(), c])),
    sceneText, scenes: [...raw.keys()].sort((a, b) => a - b), rowScene, script, m,
  };
}

const nameOf = (ctx: BibleCtx, id: string) => ctx.byId.get(id)?.name ?? ctx.script.characters.find((c) => c.id === id)?.name ?? id;

/** One scene as the model reads it: "NAME: line", stage directions in parentheses; performance tags removed. */
export function sceneBlocks(ctx: BibleCtx): Map<number, string> {
  const titles = new Map(ctx.m.scenes.map((x) => [x.n, x.title]));
  const out = new Map<number, string[]>();
  for (const l of ctx.script.lines) {
    if (l.kind === 'music') continue;
    const text = l.text.replace(TAGS, ' ').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (!out.has(l.scene)) out.set(l.scene, [`=== Scene ${l.scene}${titles.get(l.scene) ? `: ${titles.get(l.scene)}` : ''} ===`]);
    const who = l.who.filter((w) => w !== 'narrator');
    if (l.kind === 'heading') out.get(l.scene)!.push(text);
    else if (l.kind === 'line' && who.length) out.get(l.scene)!.push(`${who.map((w) => nameOf(ctx, w).toUpperCase()).join(' & ')}: ${text}`);
    else out.get(l.scene)!.push(`(${text})`);
  }
  return new Map([...out].map(([n, x]) => [n, x.join('\n')]));
}

// ---------------------------------------------------------------- measured idiolect (code, no model)

const STOP = new Set(('a an the and or but if so to of in on at by for with from up down out over is am are was were be been being i me my mine ' +
  'you your yours he him his she her hers it its we us our they them their this that these those what which who whom whose ' +
  "do does did done have has had not no yes just like then than there here now very can could will would should shall may might must " +
  "i'm you're he's she's it's we're they're i've you've we've they've i'll you'll he'll she'll we'll they'll i'd you'd he'd she'd we'd they'd " +
  "don't doesn't didn't can't won't isn't aren't wasn't weren't haven't hasn't hadn't couldn't wouldn't shouldn't that's there's what's let's " +
  'all any some one two get got go going know think want say said see well oh okay ok as about into too also how when why where because').split(/\s+/));
const PET = new Set(['honey', 'baby', 'babe', 'sweetie', 'sweetheart', 'darling', 'dear', 'mama', 'mom', 'mommy', 'ma', 'dad', 'daddy', 'papa', 'pop',
  'man', 'girl', 'boy', 'kid', 'sir', "ma'am", 'bro', 'sis', 'love', 'doll', 'child', 'son', 'buddy', 'pal', 'grandma', 'grandpa', 'bubbie', 'sugar']);
const WORD = /[A-Za-z]+(?:'[A-Za-z]+)*/g;

type Spoken = { id: string; scene: number; text: string; idx: number };

function spokenLines(ctx: BibleCtx): Spoken[] {
  const out: Spoken[] = [];
  ctx.script.lines.forEach((l, idx) => {
    if (l.kind !== 'line' || l.who.length !== 1 || !ctx.byId.has(l.who[0])) return;
    const text = l.text.replace(TAGS, ' ').replace(/\s+/g, ' ').trim();
    if (text) out.push({ id: l.who[0], scene: l.scene, text, idx });
  });
  return out;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Per character, from their OWN lines in read/script.json: rates, signature words (log-odds with an informative
 *  Dirichlet prior against the rest of the cast), repeated phrases, and the terms they use to address others. */
export function measureCast(ctx: BibleCtx): Record<string, Measured> {
  const lines = spokenLines(ctx);
  const counts = new Map<string, Map<string, number>>();
  const casing = new Map<string, string>();
  const all = new Map<string, number>();
  for (const l of lines) {
    const c = counts.get(l.id) ?? new Map<string, number>(); counts.set(l.id, c);
    for (const w of l.text.match(WORD) ?? []) {
      const k = w.toLowerCase();
      c.set(k, (c.get(k) ?? 0) + 1); all.set(k, (all.get(k) ?? 0) + 1);
      if (!casing.has(k) || (casing.get(k) === casing.get(k)!.toLowerCase() && w !== k)) casing.set(k, w);
    }
  }
  const total = [...all.values()].reduce((a, b) => a + b, 0) || 1;
  const a0 = [...all.values()].reduce((a, b) => a + 0.1 * b + 0.01, 0);
  const names = new Set(ctx.cast.flatMap((c) => c.name.toLowerCase().split(/\s+/)));
  // n-grams per character (2-4 words, counted once per line)
  const grams = new Map<string, Map<string, number>>();
  const gramAll = new Map<string, number>();
  for (const l of lines) {
    const ws = (l.text.match(WORD) ?? []).map((w) => w.toLowerCase());
    const seen = new Set<string>();
    for (let n = 2; n <= 4; n++) for (let k = 0; k + n <= ws.length; k++) {
      const g = ws.slice(k, k + n);
      if (g.every((w) => STOP.has(w))) continue;
      seen.add(g.join(' '));
    }
    const m = grams.get(l.id) ?? new Map<string, number>(); grams.set(l.id, m);
    for (const g of seen) { m.set(g, (m.get(g) ?? 0) + 1); gramAll.set(g, (gramAll.get(g) ?? 0) + 1); }
  }
  // address: vocatives at the start ("Ave, ...") or the end of a clause (", honey.")
  const addr = new Map<string, Map<string, Map<string, number>>>();   // speaker -> addressee -> term -> count
  const sceneRows = ctx.script.lines;
  for (const l of lines) {
    const terms: string[] = [];
    const head = /^([A-Za-z][A-Za-z']+)[,!?]/.exec(l.text);
    if (head) terms.push(head[1]);
    for (const mm of l.text.matchAll(/,\s*([A-Za-z][A-Za-z']+)\s*(?=[.!?]|$)/g)) terms.push(mm[1]);
    if (!terms.length) continue;
    // the addressee: the nearest single other speaker before (else after) in the same scene
    let to: string | null = null;
    for (const dir of [-1, 1]) {
      for (let k = l.idx + dir; k >= 0 && k < sceneRows.length && sceneRows[k].scene === l.scene; k += dir) {
        const r = sceneRows[k];
        if (r.kind === 'line' && r.who.length === 1 && r.who[0] !== l.id && ctx.byId.has(r.who[0])) { to = r.who[0]; break; }
      }
      if (to) break;
    }
    if (!to) continue;
    const toName = nameOf(ctx, to).toLowerCase();
    for (const t of terms) {
      const k = t.toLowerCase();
      const parts = toName.split(/\s+/);
      if (parts.includes(k)) continue;   // their plain name says nothing about how this speaker talks
      const ok = PET.has(k) || (k.length >= 2 && parts.some((p) => p.startsWith(k) || (k.length >= 3 && p.slice(0, 2) === k.slice(0, 2))));
      if (!ok || nameOf(ctx, l.id).toLowerCase().split(/\s+/).includes(k)) continue;
      const a = addr.get(l.id) ?? new Map(); addr.set(l.id, a);
      const b = a.get(to) ?? new Map<string, number>(); a.set(to, b);
      const shown = PET.has(k) ? k : t[0].toUpperCase() + t.slice(1);
      b.set(shown, (b.get(shown) ?? 0) + 1);
    }
  }
  const out: Record<string, Measured> = {};
  for (const c of ctx.cast) {
    const own = lines.filter((l) => l.id === c.id);
    const n = own.length;
    const words = own.reduce((acc, l) => acc + (l.text.match(WORD)?.length ?? 0), 0);
    const mine = counts.get(c.id) ?? new Map<string, number>();
    const ni = [...mine.values()].reduce((a, b) => a + b, 0);
    const nj = total - ni;
    const scored: { w: string; z: number }[] = [];
    for (const [w, yi] of mine) {
      if (yi < 2 || STOP.has(w) || w.length < 2 || names.has(w)) continue;
      const yj = (all.get(w) ?? 0) - yi;
      const aw = 0.1 * (all.get(w) ?? 0) + 0.01;
      const d = Math.log((yi + aw) / Math.max(1e-9, ni + a0 - yi - aw)) - Math.log((yj + aw) / Math.max(1e-9, nj + a0 - yj - aw));
      const z = d / Math.sqrt(1 / (yi + aw) + 1 / (yj + aw));
      if (z > 1.0) scored.push({ w, z });
    }
    scored.sort((a, b) => b.z - a.z);
    const gm = grams.get(c.id) ?? new Map<string, number>();
    const phrases = [...gm].filter(([g, k]) => k >= 2 && k / (gramAll.get(g) ?? k) >= 0.6)
      .sort((a, b) => b[1] * b[0].split(' ').length - a[1] * a[0].split(' ').length).map(([g]) => g)
      .filter((g, k, list) => !list.slice(0, k).some((h) => h.includes(g) || g.includes(h))).slice(0, 4);
    const how: Record<string, string> = {};
    for (const [to, terms] of addr.get(c.id) ?? []) {
      const best = [...terms].sort((a, b) => b[1] - a[1])[0];
      const prefix = nameOf(ctx, to).toLowerCase().split(/\s+/).some((p) => p.startsWith(best[0].toLowerCase()));
      if (best && (best[1] >= 2 || prefix || PET.has(best[0]))) how[nameOf(ctx, to)] = best[0];
    }
    out[c.id] = {
      stats: {
        lines: n, avg_words: n ? Math.round((words / n) * 10) / 10 : 0,
        question_rate: n ? r2(own.filter((l) => l.text.includes('?')).length / n) : 0,
        exclamation_rate: n ? r2(own.filter((l) => l.text.includes('!')).length / n) : 0,
        trail_rate: n ? r2(own.filter((l) => /(\.\.\.|…|--|—)\s*["']?$/.test(l.text) || /—|--/.test(l.text)).length / n) : 0,
      },
      signature_words: scored.slice(0, 6).map((x) => casing.get(x.w) ?? x.w),
      phrases,
      how_they_address: how,
    };
  }
  return out;
}

/** "Their words: Ave · Noooo — about 9 words a line, 1 in 4 lines a question" (the compact line the room shows). */
export function measuredLine(x: Measured | undefined): string | null {
  if (!x || !x.stats.lines) return null;
  const parts: string[] = [];
  const words = [...x.signature_words.slice(0, 4), ...x.phrases.slice(0, 1).map((p) => `“${p}”`)];
  const rate = (r: number, what: string) => {
    if (r < 0.12) return null;
    const k = Math.max(2, Math.round(1 / r));
    return r >= 0.45 ? `about half their lines ${what}` : `1 in ${k} lines ${what}`;
  };
  const facts = [
    x.stats.avg_words ? `about ${Math.round(x.stats.avg_words)} words a line` : null,
    rate(x.stats.question_rate, 'a question'),
    rate(x.stats.exclamation_rate, 'an exclamation'),
    rate(x.stats.trail_rate, 'cut off or trailing'),
  ].filter(Boolean);
  if (words.length) parts.push(words.join(' · '));
  if (facts.length) parts.push(facts.join(', '));
  return parts.join(' — ') || null;
}

// ---------------------------------------------------------------- validator rules

export const SLOP = [
  'complex', 'multifaceted', 'multi-faceted', 'journey of self-discovery', 'strong-willed', 'heart of gold', 'larger than life', 'larger-than-life',
  'heart on (?:her|his|their) sleeve', 'navigates?', 'navigating', 'tapestry', 'testament to', 'at (?:its|her|his|their) core', 'force to be reckoned with',
  'delves?', 'nuanced', 'rich inner life', 'unwavering', 'embodies', 'quintessential', 'a beacon of', 'in a world where',
];
const SLOP_RE = new RegExp(`\\b(?:${SLOP.join('|')})\\b`, 'i');
export const isSlop = (t: string) => SLOP_RE.test(t);

const IDENTITY_TERMS = [
  'asian', 'latin[oax]', 'latine', 'hispanic', 'jewish', 'jew', 'muslim', 'arab(?:ic)?', 'african(?:[- ]american)?', 'caribbean', 'puerto ric(?:an|o)',
  'mexican', 'cuban', 'dominican', 'haitian', 'jamaican', 'japanese', 'chinese', 'korean', 'vietnamese', 'filipin[oa]', 'indian', 'irish', 'italian',
  'british', 'english', 'scottish', 'russian', 'ukrainian', 'polish', 'german', 'french', 'nigerian', 'middle[- ]eastern', 'bi-?racial', 'mixed[- ]race',
  'ethnic(?:ity)?', 'racial(?:ly)?', 'race', 'nationality', 'accent(?:ed|s)?', 'dialect(?:s)?', 'brogue', 'drawl', 'immigrant', 'southern', 'new york(?:er)?',
  'midwestern', 'brooklyn',
];
const IDENT_RE = new RegExp(`\\b(${IDENTITY_TERMS.join('|')})\\b|\\b(black|white|brown)\\s+(?:man|woman|men|women|girl|boy|guy|kid|family|families|people|person|american|father|mother|dad|mom|grandmother|grandfather|musician|girl)\\b|\\bis\\s+(black|white)\\b`, 'i');
/** The identity / accent / nationality term a sentence asserts, or null. */
export function identityTerm(t: string): string | null {
  const m = IDENT_RE.exec(t);
  return m ? (m[1] ?? m[2] ?? m[3] ?? m[0]).toLowerCase() : null;
}

const INTERNAL = /\b(?:pars(?:er|ed|ing)|speaker[ -]?ids?|voice[ -]?ids?|internal ids?|text[- ]to[- ]speech|tts|timeline|json|manifest|tagged (?:as|to)|our casting|casting (?:engine|internals)|speaker tags?)\b/i;
const SENT = new RegExp(String.raw`(?<=[.!?])\s+(?=["'(A-Z0-9])`);
const splitSentences = (t: string) => t.split(SENT);

/** Writer-facing text: manifest ids become names, row numbers go, sentences about our internals go. */
export function scrub(v: unknown, ctx: Pick<BibleCtx, 'cast'>, max = 600): string {
  let t = plain(v, 4000);
  for (const c of ctx.cast) if (/[_\d]/.test(c.id)) t = t.replace(new RegExp(`\\b${esc(c.id)}\\b`, 'g'), c.name);
  t = t.replace(/\(\s*(?:rows?\s*|r)\d+[^)]*\)/gi, '')
    .replace(/\b(?:rows?\s+\d+(?:\s*[-–]\s*\d+)?|r\d+(?:\s*[-–]\s*r?\d+)?)\b/gi, '')
    .replace(/\bsc\s?(\d+)/gi, 'Sc $1');
  t = splitSentences(t).filter((x) => !INTERNAL.test(x)).join(' ');
  t = t.replace(/\(\s*[,;]?\s*\)/g, '').replace(/\s+([,.;:!?])/g, '$1').replace(/([,;])\1+/g, '$1').replace(/\s+/g, ' ').trim();
  return plain(t, max);
}

let idCounter = 0;
export const makeQid = (prefix: string, rand?: () => string) => `${prefix}${rand ? rand() : (Date.now().toString(36) + (idCounter++).toString(36)).slice(-8)}`;

// ---------------------------------------------------------------- validate a whole bible

type RawCite = { scene?: unknown; quote?: unknown };
type ValOpts = { generated: boolean; rand?: () => string };

export type ValidationReport = { checks: string[]; dropped: Record<string, number> };

function cites(list: unknown, ctx: BibleCtx, maxScene?: number): { ok: Cite[]; leaked: boolean; bad: number } {
  const ok: Cite[] = [];
  let leaked = false, bad = 0;
  for (const c of arr(list) as RawCite[]) {
    if (!isRec(c)) { bad++; continue; }
    const scene = int(c.scene), quote = plain(c.quote, 400).replace(TAGS, '').trim();
    const hay = ctx.sceneText.get(scene);
    if (!hay || !quote || !quoteIn(quote, hay)) { bad++; continue; }
    if (maxScene !== undefined && scene > maxScene) { leaked = true; continue; }
    if (!ok.some((x) => x.scene === scene && x.quote === quote)) ok.push({ scene, quote });
  }
  return { ok: ok.slice(0, 4), leaked, bad };
}

/** Is there at least one concrete story fact (another character, or a content word from its own cited lines)? */
function specific(text: string, ev: Cite[], self: CastMember, ctx: BibleCtx): boolean {
  const own = new Set(self.name.toLowerCase().split(/\s+/));
  for (const c of ctx.cast) if (c.id !== self.id && new RegExp(`\\b${esc(c.name.split(/\s+/)[0])}\\b`).test(text)) return true;
  const quoteWords = new Set(ev.flatMap((c) => normQuote(c.quote).match(/[a-z']{4,}/g) ?? []));
  return (normQuote(text).match(/[a-z']{4,}/g) ?? []).some((w) => !STOP.has(w) && !own.has(w) && quoteWords.has(w));
}

type ClaimOpts = { max: number; textMax?: number; distinct?: boolean; specific?: boolean; maxScene?: number; field: string };

function claims(list: unknown, ctx: BibleCtx, self: CastMember, o: ClaimOpts, rep: ValidationReport, moved: string[], opts: ValOpts, support: Cite[] = []): Claim[] {
  const out: Claim[] = [];
  const drop = (why: string) => { rep.dropped[why] = (rep.dropped[why] ?? 0) + 1; };
  for (const raw of arr(list)) {
    const r = isRec(raw) ? raw : typeof raw === 'string' ? { text: raw } : null;
    if (!r) continue;
    if (r.kind === 'writer') { const t = plain(r.text, BIBLE_EDIT_MAX); if (t) out.push({ text: t, kind: 'writer', ev: [] }); continue; }
    const text = scrub(r.text, ctx, o.textMax ?? 400);
    if (!text) { drop('internal or empty'); continue; }
    if (isSlop(text)) { drop('generic phrasing'); rep.checks.push(`${self.name} ${o.field}: generic phrasing dropped`); continue; }
    const c = cites(r.ev, ctx, o.maxScene);
    if (c.leaked) { drop('future leakage'); rep.checks.push(`${self.name} ${o.field}: a phase cited a later scene; dropped`); continue; }
    const kind: ClaimKind = r.kind === 'our_reading' ? 'our_reading' : 'on_page';
    const term = identityTerm(text);
    if (term && !(kind === 'on_page' ? c.ok : []).concat(support).some((x) => normQuote(x.quote).includes(term))) {
      drop('identity without page evidence');
      moved.push(`The page doesn't say this, so we left it out of ${self.name}'s page: "${text}" Is it true to ${self.name}?`);
      continue;
    }
    if (!c.ok.length) { drop('no evidence'); continue; }
    if (o.distinct && opts.generated && plain(r.distinct, 300).length < 8) { drop('swap test'); continue; }
    if (o.specific && !specific(text, c.ok, self, ctx)) { drop('not specific'); continue; }
    out.push({ text, kind, ev: c.ok });
    if (out.length >= o.max) break;
  }
  return out;
}

const EDIT_KEY = /^(?:summary|speech\.(?:register|rhythm|tells)|palette|knows_hides|arc\.\d{1,2}|rel\..{1,80})$/;
const clamp = (n: number, ctx: BibleCtx) => (ctx.sceneText.has(n) ? n : undefined);

function validChar(raw: Record<string, unknown>, ctx: BibleCtx, measured: Measured | undefined, rep: ValidationReport, opts: ValOpts): BibleCharacter | null {
  const self = ctx.byId.get(s(raw.id));
  if (!self) { rep.checks.push(`dropped a character that is not in this room's cast`); rep.dropped['unknown character'] = (rep.dropped['unknown character'] ?? 0) + 1; return null; }
  const moved: string[] = [];
  const sp = isRec(raw.speech) ? raw.speech : {};
  const edited: Record<string, true> = {};
  if (isRec(raw.edited_by_writer)) for (const [k, v] of Object.entries(raw.edited_by_writer)) if (v === true && EDIT_KEY.test(k)) edited[k] = true;
  // the character's own on-page evidence (seeds carry a list) may support an identity statement
  const support = cites((arr(raw.evidence) as unknown[]).filter((e) => isRec(e) && e.kind !== 'our_reading'), ctx).ok;
  const C = (list: unknown, o: ClaimOpts) => claims(list, ctx, self, o, rep, moved, opts, support);

  const summary = C(raw.summary, { max: 4, textMax: 400, distinct: true, specific: true, field: 'summary' });
  const speech = {
    register: C(sp.register, { max: 3, distinct: true, field: 'speech' }),
    rhythm: C(sp.rhythm, { max: 3, distinct: true, field: 'speech' }),
    tells: C(sp.tells, { max: 3, distinct: true, field: 'speech' }),
    ...(measured ? { measured } : {}),
  };
  const turning_points: TurningPoint[] = [];
  for (const t of arr(raw.turning_points)) {
    if (!isRec(t)) continue;
    const scene = int(t.scene), quote = plain(t.quote, 300);
    const hay = ctx.sceneText.get(scene);
    const parts = ['want', 'obstacle', 'choice', 'consequence'].map((k) => scrub(t[k], ctx, 240));
    if (!hay || !quoteIn(quote, hay) || parts.some((p) => !p) || parts.some(isSlop) || parts.some((p) => identityTerm(p))) { rep.dropped['turning point'] = (rep.dropped['turning point'] ?? 0) + 1; continue; }
    turning_points.push({ scene, want: parts[0], obstacle: parts[1], choice: parts[2], consequence: parts[3], quote });
    if (turning_points.length >= 6) break;
  }
  turning_points.sort((a, b) => a.scene - b.scene);

  const arc: ArcPhase[] = [];
  for (const p of arr(raw.arc)) {
    if (!isRec(p)) continue;
    const from = int(p.from), to = int(p.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) continue;
    const state = C(p.state, { max: 3, textMax: 320, maxScene: to, field: 'arc' });
    if (!state.length) continue;
    arc.push({ scenes: from === to ? String(from) : `${from}-${to}`, from, to, state });
  }
  arc.sort((a, b) => a.from - b.from);

  const relationships: Record<string, Relationship> = {};
  const rels: [string, unknown, unknown][] = Array.isArray(raw.relationships)
    ? (raw.relationships as unknown[]).filter(isRec).map((r) => [s(r.with), r.text, r.turns_at])
    : isRec(raw.relationships) ? Object.entries(raw.relationships).map(([k, v]) => [k, isRec(v) ? v.text : v, isRec(v) ? v.turns_at : undefined]) : [];
  for (const [who, text, turns] of rels) {
    const other = ctx.byId.get(who) ?? ctx.byName.get(who.toLowerCase());
    if (!other || other.id === self.id || relationships[other.name]) continue;
    const t = C(text, { max: 3, textMax: 320, field: 'relationship' });
    if (!t.length) continue;
    const ta = clamp(int(turns), ctx);
    relationships[other.name] = { text: t, ...(ta !== undefined ? { turns_at: ta } : {}) };
    if (Object.keys(relationships).length >= 12) break;
  }

  const knows_hides: Knowledge[] = [];
  for (const k of arr(raw.knows_hides)) {
    if (!isRec(k)) continue;
    const kind = k.kind === 'false_belief' || k.kind === 'knows' ? k.kind : 'hides';
    if (k.by_writer === true) { const t = plain(k.text, BIBLE_EDIT_MAX); if (t) knows_hides.push({ kind, text: t, ev: [], by_writer: true }); continue; }
    const text = scrub(k.text, ctx, 360);
    if (!text || isSlop(text)) continue;
    const c = cites(k.ev, ctx);
    if (!c.ok.length) { rep.dropped['no evidence'] = (rep.dropped['no evidence'] ?? 0) + 1; continue; }
    const term = identityTerm(text);
    if (term && !c.ok.concat(support).some((x) => normQuote(x.quote).includes(term))) { moved.push(`The page doesn't say this, so we left it out of ${self.name}'s page: "${text}" Is it true to ${self.name}?`); continue; }
    const from = clamp(int(k.from_scene), ctx) ?? Math.min(...c.ok.map((x) => x.scene));
    const rev = clamp(int(k.revealed_scene), ctx);
    knows_hides.push({ kind, text, from_scene: from, ...(rev !== undefined && rev >= from ? { revealed_scene: rev } : {}), ev: c.ok });
    if (knows_hides.length >= 6) break;
  }

  const palette = [...new Set(arr(raw.palette).map((p) => scrub(p, ctx, 24).toLowerCase()).filter((p) => p && !isSlop(p) && !identityTerm(p) && !/[.!?]/.test(p)))].slice(0, 12);

  const prevQ = arr(raw.questions).map((q) => (isRec(q) ? q : typeof q === 'string' ? { text: q } : null)).filter((q): q is Record<string, unknown> => !!q);
  const questions: Question[] = [];
  for (const q of prevQ) {
    const answered = typeof q.answer === 'string' && q.answer.trim();
    const text = answered ? plain(q.text, 500) : scrub(q.text, ctx, 400);
    if (!text) continue;
    const id = typeof q.id === 'string' && /^[a-z0-9]{2,24}$/.test(q.id) ? q.id : makeQid('q', opts.rand);
    questions.push({ id, text, ...(answered ? { answer: plain(q.answer, BIBLE_ANSWER_MAX), ...(typeof q.answeredBy === 'string' ? { answeredBy: q.answeredBy } : {}), ...(typeof q.answeredAt === 'string' ? { answeredAt: q.answeredAt } : {}) } : {}) });
  }
  for (const t of moved) if (!questions.some((q) => q.text === t)) questions.push({ id: makeQid('q', opts.rand), text: plain(t, 500) });
  const answeredQ = questions.filter((q) => q.answer);
  const openQ = questions.filter((q) => !q.answer).slice(0, BIBLE_Q_PER_CHARACTER);

  const suggestions: Suggestion[] = [];
  for (const g of arr(raw.suggestions)) {
    if (!isRec(g)) continue;
    const scene = clamp(int(g.scene), ctx);
    const text = scrub(g.text, ctx, 400);
    if (scene === undefined || !text || isSlop(text) || identityTerm(text)) { rep.dropped.suggestion = (rep.dropped.suggestion ?? 0) + 1; continue; }
    suggestions.push({ id: typeof g.id === 'string' && /^[a-z0-9]{2,24}$/.test(g.id) ? g.id : makeQid('s', opts.rand), scene, text });
    if (suggestions.length >= 3) break;
  }

  const evidence: Evidence[] = [];
  const pool: [Claim[], 'on_page' | 'our_reading' | null][] = [[summary, null], [speech.register, null], [speech.rhythm, null], [speech.tells, null],
    ...arc.map((p): [Claim[], null] => [p.state, null]), ...Object.values(relationships).map((r): [Claim[], null] => [r.text, null])];
  for (const [list] of pool) for (const c of list) for (const e of c.ev) {
    if (c.kind === 'writer' || evidence.some((x) => x.scene === e.scene && x.quote === e.quote)) continue;
    evidence.push({ scene: e.scene, quote: e.quote, kind: c.kind });
  }
  for (const k of knows_hides) for (const e of k.ev) if (!evidence.some((x) => x.scene === e.scene && x.quote === e.quote)) evidence.push({ ...e, kind: 'on_page' });
  for (const t of turning_points) if (!evidence.some((x) => x.scene === t.scene && x.quote === t.quote)) evidence.push({ scene: t.scene, quote: t.quote, kind: 'on_page' });
  // seeds carry their own evidence list as well
  for (const e of cites(raw.evidence, ctx).ok) if (!evidence.some((x) => x.scene === e.scene && x.quote === e.quote)) {
    const k = (arr(raw.evidence) as Record<string, unknown>[]).find((x) => isRec(x) && x.quote === e.quote)?.kind;
    evidence.push({ ...e, kind: k === 'our_reading' ? 'our_reading' : 'on_page' });
  }
  evidence.sort((a, b) => a.scene - b.scene);

  const role = raw.role === 'main' || raw.role === 'supporting' || raw.role === 'minor' ? raw.role : undefined;
  return {
    id: self.id, name: self.name, ...(role ? { role } : {}),
    summary, speech, turning_points, arc, relationships, knows_hides, palette, evidence: evidence.slice(0, 14),
    questions: [...answeredQ, ...openQ], suggestions, edited_by_writer: edited,
  };
}

const contentTokens = (c: BibleCharacter) => new Set([...c.speech.register, ...c.speech.rhythm, ...c.speech.tells]
  .flatMap((x) => normQuote(x.text).match(/[a-z']{3,}/g) ?? []).filter((w) => !STOP.has(w)));
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let k = 0;
  for (const x of a) if (b.has(x)) k++;
  return k / (a.size + b.size - k);
}

/** The gate every bible passes before storage (generated builds AND studio seeds). Pure. */
export function validateBible(raw: unknown, ctx: BibleCtx, opts: ValOpts & { at: string; source: Bible['source']; measured?: Record<string, Measured> }): { bible: Bible; report: ValidationReport } {
  const rep: ValidationReport = { checks: [], dropped: {} };
  const r = isRec(raw) ? raw : {};
  const chars: Record<string, BibleCharacter> = {};
  const rawChars = isRec(r.characters) ? Object.values(r.characters) : arr(r.characters);
  for (const c of rawChars) {
    if (!isRec(c)) continue;
    if (chars[s(c.id)]) continue;
    const v = validChar(c, ctx, opts.measured?.[s(c.id)] ?? (isRec(c.speech) && isRec(c.speech.measured) ? (c.speech.measured as Measured) : undefined), rep, opts);
    if (v) chars[v.id] = v;
  }
  // SWAP TEST in code: two speech sections that are near-duplicates are not describing two different people
  const list = Object.values(chars);
  for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
    const A = list[a], B = list[b];
    if (jaccard(contentTokens(A), contentTokens(B)) > 0.5) {
      const minor = (ctx.byId.get(A.id)?.lines ?? 0) < (ctx.byId.get(B.id)?.lines ?? 0) ? A : B;
      for (const f of ['register', 'rhythm', 'tells'] as const) if (!minor.edited_by_writer[`speech.${f}`]) minor.speech[f] = [];
      rep.checks.push(`${A.name} and ${B.name}: speech read the same; ${minor.name}'s was cleared (swap test)`);
      rep.dropped['swap test'] = (rep.dropped['swap test'] ?? 0) + 1;
    }
  }
  const self: CastMember = { id: '', name: '', lines: 0 };
  const sink: string[] = [];
  const story = claims(r.story, ctx, self, { max: 4, textMax: 500, field: 'story' }, rep, sink, { ...opts, generated: false });
  const oq: Question[] = [];
  for (const q of arr(r.open_questions)) {
    const o = isRec(q) ? q : { text: q };
    const answered = typeof o.answer === 'string' && o.answer.trim();
    const text = answered ? plain(o.text, 500) : scrub(o.text, ctx, 500);
    if (!text) { rep.dropped['internal question'] = (rep.dropped['internal question'] ?? 0) + 1; continue; }
    oq.push({ id: typeof o.id === 'string' && /^[a-z0-9]{2,24}$/.test(o.id) ? o.id : makeQid('q', opts.rand), text,
      ...(answered ? { answer: plain(o.answer, BIBLE_ANSWER_MAX), ...(typeof o.answeredBy === 'string' ? { answeredBy: o.answeredBy } : {}), ...(typeof o.answeredAt === 'string' ? { answeredAt: o.answeredAt } : {}) } : {}) });
  }
  return {
    bible: {
      schema: BIBLE_SCHEMA, version: typeof r.version === 'string' ? r.version.slice(0, 12) : '1.0', builtAt: opts.at, source: opts.source,
      story, characters: chars, open_questions: [...oq.filter((q) => q.answer), ...oq.filter((q) => !q.answer).slice(0, BIBLE_Q_SCRIPT)], checks: rep.checks.slice(0, 200),
    },
    report: rep,
  };
}

// ---------------------------------------------------------------- writer edits and the rebuild merge

export function editableField(field: string): boolean { return EDIT_KEY.test(field); }

/** Apply a writer's edit to one field; returns the new character or an error string. Never touches the script. */
export function applyEdit(ch: BibleCharacter, field: string, value: string, ctx: Pick<BibleCtx, 'cast'>): BibleCharacter | string {
  if (!EDIT_KEY.test(field)) return 'That part of the bible cannot be edited.';
  const v = plain(value, BIBLE_EDIT_MAX);
  const claim = v ? [{ text: v, kind: 'writer' as const, ev: [] }] : [];
  const next: BibleCharacter = JSON.parse(JSON.stringify(ch));
  if (field === 'summary') next.summary = claim;
  else if (field.startsWith('speech.')) next.speech[field.slice(7) as 'register' | 'rhythm' | 'tells'] = claim;
  else if (field === 'palette') next.palette = [...new Set(value.split(/[,\n]/).map((x) => plain(x, 24).toLowerCase()).filter(Boolean))].slice(0, 12);
  else if (field === 'knows_hides') next.knows_hides = value.split(/\n+/).map((x) => plain(x, 500)).filter(Boolean).slice(0, 8).map((text) => ({ kind: 'hides' as const, text, ev: [], by_writer: true as const }));
  else if (field.startsWith('arc.')) {
    const k = Number(field.slice(4));
    if (!next.arc[k]) return 'That part of the arc is no longer there. Refresh and try again.';
    next.arc[k] = { ...next.arc[k], state: claim };
  } else {
    const name = field.slice(4);
    const other = ctx.cast.find((c) => c.name === name);
    if (!other || other.id === ch.id) return 'Choose a character from this script.';
    if (claim.length) next.relationships[name] = { ...(next.relationships[name] ?? {}), text: claim };
    else delete next.relationships[name];
  }
  next.edited_by_writer = { ...next.edited_by_writer, [field]: true };
  return next;
}

/** Rebuild: the new reading wins EXCEPT where the writer edited (field kept as theirs) or answered (answer kept). */
export function mergeRebuild(prev: Bible | null, next: Bible): Bible {
  if (!prev) return next;
  const chars: Record<string, BibleCharacter> = {};
  for (const [id, n] of Object.entries(next.characters)) {
    const p = prev.characters[id];
    if (!p) { chars[id] = n; continue; }
    const c: BibleCharacter = JSON.parse(JSON.stringify(n));
    for (const k of Object.keys(p.edited_by_writer ?? {})) {
      if (k === 'summary') c.summary = p.summary;
      else if (k.startsWith('speech.')) { const f = k.slice(7) as 'register' | 'rhythm' | 'tells'; c.speech[f] = p.speech[f]; }
      else if (k === 'palette') c.palette = p.palette;
      else if (k === 'knows_hides') c.knows_hides = p.knows_hides;
      else if (k.startsWith('arc.')) c.arc = p.arc;
      else if (k.startsWith('rel.')) { const name = k.slice(4); if (p.relationships[name]) c.relationships[name] = p.relationships[name]; }
    }
    c.edited_by_writer = { ...p.edited_by_writer };
    const answered = p.questions.filter((q) => q.answer);
    c.questions = [...answered, ...c.questions.filter((q) => !q.answer && !answered.some((a) => a.text === q.text))];
    chars[id] = c;
  }
  // a character the new reading left out keeps the writer's work on them
  for (const [id, p] of Object.entries(prev.characters)) {
    if (chars[id]) continue;
    if (Object.keys(p.edited_by_writer ?? {}).length || p.questions.some((q) => q.answer)) chars[id] = p;
  }
  const answered = prev.open_questions.filter((q) => q.answer);
  return { ...next, characters: chars, open_questions: [...answered, ...next.open_questions.filter((q) => !q.answer && !answered.some((a) => a.text === q.text))] };
}

export function answerQuestion(b: Bible, characterId: string | null, questionId: string, answer: string, by: string, at: string): Bible | string {
  const text = plain(answer, BIBLE_ANSWER_MAX);
  if (!text) return 'Write an answer first.';
  const next: Bible = JSON.parse(JSON.stringify(b));
  const list = characterId ? next.characters[characterId]?.questions : next.open_questions;
  const q = list?.find((x) => x.id === questionId);
  if (!q) return 'That question is no longer in the bible. Refresh and try again.';
  q.answer = text; q.answeredBy = by; q.answeredAt = at;
  return next;
}

// ---------------------------------------------------------------- the version log (room state 'bible')

export function readHead(v: unknown): BibleHead {
  if (!isRec(v) || v.schema !== 'writers.bible_state/1') return { ...EMPTY_HEAD, versions: [], builds: [] };
  return {
    schema: 'writers.bible_state/1',
    current: typeof v.current === 'number' ? v.current : null,
    versions: arr(v.versions).filter((e): e is BibleEntry => isRec(e) && typeof e.v === 'number' && typeof e.key === 'string'),
    build: isRec(v.build) && typeof v.build.id === 'string' ? (v.build as BuildRun) : null,
    builds: arr(v.builds).filter((x): x is string => typeof x === 'string'),
    ...(v.performanceStale === true ? { performanceStale: true } : {}),
    ...(typeof v.staleSince === 'string' ? { staleSince: v.staleSince } : {}),
  };
}

/** A "building" record older than BIBLE_STALE_MS died with its function: it reads as failed, and a new build may start. */
export function effectiveBuild(h: BibleHead, nowMs: number): BuildRun | null {
  const b = h.build;
  if (!b || b.state !== 'building') return b;
  const t = Date.parse(b.startedAt);
  if (Number.isFinite(t) && nowMs - t > BIBLE_STALE_MS) return { ...b, state: 'failed', error: 'This build stopped before it finished. Please build again.' };
  return b;
}

const etDay = (ms: number) => formatET(ms).slice(0, 10);
export function buildsToday(h: BibleHead, nowMs: number): number {
  const today = etDay(nowMs);
  return h.builds.filter((x) => { const t = Date.parse(x); return Number.isFinite(t) && etDay(t) === today; }).length;
}
export const BIBLE_CAP_MSG = `You've built your Character Bible ${BIBLE_DAILY_CAP} times today, the most in one day. You can keep editing it, and build again tomorrow.`;
export const BIBLE_BUSY_MSG = 'Your Character Bible is being built right now. It will appear here when it is ready.';

/** Single flight + daily cap. The caller writes the result with the head's ETag, so two clicks can't both win. */
export function claimBuild(h: BibleHead, nowMs: number, id: string, by: string): { head: BibleHead } | { status: number; error: string } {
  const cur = effectiveBuild(h, nowMs);
  if (cur?.state === 'building') return { status: 409, error: BIBLE_BUSY_MSG };
  if (buildsToday(h, nowMs) >= BIBLE_DAILY_CAP) return { status: 429, error: BIBLE_CAP_MSG };
  const at = new Date(nowMs).toISOString();
  return {
    head: {
      ...h,
      build: { id, state: 'building', by, startedAt: at, progress: { done: 0, total: BUILD_STEPS.length, stage: BUILD_STEPS[0] } },
      builds: [...h.builds.filter((x) => nowMs - Date.parse(x) < 3 * 86400_000), at],
    },
  };
}

/** Version labels: a build bumps the major (1.0, 2.0); a seed starts at 0.1; edits, answers and restores bump the minor. */
export function nextLabel(prev: string | null, kind: BibleEntry['kind']): string {
  if (kind === 'seed') return prev ? nextLabel(prev, 'edit') : '0.1';
  const m = /^(\d+)\.(\d+)$/.exec(prev ?? '');
  const [maj, min] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  if (kind === 'build') return `${maj + 1}.0`;
  return `${maj}.${min + 1}`;
}

export function appendVersion(h: BibleHead, e: BibleEntry): BibleHead {
  const versions = [...h.versions, e];
  return { ...h, current: e.v, versions: versions.slice(-BIBLE_VERSIONS_CAP) };
}
export const nextVersion = (h: BibleHead) => (h.versions.length ? h.versions[h.versions.length - 1].v : 0) + 1;

/** What the room may see: the current bible (no validator notes), the build (no technical detail), the version list
 *  (no emails), and how many builds are left today. Usage and cost are never here. */
export function writerBibleView(h: BibleHead, doc: Bible | null, nowMs: number, names: Map<string, string>) {
  const b = effectiveBuild(h, nowMs);
  const { checks: _c, ...rest } = doc ?? ({} as Bible);
  const noBy = (qs: Question[]) => qs.map(({ answeredBy: _b, ...q }) => q);
  const bible = doc ? { ...rest, open_questions: noBy(rest.open_questions ?? []),
    characters: Object.fromEntries(Object.entries(rest.characters ?? {}).map(([k, c]) => [k, { ...c, questions: noBy(c.questions ?? []) }])) } : null;
  const build = b ? (({ detail: _d, by: _by, ...rest }) => rest)(b) : null;
  return {
    build,
    current: h.current,
    versions: h.versions.map((e) => ({ v: e.v, label: e.label, at: e.at, kind: e.kind, ...(e.characterId ? { character: names.get(e.characterId) ?? '' } : {}), ...(e.field ? { field: e.field } : {}), ...(e.from ? { from: e.from } : {}) })),
    bible: doc ? (bible as Omit<Bible, 'checks'>) : null,
    buildsLeft: Math.max(0, BIBLE_DAILY_CAP - buildsToday(h, nowMs)),
    performanceStale: !!h.performanceStale,
  };
}
export type BibleView = ReturnType<typeof writerBibleView>;

// ---------------------------------------------------------------- room actions

export type BibleAction =
  | { action: 'build_bible' }
  | { action: 'edit_bible'; characterId: string; field: string; value: string }
  | { action: 'answer_question'; characterId?: string; questionId: string; answer: string }
  | { action: 'restore_bible'; version: number };

export function validateBibleAction(b: unknown): { ok: true; a: BibleAction } | { ok: false; error: string } {
  if (!isRec(b)) return { ok: false, error: 'bad request' };
  switch (b.action) {
    case 'build_bible': return { ok: true, a: { action: 'build_bible' } };
    case 'edit_bible': {
      if (typeof b.characterId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(b.characterId)) return { ok: false, error: 'unknown character' };
      if (typeof b.field !== 'string' || !EDIT_KEY.test(b.field)) return { ok: false, error: 'That part of the bible cannot be edited.' };
      if (typeof b.value !== 'string') return { ok: false, error: 'value must be text' };
      if (b.value.length > BIBLE_EDIT_MAX) return { ok: false, error: `Up to ${BIBLE_EDIT_MAX.toLocaleString('en-US')} characters.` };
      return { ok: true, a: { action: 'edit_bible', characterId: b.characterId, field: b.field, value: b.value } };
    }
    case 'answer_question': {
      if (typeof b.questionId !== 'string' || !/^[a-z0-9]{2,24}$/.test(b.questionId)) return { ok: false, error: 'unknown question' };
      if (b.characterId !== undefined && b.characterId !== null && (typeof b.characterId !== 'string' || !b.characterId)) return { ok: false, error: 'unknown character' };
      if (typeof b.answer !== 'string' || !b.answer.trim()) return { ok: false, error: 'Write an answer first.' };
      if (b.answer.length > BIBLE_ANSWER_MAX) return { ok: false, error: `Answers are up to ${BIBLE_ANSWER_MAX.toLocaleString('en-US')} characters.` };
      return { ok: true, a: { action: 'answer_question', ...(typeof b.characterId === 'string' ? { characterId: b.characterId } : {}), questionId: b.questionId, answer: b.answer } };
    }
    case 'restore_bible': {
      if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 1) return { ok: false, error: 'unknown version' };
      return { ok: true, a: { action: 'restore_bible', version: b.version } };
    }
    default: return { ok: false, error: 'unknown action' };
  }
}

// ---------------------------------------------------------------- generation: prompts and output schemas

export const BIBLE_SYSTEM = `You are the story editor of a writers' studio, writing a CHARACTER BIBLE for the writer of the script you \
are given. The bible serves the writer: it shows how each character works on the page and where the script could \
go deeper. It never rewrites the script and never proposes replacement dialogue.

Genovus Narrative Intelligence rules you never break:
- EVIDENCE FIRST (NI-101). Every sentence you write carries evidence: one or more {scene, quote} where quote is \
copied character for character from that scene (a few words to one sentence; use "..." to skip words). Mark each \
sentence on_page (the script states or shows it) or our_reading (your interpretation of what the page shows). A \
sentence you cannot support with a quote, do not write.
- CAUSAL SPINE (NI-102). For main characters, the arc is built from turning points: want -> obstacle -> choice -> \
consequence, each at a cited scene. Not adjectives.
- TIME-SCOPED STATE (NI-103). Arc phases are scene ranges. A phase may only cite scenes inside its range and may not \
state anything the character learns later.
- DIRECTED RELATIONSHIPS (NI-104). A toward B is written on A and may differ from B toward A (power, trust, warmth). \
Name the scene where it turns (0 if it never does).
- KNOWLEDGE (NI-105). Secrets, things known, false beliefs: the scene it starts and the scene it is revealed (0 if never).
- SUBTEXT WITH ABSTENTION (NI-106). Where intent is ambiguous, do not assert it: ask the writer a question instead.
- CULTURE (NI-107). Identity, ethnicity, nationality, accent or dialect only when the page states it, quoted. \
Never infer from a name or appearance. Otherwise ask the writer.
- SPECIFIC, NEVER GENERIC. Name people, places, objects and events from the script. Banned: complex, multifaceted, \
journey of self-discovery, strong-willed, heart of gold, larger than life, wears her heart on her sleeve, navigates, \
tapestry, testament to, at its core, a force to be reckoned with, nuanced, unwavering, embodies.
- SWAP TEST. For every summary and speech sentence, fill "distinct": how this sentence would be FALSE of the most \
similar castmate (name them). If it would be just as true of them, rewrite it until it is not.
- Use display names only (the names in the cast list), never ids, row numbers or anything about how the script was \
processed, voiced or cast. Plain text, no markdown.
- Suggestions are where the script could deepen this character (an arc without a turn, a relationship never tested, \
a voice that flattens). Each cites a scene. Suggest, never rewrite: no replacement lines.

The quality bar (from a real profile, The Bag Lady, scene 58):
  Avery, speech.tells: {"text": "When feelings surface she snaps back into business: after asking Josie whether the people \
she helps really change, she pops right back into work mode.", "kind": "on_page", "ev": [{"scene": 58, "quote": "Do you \
think the people I help really change?"}], "distinct": "Josie does the opposite: she drops into concern the instant Avery \
is hurting."}
  Josie, speech.register: {"text": "Talks fast and explains too much, sales-floor energy that turns practical the moment \
money is at stake: 'We are climbing out of debt as we speak.'", "kind": "on_page", "ev": [{"scene": 58, "quote": "We are \
climbing out of debt as we speak."}], "distinct": "Avery is measured and private; Josie performs everything out loud."}
Measured speech statistics are given for each character: ground the speech description in those numbers and words.`;

const S = { type: 'string' } as const;
const I = { type: 'integer' } as const;
const citeS = { type: 'array', items: { type: 'object', additionalProperties: false, required: ['scene', 'quote'], properties: { scene: I, quote: S } } };
const claimS = { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'kind', 'ev'], properties: { text: S, kind: { type: 'string', enum: ['on_page', 'our_reading'] }, ev: citeS } } };
const claimDS = { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'kind', 'ev', 'distinct'], properties: { text: S, kind: { type: 'string', enum: ['on_page', 'our_reading'] }, ev: citeS, distinct: S } } };

export function spineSchema(ids: string[]) {
  return {
    type: 'object', additionalProperties: false, required: ['story', 'characters', 'open_questions'],
    properties: {
      story: claimS,
      characters: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'role', 'turning_points'], properties: {
        id: { type: 'string', enum: ids }, role: { type: 'string', enum: ['main', 'supporting', 'minor'] },
        turning_points: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['scene', 'want', 'obstacle', 'choice', 'consequence', 'quote'],
          properties: { scene: I, want: S, obstacle: S, choice: S, consequence: S, quote: S } } },
      } } },
      open_questions: { type: 'array', items: S },
    },
  };
}

export function characterSchema(_batchIds: string[], _allIds: string[]) {
  // Kept deliberately small: the structured-output grammar has a size limit, so shared shapes live in $defs and ids are
  // plain strings (the validator drops any id that is not in this batch / this cast).
  const ref = (n: string) => ({ $ref: `#/$defs/${n}` });
  const arr = (n: string) => ({ type: 'array', items: ref(n) });
  return {
    $defs: {
      cite: { type: 'object', additionalProperties: false, required: ['scene', 'quote'], properties: { scene: I, quote: S } },
      claim: { type: 'object', additionalProperties: false, required: ['text', 'kind', 'ev'], properties: { text: S, kind: { type: 'string', enum: ['on_page', 'our_reading'] }, ev: arr('cite') } },
      claimD: { type: 'object', additionalProperties: false, required: ['text', 'kind', 'ev', 'distinct'], properties: { text: S, kind: { type: 'string', enum: ['on_page', 'our_reading'] }, ev: arr('cite'), distinct: S } },
    },
    type: 'object', additionalProperties: false, required: ['characters'],
    properties: { characters: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['id', 'summary', 'speech', 'arc', 'relationships', 'knows_hides', 'palette', 'questions', 'suggestions'],
      properties: {
        id: S,
        summary: arr('claimD'),
        speech: { type: 'object', additionalProperties: false, required: ['register', 'rhythm', 'tells'], properties: { register: arr('claimD'), rhythm: arr('claimD'), tells: arr('claimD') } },
        arc: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['from', 'to', 'state'], properties: { from: I, to: I, state: arr('claim') } } },
        relationships: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['with', 'text', 'turns_at'], properties: { with: S, text: arr('claim'), turns_at: I } } },
        knows_hides: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['kind', 'text', 'from_scene', 'revealed_scene', 'ev'],
          properties: { kind: { type: 'string', enum: ['hides', 'knows', 'false_belief'] }, text: S, from_scene: I, revealed_scene: I, ev: arr('cite') } } },
        palette: { type: 'array', items: S },
        questions: { type: 'array', items: S },
        suggestions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['scene', 'text'], properties: { scene: I, text: S } } },
      } } } },
  };
}

const measuredBrief = (x: Measured | undefined) => {
  if (!x) return 'no spoken lines';
  const st = x.stats;
  const how = Object.entries(x.how_they_address).map(([k, v]) => `${k} as "${v}"`).join(', ');
  return `${st.lines} lines, ${st.avg_words} words a line, questions ${Math.round(st.question_rate * 100)}%, exclamations ${Math.round(st.exclamation_rate * 100)}%, cut-off/trailing ${Math.round(st.trail_rate * 100)}%` +
    (x.signature_words.length ? `; signature words: ${x.signature_words.join(', ')}` : '') +
    (x.phrases.length ? `; repeated phrases: ${x.phrases.map((p) => `"${p}"`).join(', ')}` : '') +
    (how ? `; addresses ${how}` : '');
};

export function spinePrompt(ctx: BibleCtx, measured: Record<string, Measured>, kind: string): string {
  const blocks = [...sceneBlocks(ctx).values()].join('\n\n').slice(0, BIBLE_SCRIPT_MAX);
  const cast = ctx.cast.map((c) => `- ${c.id}: ${c.name} (${c.lines} lines). Measured: ${measuredBrief(measured[c.id])}`).join('\n');
  return `PASS 1 of 2: the story spine.\nKind: ${kind}\n\nCast (id: display name). Write one entry for every id; turning points for main characters only (up to 5 each), none for minor characters:\n${cast}\n\n` +
    `Write "story" as 2-4 evidenced sentences: who wants what, what stands in the way, what it costs. "open_questions": at most 4 questions only the writer can answer, the ones that matter most (contradictions, ambiguous intent), each naming the scenes.\n\n<script>\n${blocks}\n</script>`;
}

export type SpineOut = { story: unknown; characters: { id: string; role: string; turning_points: unknown[] }[]; open_questions: unknown[] };

/** The scenes a batch needs: every scene they speak in or are named in, plus the scene either side; capped. */
export function batchScenes(ctx: BibleCtx, ids: string[], max = BIBLE_BATCH_SCRIPT_MAX): string {
  const blocks = sceneBlocks(ctx);
  const weight = new Map<number, number>();
  const names = ids.map((id) => new RegExp(`\\b${esc(nameOf(ctx, id).split(/\s+/)[0])}\\b`, 'i'));
  for (const l of ctx.script.lines) {
    const hit = l.who.some((w) => ids.includes(w)) ? 2 : names.some((r) => r.test(l.text)) ? 1 : 0;
    if (hit) weight.set(l.scene, (weight.get(l.scene) ?? 0) + hit);
  }
  const core = [...weight.keys()];
  const want = new Set(core);
  for (const n of core) { const k = ctx.scenes.indexOf(n); if (k > 0) want.add(ctx.scenes[k - 1]); if (k >= 0 && k + 1 < ctx.scenes.length) want.add(ctx.scenes[k + 1]); }
  let chosen = ctx.scenes.filter((n) => want.has(n));
  const size = (list: number[]) => list.reduce((a, n) => a + (blocks.get(n)?.length ?? 0) + 2, 0);
  if (size(chosen) > max) chosen = ctx.scenes.filter((n) => weight.has(n));
  if (size(chosen) > max) {
    const byWeight = [...chosen].sort((a, b) => (weight.get(b) ?? 0) - (weight.get(a) ?? 0));
    const keep = new Set<number>();
    let total = 0;
    for (const n of byWeight) { const l = (blocks.get(n)?.length ?? 0) + 2; if (total + l > max) continue; keep.add(n); total += l; }
    chosen = ctx.scenes.filter((n) => keep.has(n));
  }
  return chosen.map((n) => blocks.get(n)).filter(Boolean).join('\n\n');
}

export function characterPrompt(ctx: BibleCtx, ids: string[], spine: SpineOut | null, measured: Record<string, Measured>, kind: string): string {
  const cast = ctx.cast.map((c) => `- ${c.id}: ${c.name} (${c.lines} lines)`).join('\n');
  const mine = ids.map((id) => {
    const sp = spine?.characters.find((c) => c.id === id);
    return `- ${id}: ${nameOf(ctx, id)}${sp ? ` [${sp.role}]` : ''}. Measured: ${measuredBrief(measured[id])}` +
      (sp?.turning_points?.length ? `\n  Turning points from pass 1: ${JSON.stringify(sp.turning_points).slice(0, 4000)}` : '');
  }).join('\n');
  return `PASS 2 of 2: character pages.\nKind: ${kind}\n\nThe whole cast (id: display name), for relationships:\n${cast}\n\n` +
    (spine ? `The story spine from pass 1: ${JSON.stringify(spine.story).slice(0, 4000)}\n\n` : '') +
    `Write one entry for each of these characters only, with "id" exactly as listed; in relationships, "with" is an id from the cast list:\n${mine}\n\n` +
    `For each: summary (2-4 evidenced sentences, each naming a concrete person, place or event), speech register/rhythm/tells (grounded in the measured numbers and their own words), ` +
    `arc phases built from the turning points (scene ranges, no future knowledge inside a phase), directed relationships toward the people who matter to them, knows_hides, ` +
    `a delivery palette of 5-10 single words, at most 2 questions only the writer can answer (the two that matter most to how this character is played), and up to 3 suggestions (where the script could deepen them, each with a scene).\n\n` +
    `The scenes they are in:\n<script>\n${batchScenes(ctx, ids)}\n</script>`;
}

/** Split the cast into pass-2 batches: main characters in small groups (they carry the most script), others in 6s. */
export function batchCast(ctx: BibleCtx, spine: SpineOut | null): string[][] {
  const role = new Map((spine?.characters ?? []).map((c) => [c.id, c.role]));
  const ordered = [...ctx.cast].sort((a, b) => b.lines - a.lines);
  const main = ordered.filter((c) => role.get(c.id) === 'main' || (!role.size && c.lines >= 40)).map((c) => c.id);
  const rest = ordered.filter((c) => !main.includes(c.id)).map((c) => c.id);
  const out: string[][] = [];
  for (let k = 0; k < main.length; k += MAIN_BATCH) out.push(main.slice(k, k + MAIN_BATCH));
  for (let k = 0; k < rest.length; k += REST_BATCH) out.push(rest.slice(k, k + REST_BATCH));
  return out;
}

/** Pass outputs -> one raw bible for the validator. Characters a failed batch left out keep their pass-1 spine. */
export function assembleDraft(ctx: BibleCtx, spine: SpineOut | null, pages: unknown[]): Record<string, unknown> {
  const chars: Record<string, Record<string, unknown>> = {};
  for (const c of spine?.characters ?? []) if (ctx.byId.has(c.id)) chars[c.id] = { id: c.id, role: c.role, turning_points: c.turning_points };
  for (const p of pages) for (const c of arr(isRec(p) ? p.characters : null)) {
    if (!isRec(c) || !ctx.byId.has(s(c.id))) continue;
    chars[s(c.id)] = { ...(chars[s(c.id)] ?? {}), ...c };
  }
  return { story: spine?.story ?? [], characters: Object.values(chars), open_questions: spine?.open_questions ?? [] };
}

// ---------------------------------------------------------------- studio seed (genovus.character_profile/0.2)

const SEED_DROP_Q = /\b(?:pars(?:er|ed|ing)|rows?\b|ids?\b|tagged|performer|share one voice|voice both|profile_v|intake|cast (?:list|page)|we (?:treat|are reading|recommend)|for now we)\b/i;

/** Turn row references into scene references through script.json (row i -> scene), or drop them. */
export function rowsToScenes(t: string, ctx: Pick<BibleCtx, 'rowScene'>): string {
  return t.replace(/\b(?:rows?\s?|r)(\d+)(?:\s*[-\u2013]\s*(?:sc\d+\s*)?r?(\d+))?\b/gi, (_all, a: string, b?: string) => {
    const s1 = ctx.rowScene.get(Number(a)), s2 = b ? ctx.rowScene.get(Number(b)) : s1;
    if (s1 === undefined) return '';
    return s2 !== undefined && s2 !== s1 ? `sc${s1}-${s2}` : `sc${s1}`;
  });
}

const tidy = (x: string) => x.replace(/\(\s*[,;]?\s*\)/g, '').replace(/\(\s*[,;]\s*/g, '(').replace(/[,;]\s*\)/g, ')').replace(/\(\s+/g, '(').replace(/\s+([,.;:!?)])/g, '$1').replace(/\s+/g, ' ').trim();
const QUOTED = /(?:^|[\s(])['‘"“](.+?)['’"”](?=[\s),.;:!?]|$)/g;

/** One profile clause -> a claim, if the page backs it: its quoted fragments checked against the scenes it cites. */
function seedClaims(text: string, ctx: BibleCtx, pool: Cite[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const reading = /\(read\)/i.test(text);
  for (let clause of text.replace(/\((?:page|read)\)\s*/gi, '; ').split(/;\s+|\n+/)) {
    clause = rowsToScenes(clause, ctx).trim().replace(/^[;,\s]+/, '');
    if (!clause) continue;
    const scenes = [...clause.matchAll(/\bsc\s?(\d+)(?:\s*-\s*(\d+))?/gi)].map((m) => Number(m[1]));
    const ev: Cite[] = [];
    for (const m of clause.matchAll(QUOTED)) {
      const q = m[1];
      const n = [...scenes, ...ctx.scenes].find((x) => quoteIn(q, ctx.sceneText.get(x) ?? ''));
      if (n !== undefined && q.length >= 6) ev.push({ scene: n, quote: q });
    }
    // a clause with no quote of its own is backed only by a profile quote that shares its words
    if (!ev.length) for (const e of pool) if (scenes.includes(e.scene) && (normQuote(clause).match(/[a-z']{5,}/g) ?? []).some((w) => !STOP.has(w) && normQuote(e.quote).includes(w))) { ev.push(e); break; }
    const clean = tidy(clause.replace(/[,;]?\s*\bsc\s?\d+(?:\s*[-,]\s*(?:sc\s?)?\d+)*/gi, ''));
    const sentence = clean ? clean[0].toUpperCase() + clean.slice(1).replace(/[\s,;]+$/, '') + (/[.!?]$/.test(clean) ? '' : '.') : '';
    if (sentence) out.push({ text: sentence, kind: reading || !/['"‘“]/.test(clause) ? 'our_reading' : 'on_page', ev });
  }
  return out;
}

/** genovus.character_profile/0.2 -> a raw character_bible/1 (source studio_seed), keyed by manifest id. Transforms,
 *  never copies: row references become scenes, merged ids fold into their person, internal questions go. The result
 *  still has to pass validateBible. */
export function seedFromProfiles(profile: unknown, ctx: BibleCtx, merges: Record<string, string>): { raw: Record<string, unknown>; notes: string[] } {
  const notes: string[] = [];
  const p = isRec(profile) ? profile : {};
  if (p.schema !== 'genovus.character_profile/0.2') notes.push(`warning: profile schema is ${String(p.schema)}, expected genovus.character_profile/0.2`);
  const pcs = isRec(p.characters) ? p.characters : {};
  const target = (id: string) => merges[id] ?? id;
  const chars = new Map<string, Record<string, unknown>>();
  // the merged person's own profile first, then whatever merges into them
  const order = Object.keys(pcs).sort((a, b) => Number(a in merges) - Number(b in merges));
  for (const pid of order) {
    const pc = pcs[pid];
    if (!isRec(pc)) continue;
    const id = target(pid);
    if (!ctx.byId.has(id)) { notes.push(`dropped ${pid}: not in this room's cast`); continue; }
    const pool: Cite[] = arr(pc.evidence).filter(isRec).map((e) => ({ scene: int(e.scene), quote: rowsToScenes(s(e.text), ctx).replace(/\s*\((?:sc\d+[^)]*)?\)\s*$/i, '').trim() })).filter((e) => Number.isFinite(e.scene));
    const evidence = arr(pc.evidence).filter(isRec).map((e, k) => ({ ...pool[k], kind: /script_states|their_words|her_words|his_words/.test(s(e.kind)) ? 'on_page' : 'our_reading' })).filter((e) => e && e.quote);
    const sp = isRec(pc.speech) ? pc.speech : {};
    const rels: Record<string, unknown> = {};
    for (const [other, text] of Object.entries(isRec(pc.relationships) ? pc.relationships : {})) {
      const o = target(other);
      if (o === id || !ctx.byId.has(o) || typeof text !== 'string') continue;
      if (/^same (?:man|woman|person) as|^same as/i.test(text.trim())) continue;
      rels[o] = seedClaims(text, ctx, pool);
    }
    const arc = arr(pc.arc).filter(isRec).map((a) => {
      const label = rowsToScenes(s(a.scenes), ctx);
      const nums = [...label.matchAll(/\d+/g)].map((m) => Number(m[0]));
      return nums.length ? { from: Math.min(...nums), to: Math.max(...nums), state: seedClaims(s(a.state), ctx, pool) } : null;
    }).filter(Boolean);
    const kh = rowsToScenes(s(pc.knows_hides), ctx);
    const knows = splitSentences(kh).filter((x) => x && !/^interpretation\b/i.test(x)).map((x) => {
      const c = seedClaims(x, ctx, pool)[0];
      const scenes = [...x.matchAll(/\bsc\s?(\d+)/gi)].map((m) => Number(m[1]));
      return c ? { kind: 'hides', text: c.text, from_scene: scenes.length ? Math.min(...scenes) : undefined, ev: c.ev } : null;
    }).filter(Boolean);
    const prev = chars.get(id);
    if (prev) {
      notes.push(`merged ${pid} into ${id}`);
      prev.evidence = [...arr(prev.evidence), ...evidence];
      const pr = isRec(prev.relationships) ? prev.relationships : {};
      for (const [k, v] of Object.entries(rels)) pr[k] = [...arr(pr[k]), ...arr(v)];
      prev.relationships = pr;
      continue;
    }
    chars.set(id, {
      id, evidence,
      summary: [],
      speech: { register: seedClaims(s(sp.register), ctx, pool), rhythm: seedClaims(s(sp.rhythm), ctx, pool), tells: seedClaims(s(sp.tells), ctx, pool) },
      arc, knows_hides: knows,
      relationships: Object.entries(rels).map(([w, text]) => ({ with: w, text })),
      palette: arr(pc.delivery_palette ?? pc.palette),
      questions: [], suggestions: [],
    });
  }
  // relationships keyed by object (merged entries) -> list form for the validator
  for (const c of chars.values()) if (isRec(c.relationships)) c.relationships = Object.entries(c.relationships).map(([w, text]) => ({ with: w, text }));
  const qs: string[] = [];
  for (const q of arr(p.open_questions_for_the_writer)) {
    const t = rowsToScenes(s(q), ctx);
    if (!t || SEED_DROP_Q.test(t)) { notes.push(`dropped an internal question: ${s(q).slice(0, 70)}…`); continue; }
    qs.push(t);
  }
  // the seed's first arc phase stands in for a summary only where it is evidenced (the validator decides)
  return { raw: { version: '0.1', story: [], characters: [...chars.values()], open_questions: qs }, notes };
}

/** "Undo last change" steps BACK through history: a restore counts as the version it restored, so pressing Undo again
 *  goes one further back instead of flipping between the last two. null = nothing earlier to go back to. */
export function undoTarget(versions: { v: number; kind: string; from?: number }[], current: number | null): number | null {
  let e = versions.find((x) => x.v === current);
  for (let guard = 0; e && e.kind === 'restore' && e.from && guard < 200; guard++) {
    const from: number = e.from;
    e = versions.find((x) => x.v === from);
  }
  if (!e) return null;
  const k = versions.indexOf(e);
  return k > 0 ? versions[k - 1].v : null;
}
