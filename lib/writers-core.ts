// Writer's Room (pilot): the PURE half of the contract in lib/writers.ts, with no server-only import, so the plain-Node
// tests (scripts/test-writers.mts) and the injectable handlers (lib/writers-handlers.ts) can load it. lib/writers.ts
// re-exports everything here; pages and routes keep importing from '@/lib/writers'.

export const ROOM_ID = /^[a-z0-9]{10,32}$/;
export const STATE_KEY = /^[a-z0-9_-]{1,40}$/;

export type Tier = 'page' | 'stage' | 'press';
export type MediaRef = { path: string; type: string; bytes?: number; sha256?: string; duration_s?: number };

export type CharacterProfile = { speech?: string; arc?: string; relationships?: string; palette?: string[] };

export type RoomManifest = {
  schema: 'writers.room/1';
  roomId: string;
  title: string;
  kind: 'stage play' | 'film' | 'tv' | 'musical' | 'book' | 'other';
  pages: number;
  received_et: string;
  receipt_sha256: string;            // SHA-256 of the writer's original file
  generated_at: string;
  tier: Tier;
  summary: string;                    // 2-4 sentences, no spoilers beyond Act One
  setting: string;
  acts: { act: number; scenes: number[] }[];
  scenes: { n: number; act: number; title: string; start_s: number; end_s: number; lines: number }[];
  /** `profile` (optional, newer packages): how the read hears each character, plain text only (never HTML). */
  characters: { id: string; name: string; note: string; lines: number; voice: string; sample?: MediaRef; speaks_most_to?: string[]; profile?: CharacterProfile }[];
  /** `script` (optional, newer packages): the read-along script, writers.script/1 JSON, times in `full`'s seconds. */
  read: { title: string; duration_s: number; narration: boolean; full?: MediaRef; script?: MediaRef; chapters: { scene: number; media: MediaRef }[] };
  foley: { scene: number; version: string; media: MediaRef; note: string }[];
  covers: { id: string; label: string; media: MediaRef; thumb?: MediaRef }[];
  corrections: { line: number; scene: number; who: string[]; script: string; read_as: string; why: string; writer_to_confirm: boolean }[];
  press: { tier: Tier; label: string; items: { id: string; label: string; status: 'done' | 'ready' | 'next' | 'locked'; gift?: boolean; note?: string }[] }[];
  copilot: { id: string; title: string; body: string; action?: string }[];
  /** living rooms (optional): set on a revision of a released room; the room shows a one-time "Updated" note */
  revision?: { version: string; summary: string; at: string };
  /** the writer's original script, byte for byte as submitted (optional; older rooms have none). `name` is the
   *  original filename, used only for the download. Served by /api/writers/source, never by the media route. */
  source?: SourceRef;
  /** the same manuscript as a Word file with our edits as tracked changes (books) */
  source_word?: SourceRef;
  /** a book's first edit (optional). When set the room opens as an edit review, not a table read. Every item is also
   *  listed in `corrections` under the same `line`, which is how its answer is validated, saved and shown to staff. */
  edit?: BookEdit;
};

export type BookEdit = {
  version: string;
  words: number;
  choices: { line: number; title: string; pages: string; issue: string; options: { key: string; text: string }[]; recommended: string; after?: string; compare?: { head: string[]; rows: string[][] } }[];
  notesIntro: string;
  notes: { line: number; id: string; kind: 'fix' | 'ask' | 'style'; pages: string; topic: string; issue: string; proposal: string; inDraft?: boolean; /** the suggestion offers alternatives, so a plain yes would not say which */ either?: boolean }[];
  continuityIntro: string;
  continuity: { title: string; head: string[]; rows: string[][] }[];
  asks: { line: number; q: string; help?: string }[];
  /** answers already worked into a manuscript version: line -> the version, what we did, and the answer it acted on */
  applied?: Record<string, { v: string; did: string; at: string }>;
};
/** An answer's place in the archive: in a version, changed since that version, or saved and waiting for the next one. */
export function filedAs(e: BookEdit, line: number, at?: string): { tag: string; did?: string; stale?: boolean } {
  const a = e.applied?.[line];
  if (!a) return { tag: 'With our team' };
  return at && at !== a.at ? { tag: `Changed since v${a.v}`, stale: true } : { tag: `In version ${a.v}`, did: a.did };
}
/** The edit as plain text: what Helix reads, and what its quotes are checked against. */
export function editText(e: BookEdit): string {
  return [
    'FIRST EDIT. Nothing in the manuscript changes without the writer.', '', 'CHOICES FOR THE WRITER',
    ...e.choices.map((c, i) => `Choice ${i + 1}, ${c.pages}: ${c.title} ${c.issue} ${c.options.map((o) => `${o.key}. ${o.text}`).join(' ')} We would choose ${c.recommended}.${c.after ? ` ${c.after}` : ''}${c.compare ? ` ${c.compare.rows.map((r) => r.join(' | ')).join('; ')}` : ''}`),
    '', 'LINE NOTES', ...e.notes.map((n) => `${n.id}, p. ${n.pages}, ${n.topic}: ${n.issue} Suggestion: ${n.proposal}`),
    '', 'CONTINUITY', ...e.continuity.flatMap((t) => [t.title, ...t.rows.map((r) => r.join(' | '))]),
    '', 'BEFORE RECORDING', ...e.asks.map((a) => `${a.q} ${a.help ?? ''}`.trim()),
  ].join('\n');
}

export type SourceRef = MediaRef & { name: string };
/** the original-script types a room may hold (PDF today; FDX, Fountain and Word once the reader takes them) */
export const SOURCE_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf', '.fdx': 'application/xml', '.fountain': 'text/plain',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const SOURCE_PATH = /^(?:v\d{1,3}\.\d{1,3}\/)?source\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

/** The room's original script, if the manifest lists a well-formed one (else null: the room says it will appear). */
export function roomSource(m: RoomManifest, word = false): { key: string; type: string; name: string; bytes: number | null } | null {
  const s = word ? m.source_word : m.source;
  if (!s || typeof s.path !== 'string' || !SOURCE_PATH.test(s.path) || s.path.includes('..')) return null;
  const ext = (s.path.match(/\.[A-Za-z0-9]+$/)?.[0] ?? '').toLowerCase();
  const type = SOURCE_TYPES[ext];
  if (!type) return null;
  const name = typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 200) : `script${ext}`;
  return { key: mediaKey(m.roomId, s.path), type, name, bytes: typeof s.bytes === 'number' ? s.bytes : null };
}

/** Content-Disposition for a download keeping the original filename (ASCII fallback + RFC 5987 UTF-8). */
export function attachmentHeader(name: string, disposition: 'attachment' | 'inline' = 'attachment'): string {
  const clean = name.replace(/[\r\n"/\\]+/g, ' ').replace(/[\x00-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim() || 'script';
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_');
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

/** Types a browser can show in a page (read here / open in a new window); anything else is download-only. */
export const VIEWABLE_SOURCE = (type: string) => /^(application\/pdf|text\/plain)\b/i.test(type);

export type AccessDoc = { schema: 'writers.access/1'; rooms: { roomId: string; emails: string[] }[] };

export const manifestKey = (roomId: string) => `writers/rooms/${roomId}/manifest.json`;
export const mediaKey = (roomId: string, path: string) => `writers/rooms/${roomId}/media/${path}`;
export const stateKey = (roomId: string, key: string) => `writers/rooms/${roomId}/state/${key}.json`;
/** Pilot upload cap (Vercel Functions take ~4.5 MB request bodies); the UI shows it, the upload route enforces it. */
export const WRITER_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
export const WRITER_UPLOAD_TOO_LARGE = 'Scripts up to 4 MB for now. Export as PDF without images, or send Final Draft (.fdx) or Fountain.';

export const inboxSourceKey = (uploadId: string, ext: string) => `writers/inbox/${uploadId}/source.${ext}`;
export const inboxReceiptKey = (uploadId: string) => `writers/inbox/${uploadId}/receipt.json`;

/** Every media path the manifest lists; the media route serves nothing else. */
export function listedPaths(m: RoomManifest): Map<string, MediaRef> {
  const out = new Map<string, MediaRef>();
  const add = (r?: MediaRef) => { if (r?.path) out.set(r.path, r); };
  (m.characters ?? []).forEach((c) => add(c.sample));
  add(m.read?.full);
  add(m.read?.script);
  (m.read?.chapters ?? []).forEach((c) => add(c.media));
  (m.foley ?? []).forEach((f) => add(f.media));
  (m.covers ?? []).forEach((c) => { add(c.media); add(c.thumb); });
  return out;
}

/** Writers listed in the access doc (any room), case-insensitive. An empty email never matches. */
export function emailInAccess(a: AccessDoc, email: string): boolean {
  const e = email.trim().toLowerCase();
  return !!e && a.rooms.some((r) => r.emails.some((x) => x.trim().toLowerCase() === e));
}

// ---------------------------------------------------------------- read-along script (writers.script/1)
// Built by room_package.py from the table read's timeline: every row in the WRITER's words (pronunciation respellings
// are audio-only and never appear), `read_as` only where the read differs from what she wrote. Times are seconds in
// the full read (read.full).

export type ScriptCharacter = { id: string; name: string; color: string };
export type ScriptLine = { i: number; scene: number; kind: string; who: string[]; text: string; start: number; end: number; read_as?: string };
export type ReadScript = { schema: 'writers.script/1'; characters: ScriptCharacter[]; lines: ScriptLine[] };

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const COLOR = /^#[0-9a-fA-F]{6}$/;

/** Reads a script.json answer defensively: bad rows are dropped, rows come back in start order, unknown colours go
 *  neutral. Returns null when it is not a writers.script/1 document or has no usable rows. */
export function parseScript(raw: unknown): ReadScript | null {
  if (!isRec(raw) || raw.schema !== 'writers.script/1' || !Array.isArray(raw.lines)) return null;
  const characters: ScriptCharacter[] = [];
  for (const c of Array.isArray(raw.characters) ? raw.characters : []) {
    if (!isRec(c) || typeof c.id !== 'string' || !c.id) continue;
    characters.push({ id: c.id, name: typeof c.name === 'string' && c.name ? c.name : c.id, color: typeof c.color === 'string' && COLOR.test(c.color) ? c.color : '#a9aeb8' });
  }
  const lines: ScriptLine[] = [];
  for (const l of raw.lines) {
    if (!isRec(l)) continue;
    const { i, scene, start, end, text } = l;
    if (typeof text !== 'string' || !text.trim() || typeof start !== 'number' || !Number.isFinite(start) || start < 0) continue;
    const e = typeof end === 'number' && Number.isFinite(end) && end >= start ? end : start;
    lines.push({
      i: typeof i === 'number' ? i : lines.length,
      scene: typeof scene === 'number' ? scene : 0,
      kind: typeof l.kind === 'string' ? l.kind : 'line',
      who: Array.isArray(l.who) ? l.who.filter((w): w is string => typeof w === 'string') : [],
      text: text.trim(),
      start, end: e,
      ...(typeof l.read_as === 'string' && l.read_as.trim() && l.read_as.trim() !== text.trim() ? { read_as: l.read_as.trim() } : {}),
    });
  }
  if (!lines.length) return null;
  // the finder needs non-decreasing starts; a stable sort keeps equal starts in script order
  if (lines.some((l, k) => k > 0 && l.start < lines[k - 1].start)) lines.sort((a, b) => a.start - b.start);
  return { schema: 'writers.script/1', characters, lines };
}

/** The line playing at time t: the LAST line whose start is <= t (so the highlight holds through the pause between
 *  lines instead of blinking off), or -1 before the first line, for an empty list or a non-finite t.
 *  `starts` must be non-decreasing (parseScript guarantees it). Binary search: O(log n) per tick. */
export function activeLineIndex(starts: ArrayLike<number>, t: number): number {
  const n = starts.length;
  if (!n || !Number.isFinite(t) || t < starts[0]) return -1;
  let lo = 0, hi = n - 1;            // invariant: starts[lo] <= t
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}
