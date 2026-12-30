// Writer's Room helpers safe for both server and client code (no secrets, no Blob access).
// The state API (/api/writers/state) returns {cover, corrections, requests, notes}; this file reads that answer tolerantly so
// the pages never show a value the state did not actually hold.
import type { RoomManifest, Tier } from '@/lib/writers';

export type Decision = 'ok' | 'change';
export type WriterState = {
  cover: string | null;
  corrections: Record<number, { decision: Decision; note?: string; at?: string }>;
  requests: Record<string, { at?: string }>;
  /** Notes to the studio, oldest first as stored (append-only). */
  notes: WriterNote[];
};
export type WriterNote = { id: string; text: string; scene?: number; by?: string; at: string };
export const EMPTY_STATE: WriterState = { cover: null, corrections: {}, requests: {}, notes: [] };

export const REQUEST_ITEMS = ['request_bible', 'request_teaser', 'foley_all', 'listening_room'] as const;
export type RequestItem = (typeof REQUEST_ITEMS)[number];
export const isRequestItem = (s: unknown): s is RequestItem => typeof s === 'string' && (REQUEST_ITEMS as readonly string[]).includes(s);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

function readCover(v: unknown): string | null {
  if (typeof v === 'string') return v || null;
  if (isObj(v)) return str(v.coverId) ?? str(v.cover) ?? str(v.id) ?? null;
  return null;
}

function readDecision(v: unknown): { decision: Decision; note?: string; at?: string } | null {
  if (v === 'ok' || v === 'change') return { decision: v };
  if (!isObj(v)) return null;
  const d = v.decision;
  if (d !== 'ok' && d !== 'change') return null;
  return { decision: d, note: str(v.note), at: str(v.at) ?? str(v.at_et) ?? str(v.updated_at) };
}

function readCorrections(v: unknown): WriterState['corrections'] {
  const out: WriterState['corrections'] = {};
  if (isObj(v) && Array.isArray(v.items)) v = v.items;
  if (Array.isArray(v)) {
    for (const it of v) {
      if (!isObj(it)) continue;
      const line = Number(it.line);
      const d = readDecision(it);
      if (Number.isFinite(line) && d) out[line] = d;
    }
  } else if (isObj(v)) {
    for (const [k, val] of Object.entries(v)) {
      const line = Number(k);
      const d = readDecision(val);
      if (Number.isFinite(line) && d) out[line] = d;
    }
  }
  return out;
}

function readRequests(v: unknown): WriterState['requests'] {
  const out: WriterState['requests'] = {};
  if (isObj(v) && Array.isArray(v.items)) v = v.items;
  if (Array.isArray(v)) {
    for (const it of v) {
      if (typeof it === 'string') out[it] = {};
      else if (isObj(it)) {
        const item = str(it.item) ?? str(it.id);
        if (item) out[item] = { at: str(it.at) ?? str(it.at_et) ?? str(it.requested_at) };
      }
    }
  } else if (isObj(v)) {
    for (const [k, val] of Object.entries(v)) {
      if (!val) continue;
      out[k] = { at: isObj(val) ? str(val.at) ?? str(val.at_et) ?? str(val.requested_at) : typeof val === 'string' ? val : undefined };
    }
  }
  return out;
}

function readNotes(v: unknown): WriterNote[] {
  if (!Array.isArray(v)) return [];
  const out: WriterNote[] = [];
  for (const it of v) {
    if (!isObj(it) || typeof it.id !== 'string' || typeof it.text !== 'string' || typeof it.at !== 'string') continue;
    out.push({ id: it.id, text: it.text, at: it.at, ...(typeof it.scene === 'number' ? { scene: it.scene } : {}), ...(typeof it.by === 'string' ? { by: it.by } : {}) });
  }
  return out;
}

/** Reads a state answer of any reasonable shape; anything unrecognised becomes "nothing recorded". */
export function normalizeState(raw: unknown): WriterState {
  if (!isObj(raw)) return EMPTY_STATE;
  const src = isObj(raw.state) ? raw.state : raw;
  return { cover: readCover(src.cover), corrections: readCorrections(src.corrections), requests: readRequests(src.requests), notes: readNotes(src.notes) };
}

export const mediaUrl = (roomId: string, path: string) => `/api/writers/media?r=${encodeURIComponent(roomId)}&f=${encodeURIComponent(path)}`;

export const TIER_LABEL: Record<Tier, string> = { page: 'Page', stage: 'Stage', press: 'Press' };
export const KIND_LABEL: Record<RoomManifest['kind'], string> = { 'stage play': 'Stage play', film: 'Film', tv: 'TV', musical: 'Musical', book: 'Book', other: 'Script' };

/** Press progress counted from the manifest's own plates. */
export function pressCount(m: RoomManifest) {
  const items = m.press.flatMap((t) => t.items);
  const done = items.filter((i) => i.status === 'done').length;
  const next = items.find((i) => i.status === 'ready') ?? items.find((i) => i.status === 'next');
  return { done, total: items.length, next };
}

/** 0:00 / 1:02:03 */
export function clock(s: number) {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const t = Math.floor(s);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(sec).padStart(2, '0')}`;
}

/** "82 min" style, for durations shown as a fact. */
export function minutes(s: number) {
  if (!Number.isFinite(s) || s <= 0) return null;
  return s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`;
}

const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
export const numberWord = (n: number) => WORDS[n] ?? String(n);

export const shortSha = (s: string) => (s && s.length > 16 ? `${s.slice(0, 8)}…${s.slice(-8)}` : s);

/** The cover the writer chose, else the first one ("A"). */
export function chosenCover(m: RoomManifest, coverId: string | null) {
  return m.covers.find((c) => c.id === coverId) ?? m.covers[0] ?? null;
}

/** What a writer reads about their room (no tiers, no fingerprints): "Feature film · 135 min · 31 voices". */
export const WRITER_KIND: Record<RoomManifest['kind'], string> = { film: 'Feature film', tv: 'TV pilot', 'stage play': 'Stage play', musical: 'Musical', book: 'Novel', other: 'Script' };
export function roomFacts(m: Pick<RoomManifest, 'kind' | 'read' | 'characters' | 'pages' | 'edit'>): string {
  if (m.edit) return `${WRITER_KIND[m.kind]} · ${m.pages} pages · first edit ready`;
  const mins = m.read?.duration_s && m.read.duration_s > 0 ? `${Math.max(1, Math.round(m.read.duration_s / 60))} min` : null;
  const voices = (m.characters ?? []).length;
  return [WRITER_KIND[m.kind] ?? 'Script', mins, voices ? `${voices} ${voices === 1 ? 'voice' : 'voices'}` : null].filter(Boolean).join(' · ');
}
