// Writer's Room Director (LLM) v0.1, server side: the ONE Claude call a worker room needs, made here so the key never
// leaves Vercel (ANTHROPIC_API_KEY is a Sensitive env var). The pod posts the sanitized script BODY only (no title page,
// private terms, front matter or author; direct_llm.py builds it); this module builds the prompt, defines the output
// contract and checks everything the model returns. Nothing here logs or stores script text.
// Pure (no server imports): scripts/test-writers.mts runs the real rules on synthetic data.

export const DIRECT_MODEL = 'claude-opus-5-5';
export const PRICE_IN = 4.0;           // USD per million input tokens (claude-opus-5-5)
export const PRICE_OUT = 20.0;         // USD per million output tokens
export const DIRECT_MAX_TOKENS = 32000;
export const DIRECT_BODY_MAX = 600_000; // characters; Cas's longest body is ~110K
export const FONTS = ['DMSerifDisplay-Regular.ttf', 'Oswald-Variable.ttf', 'Fredoka-Variable.ttf', 'LuckiestGuy-Regular.ttf'] as const;
const VOICE_MAX = 300;                  // room 001's longest designed-voice prompt was 278 characters
const PLATE_MAX = 950;                  // rw.mjs refuses prompts over 1000
const SUB: Record<string, string> = { screenplay: 'A SCREENPLAY', film: 'A SCREENPLAY', tv: 'A TV PILOT', 'stage play': 'A PLAY', play: 'A PLAY' };
const BANNED_WORDS = /sounds?\s+like|in the style of|reminiscent of|impersonat|impression of|\bcelebrit|\bfamous\b|\bclone|\bmimic/i;
const BANNED_NAMES = /\b(?:[Vv]oice of|[Àà] la|[Aa] la)\s+[A-Z]/;   // case-sensitive: a proper name follows
export const bannedVoice = (t: string) => BANNED_WORDS.test(t) || BANNED_NAMES.test(t);
export const DEFAULT_VOICE = 'A natural adult voice with clear diction and an unforced, conversational delivery, played straight, studio quality, no music.';
export const DEFAULT_NARRATOR = "A mature audiobook narrator with a warm, clear, unhurried mid-range voice and a neutral accent; reads scene headings and action crisply and stays out of the actors' way, studio quality, no music.";

export const DIRECT_SYSTEM = `You are the casting director and art director of a writers' table-read studio. You receive a script's body \
(no title page) and the list of roles that speak. You write the creative inputs for a full-cast audio table read and two \
cover concepts. Rules you never break:
- Designed voices only, from text descriptions. Never name or evoke a real person, actor, singer or public figure; never \
write "sounds like", "in the style of" or any impression. Describe age, timbre, pace, accent and attitude, played \
straight with no caricature. End each voice prompt with "studio quality, no music." Keep each under 260 characters.
- Accents are real people's speech, played straight. Ground every casting choice in what the script says or shows.
- The writer's words are never changed. Pronunciation respellings are only for unusual names or words that a \
text-to-speech voice would likely misread; the word must appear in the script exactly as you write it. Respell in \
plain syllables with the stressed syllable in capitals (e.g. "ha-GAH-dah"). Leave the list empty when nothing needs it.
- The summary is two or three sentences that a writer would be glad to read: what the story is about and who it \
follows, no spoilers of the ending, no judgement of quality.
- Covers: no faces of real people, no text or letters in the image, no writer name. Each plate prompt describes one \
photograph or illustration drawn from the script's own objects, places and images, with calm space for the title at \
the top or bottom (say which). Keep each plate prompt under 900 characters. Pick a title font from the list and \
colors as RGBA integers 0-255; "wash" is a dark gradient behind the title so it reads.
- Notes are one line each (under 150 characters) on who the character is, from the script.`;

export type DirectRole = { id: string; name: string; lines: number };
export type DirectInput = { body: string; roles: DirectRole[]; kind: string; title: string };
export type DirectUsage = {
  model: string; served_by: string | null; fallback: boolean; stop_reason: string | null;
  input_tokens: number; output_tokens: number; usd_est: number; refused?: boolean; seconds?: number;
};
export type Direction = {
  schema: 'writers.direction/1'; kind: string; genre: string; setting: string; summary: string;
  narrator: { name: 'Narrator'; prompt: string };
  roles: { id: string; name: string; label: string; note: string; voice_prompt: string }[];
  pronounce: Record<string, string>;
  cover: { heart: string; palette: string; avoid: string; concepts: CoverConcept[] };
  checks: string[];
};
type CoverConcept = { id: 'A' | 'B'; name: string; why: string; plate_prompt: string; lettering: Record<string, unknown> };

const ROLE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const KINDS = new Set(['screenplay', 'play', 'stage play', 'film', 'tv', 'musical', 'other']);

/** Validate what the pod posts. Returns the input or an error string. */
export function parseDirectInput(b: Record<string, unknown>): DirectInput | string {
  const body = typeof b.body === 'string' ? b.body : '';
  if (body.length < 200 || body.length > DIRECT_BODY_MAX) return `body: 200-${DIRECT_BODY_MAX} characters`;
  const kind = typeof b.kind === 'string' && KINDS.has(b.kind) ? b.kind : null;
  if (!kind) return 'kind not allowed';
  const title = typeof b.title === 'string' ? b.title.slice(0, 200) : '';
  if (!Array.isArray(b.roles) || !b.roles.length || b.roles.length > 300) return 'roles: 1-300';
  const roles: DirectRole[] = [];
  const seen = new Set<string>();
  for (const r of b.roles as unknown[]) {
    const o = (r ?? {}) as { id?: unknown; name?: unknown; lines?: unknown };
    if (typeof o.id !== 'string' || !ROLE_ID.test(o.id) || seen.has(o.id)) return 'bad role id';
    if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 80) return 'bad role name';
    seen.add(o.id);
    roles.push({ id: o.id, name: o.name.trim(), lines: typeof o.lines === 'number' && Number.isFinite(o.lines) ? Math.max(0, Math.round(o.lines)) : 0 });
  }
  return { body, roles, kind, title };
}

export function directUserPrompt(x: DirectInput): string {
  const list = x.roles.map((r) => `- ${r.id}: ${r.name} (${r.lines} lines)`).join('\n');
  return `Kind: ${x.kind}\nTitle: ${x.title}\n\nRoles that speak (id: cue name, line count). Write one entry for every id:\n${list}\n\nThe script body follows.\n<script>\n${x.body}\n</script>`;
}

/** Structured-output schema: arrays of objects, never dynamic-key maps (additionalProperties must be false). */
export function directSchema(roleIds: string[]) {
  const s = { type: 'string' } as const;
  const rgba = { type: 'array', items: { type: 'integer' } } as const;
  return {
    type: 'object', additionalProperties: false,
    required: ['genre', 'setting', 'summary', 'narrator_prompt', 'roles', 'pronounce', 'cover'],
    properties: {
      genre: s, setting: s, summary: s, narrator_prompt: s,
      roles: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'label', 'note', 'voice_prompt'],
        properties: { id: { type: 'string', enum: roleIds }, label: s, note: s, voice_prompt: s } } },
      pronounce: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['word', 'say'], properties: { word: s, say: s } } },
      cover: { type: 'object', additionalProperties: false, required: ['heart', 'palette', 'avoid', 'concepts'], properties: {
        heart: s, palette: s, avoid: s,
        concepts: { type: 'array', items: { type: 'object', additionalProperties: false,
          required: ['id', 'name', 'why', 'plate_prompt', 'title_position', 'title_font', 'title_color', 'wash'],
          properties: { id: { type: 'string', enum: ['A', 'B'] }, name: s, why: s, plate_prompt: s,
            title_position: { type: 'string', enum: ['top', 'bottom'] }, title_font: { type: 'string', enum: [...FONTS] },
            title_color: rgba, wash: rgba } } },
      } },
    },
  };
}

const str = (v: unknown, n: number) => (typeof v === 'string' ? v : '').slice(0, n);
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function cleanVoice(p: unknown, dflt: string): { prompt: string; banned: boolean } {
  let t = (typeof p === 'string' ? p : '').replace(/\s+/g, ' ').trim();
  if (!t || bannedVoice(t)) return { prompt: dflt, banned: !!t };
  if (t.length > VOICE_MAX) {
    const cut = t.slice(0, VOICE_MAX);
    t = cut.slice(0, Math.max(cut.lastIndexOf(','), cut.lastIndexOf('.'))).replace(/[ ,.]+$/, '') + ', studio quality, no music.';
  }
  return { prompt: t, banned: false };
}

/** Everything the model wrote passes through here; anything off-rule falls back to a safe default (same rules as the
 *  pod's direct_llm.py). The cover sub line is set here from the kind, never by the model: no writer name on a cover. */
export function validateDirection(raw: unknown, x: DirectInput): Direction {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const checks: string[] = [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const m of Array.isArray(r.roles) ? r.roles : []) if (m && typeof m === 'object' && typeof m.id === 'string') byId.set(m.id, m);
  const roles = x.roles.map((role) => {
    const m = byId.get(role.id);
    const v = cleanVoice(m?.voice_prompt, DEFAULT_VOICE);
    if (v.banned) checks.push(`voice prompt for ${role.id} broke the designed-voice rule: default used`);
    if (!m) checks.push(`no casting for ${role.id}: default voice`);
    return { id: role.id, name: titleCase(role.name), label: str(m?.label, 40) || 'Designed voice', note: str(m?.note, 150) || `${role.lines} lines.`, voice_prompt: v.prompt };
  });
  const nar = cleanVoice(r.narrator_prompt, DEFAULT_NARRATOR);
  if (nar.banned) checks.push('narrator prompt broke the designed-voice rule: default used');
  const pronounce: Record<string, string> = {};
  for (const p of Array.isArray(r.pronounce) ? r.pronounce : []) {
    const w = str(p?.word, 41).trim(), s = str(p?.say, 61).trim();
    if (!w || !s || w.length > 40 || s.length > 60 || !/^[A-Za-z][A-Za-z' -]*$/.test(s)) continue;
    if (new RegExp(`(?<![\\w-])${reEsc(w)}(?![\\w-])`).test(x.body)) pronounce[w] = s;
    else checks.push('dropped a pronunciation key that is not in the script');
  }
  const cov = (r.cover && typeof r.cover === 'object' ? r.cover : {}) as Record<string, any>;
  const concepts: CoverConcept[] = [];
  const rgba = (v: unknown, d: number[]) => (Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? v.map((n) => Math.max(0, Math.min(255, Math.round(n)))) : d);
  for (const c of (Array.isArray(cov.concepts) ? cov.concepts : []).slice(0, 2)) {
    let plate = str(c?.plate_prompt, 5000).replace(/\s+/g, ' ').trim();
    if (!plate) continue;
    if (!plate.toLowerCase().includes('no text')) plate = plate.replace(/[. ]+$/, '') + '. No text, no letters.';
    if (plate.length > PLATE_MAX) { const cut = plate.slice(0, PLATE_MAX - 25); plate = cut.slice(0, cut.lastIndexOf('.') + 1) + ' No text, no letters.'; }
    const font = (FONTS as readonly string[]).includes(c?.title_font) ? c.title_font : FONTS[0];
    concepts.push({ id: concepts.length ? 'B' : 'A', name: str(c?.name, 60), why: str(c?.why, 300), plate_prompt: plate, lettering: {
      position: c?.title_position === 'bottom' ? 'bottom' : 'top', title_font: { file: font }, title_size: 270,
      title_color: rgba(c?.title_color, [236, 226, 206, 255]), tracking: 8, sub: SUB[x.kind] ?? '',
      sub_font: { file: 'Oswald-Variable.ttf', var: 'Regular' }, sub_size: 76, sub_color: [240, 236, 228, 255], sub_tracking: 14,
      wash: rgba(c?.wash, [10, 12, 20, 190]), wash_span: 0.42, shadow: 22, foot: '',
    } });
  }
  return {
    schema: 'writers.direction/1', kind: x.kind, genre: str(r.genre, 80), setting: str(r.setting, 300), summary: str(r.summary, 700),
    narrator: { name: 'Narrator', prompt: nar.prompt }, roles, pronounce,
    cover: { heart: str(cov.heart, 400), palette: str(cov.palette, 200), avoid: str(cov.avoid, 200), concepts },
    checks,
  };
}

export const usdEst = (inTok: number, outTok: number) => Math.round((inTok / 1e6 * PRICE_IN + outTok / 1e6 * PRICE_OUT) * 10000) / 10000;
export const directionKey = (jobId: string) => `writers/queue/${jobId}.direction.json`;
export type StoredDirection = { schema: 'writers.direction_record/1'; jobId: string; at: string; direction: Direction; usage: DirectUsage };
