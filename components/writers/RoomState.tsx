'use client';
// The writer's choices for one room (cover, correction confirmations, Copilot requests, notes), shared by the room's
// interactive sections. Starts from what the server read, refreshes from GET /api/writers/state on mount, and
// records each choice with POST /api/writers/state. Nothing is shown as saved until the server says it is.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EMPTY_STATE, normalizeState, type Decision, type RequestItem, type WriterState } from './shared';

type Body =
  | { action: 'choose_cover'; coverId: string }
  | { action: 'confirm_correction'; line: number; decision: Decision; note?: string }
  | { action: 'request'; item: RequestItem }
  | { action: 'note'; text: string; scene?: number };

type Ctx = {
  roomId: string;
  state: WriterState;
  /** false until the state could be read once; sections then hide state-derived marks rather than guess. */
  known: boolean;
  send: (b: Body) => Promise<{ ok: true } | { ok: false; error: string }>;
};

const RoomCtx = createContext<Ctx | null>(null);

export function useRoom(): Ctx {
  const c = useContext(RoomCtx);
  if (!c) throw new Error('useRoom outside RoomStateProvider');
  return c;
}

async function errorText(res: Response): Promise<string> {
  try {
    const j = (await res.json()) as { error?: unknown; message?: unknown };
    const e = j.error ?? j.message;
    if (typeof e === 'string' && e) return e;
  } catch { /* not JSON */ }
  if (res.status === 401 || res.status === 403) return 'Your session has ended. Sign in again to save this.';
  return `We couldn't save that (error ${res.status}). Please try again.`;
}

function apply(s: WriterState, b: Body): WriterState {
  if (b.action === 'choose_cover') return { ...s, cover: b.coverId };
  if (b.action === 'confirm_correction') return { ...s, corrections: { ...s.corrections, [b.line]: { decision: b.decision, note: b.note } } };
  // A note is only shown once the server has stored it (it returns the list with the new note and its id).
  if (b.action === 'note') return s;
  return { ...s, requests: { ...s.requests, [b.item]: {} } };
}

export function RoomStateProvider({ roomId, initial, children }: { roomId: string; initial: WriterState | null; children: ReactNode }) {
  const [state, setState] = useState<WriterState>(initial ?? EMPTY_STATE);
  const [known, setKnown] = useState(initial !== null);
  const dirty = useRef(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/writers/state?r=${encodeURIComponent(roomId)}`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return;
        const next = normalizeState(await res.json());
        // A choice made while this was loading wins over the older answer.
        if (live && !dirty.current) { setState(next); setKnown(true); }
      })
      .catch(() => { /* keep what the server read */ });
    return () => { live = false; };
  }, [roomId]);

  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const post = useCallback<Ctx['send']>(async (b) => {
    try {
      const res = await fetch('/api/writers/state', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ roomId, ...b }),
      });
      if (!res.ok) return { ok: false, error: await errorText(res) };
      dirty.current = true;
      let fromServer: WriterState | null = null;
      try {
        const j = (await res.json()) as Record<string, unknown>;
        if (j && ('cover' in j || 'corrections' in j || 'requests' in j || 'notes' in j || 'state' in j)) fromServer = normalizeState(j);
      } catch { /* empty body is fine */ }
      setState((s) => (fromServer ? apply(fromServer, b) : apply(s, b)));
      setKnown(true);
      return { ok: true };
    } catch {
      return { ok: false, error: "We couldn't reach the studio. Check your connection and try again." };
    }
  }, [roomId]);
  // one save at a time, in the order they were made
  const send = useCallback<Ctx['send']>((b) => {
    const r = queue.current.then(() => post(b));
    queue.current = r;
    return r;
  }, [post]);

  const value = useMemo(() => ({ roomId, state, known, send }), [roomId, state, known, send]);
  return <RoomCtx.Provider value={value}>{children}</RoomCtx.Provider>;
}

/** One sound at a time across the whole room: when any <audio> starts, every other one pauses. */
export function OneSoundAtATime() {
  useEffect(() => {
    const onPlay = (e: Event) => {
      const t = e.target;
      if (!(t instanceof HTMLMediaElement)) return;
      document.querySelectorAll('audio, video').forEach((el) => {
        if (el !== t && el instanceof HTMLMediaElement && !el.paused) el.pause();
      });
    };
    document.addEventListener('play', onPlay, true);
    return () => document.removeEventListener('play', onPlay, true);
  }, []);
  return null;
}
