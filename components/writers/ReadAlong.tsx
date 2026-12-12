'use client';
// Read along: the script follows the table read line by line. It drives nothing itself: it listens to the ONE
// <audio> of the full read (TableRead owns it) and seeks it when a line is clicked. Times are full-read seconds from
// read/script.json (writers.script/1), fetched through the room-gated media route.
//
// Performance: ~1,000 rows render once (memoised); on each tick only the old and the new active row are touched,
// imperatively (class, aria-current, progress). The active row is found by binary search (activeLineIndex) on
// timeupdate and, while playing, every animation frame.
// Scrolling: inside this panel only, never the page. A manual scroll (wheel, touch, scrollbar, keys) pauses following
// for 4 s; "Back to the current line" shows whenever the current line is out of view. A click or a chapter seek
// resumes following at once.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { activeLineIndex, parseScript, type ReadScript, type RoomManifest, type ScriptCharacter } from '@/lib/writers-core';
import { mediaUrl } from './shared';

const HOLD_MS = 4000;
const SEEK_NUDGE = 0.02;            // land just inside the line, never on the previous one's tail
const NEUTRAL = '#a9aeb8';
const STEPS = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 };

type Scene = RoomManifest['scenes'][number];

function speakerLabel(who: string[], chars: Map<string, ScriptCharacter>, ensemble: number) {
  const people = who.filter((w) => w !== 'narrator');
  if (!people.length) return null;
  if (ensemble >= 3 && people.length >= ensemble) return [{ id: 'all', name: 'All', color: chars.get(people[0])?.color ?? NEUTRAL }];
  return people.map((id) => chars.get(id) ?? { id, name: id, color: NEUTRAL });
}

/** The rows. Rendered once per script; ReadAlong's own state changes never re-render them. */
const Rows = memo(function Rows({ script }: { script: ReadScript }) {
  const chars = new Map(script.characters.map((c) => [c.id, c]));
  const ensemble = script.characters.filter((c) => c.id !== 'narrator').length;
  return (
    <ol className="ra-lines">
      {script.lines.map((l, k) => {
        const kind = l.kind === 'heading' ? 'heading' : l.kind === 'line' ? 'line' : 'direction';
        const who = kind === 'line' ? speakerLabel(l.who, chars, ensemble) : null;
        return (
          <li key={`${l.i}-${k}`} className={`ra-row ${kind}`}>
            <button type="button" className="ra-hit" data-k={k} tabIndex={k === 0 ? 0 : -1}>
              {who ? (
                <span className="ra-who">
                  {who.map((w, j) => (
                    <span key={w.id}>
                      {j ? <span className="ra-amp">{j === who.length - 1 ? ' & ' : ', '}</span> : null}
                      <span style={{ color: w.color }}>{w.name}</span>
                    </span>
                  ))}
                </span>
              ) : null}
              <span className="ra-text">{l.text}</span>
              {l.read_as ? (
                <span className="ra-readas" title="Your script is unchanged. This is how the table read performed it.">
                  read as &ldquo;{l.read_as}&rdquo;
                </span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
});

function ReadAlongImpl({ audio, roomId, path, scenes }: { audio: RefObject<HTMLAudioElement | null>; roomId: string; path: string; scenes: Scene[] }) {
  const [script, setScript] = useState<ReadScript | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sceneN, setSceneN] = useState<number | null>(null);
  const [offscreen, setOffscreen] = useState(false);
  const [playing, setPlaying] = useState(false);

  const scroller = useRef<HTMLDivElement>(null);
  const cur = useRef(-1);
  const roving = useRef(0);
  const holdUntil = useRef(0);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressOn = useRef(true);

  // ---- load the script (through the media route: signed in, in the room, manifest-listed)
  useEffect(() => {
    let live = true;
    setFailed(false);
    fetch(mediaUrl(roomId, path), { cache: 'no-store', credentials: 'same-origin' })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const s = parseScript(await r.json());
        if (!s) throw new Error('shape');
        if (live) setScript(s);
      })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [roomId, path, attempt]);

  const starts = useMemo(() => (script ? Float64Array.from(script.lines, (l) => l.start) : new Float64Array()), [script]);
  const headings = useMemo(() => {
    const h = new Map<number, string>();
    script?.lines.forEach((l) => { if (l.kind === 'heading' && !h.has(l.scene)) h.set(l.scene, l.text.replace(/[.\s]+$/, '')); });
    return h;
  }, [script]);

  const rowEl = useCallback((k: number) => (k >= 0 ? scroller.current?.querySelector<HTMLButtonElement>(`button[data-k="${k}"]`) ?? null : null), []);

  const rowInView = useCallback((el: HTMLElement) => {
    const s = scroller.current;
    if (!s) return true;
    const top = el.offsetTop - s.scrollTop;
    return top + el.offsetHeight > 8 && top < s.clientHeight - 8;
  }, []);

  /** Scroll the PANEL (never the page) so row k sits about a third of the way down. */
  const scrollToRow = useCallback((k: number, force: boolean) => {
    const s = scroller.current, el = rowEl(k);
    if (!s || !el) return;
    const top = el.offsetTop - s.scrollTop, h = s.clientHeight;
    if (!force && top >= h * 0.12 && top + Math.min(el.offsetHeight, h * 0.4) <= h * 0.62) return;   // comfortably in view
    const target = el.offsetHeight > h * 0.6 ? el.offsetTop - 12 : el.offsetTop - h * 0.32;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const far = Math.abs(target - s.scrollTop) > h * 2;
    s.scrollTo({ top: Math.max(0, target), behavior: reduce || far ? 'auto' : 'smooth' });
  }, [rowEl]);

  const checkOffscreen = useCallback(() => {
    const el = rowEl(cur.current);
    setOffscreen(!!el && !rowInView(el));
  }, [rowEl, rowInView]);

  /** Move the highlight from the old row to row k (two DOM nodes, no React render of the list). */
  const setActive = useCallback((k: number, follow: boolean) => {
    const prev = cur.current;
    if (k !== prev) {
      const pe = rowEl(prev);
      if (pe) { pe.classList.remove('is-on'); pe.removeAttribute('aria-current'); pe.style.removeProperty('--ra-p'); }
      cur.current = k;
      const ne = rowEl(k);
      if (ne) { ne.classList.add('is-on'); ne.setAttribute('aria-current', 'true'); }
      // roving tab stop follows the read while focus is elsewhere, so Tab lands on the current line
      const s = scroller.current;
      if (ne && s && !s.contains(document.activeElement)) {
        const old = rowEl(roving.current);
        if (old && old !== ne) old.tabIndex = -1;
        ne.tabIndex = 0;
        roving.current = k;
      }
      if (script) setSceneN(k >= 0 ? script.lines[k].scene : script.lines[0]?.scene ?? null);
    }
    if (k >= 0 && (follow || k !== prev) && Date.now() >= holdUntil.current) scrollToRow(k, follow);
    checkOffscreen();
  }, [rowEl, scrollToRow, checkOffscreen, script]);

  const releaseHold = useCallback(() => {
    holdUntil.current = 0;
    if (holdTimer.current) { clearTimeout(holdTimer.current); holdTimer.current = null; }
  }, []);

  const hold = useCallback(() => {
    holdUntil.current = Date.now() + HOLD_MS;
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      holdUntil.current = 0;
      const a = audio.current;
      if (a && !a.paused && cur.current >= 0) { scrollToRow(cur.current, true); }   // playing: pick the read back up
    }, HOLD_MS);
  }, [audio, scrollToRow]);

  // ---- follow the audio
  useEffect(() => {
    const a = audio.current;
    if (!a || !script) return;
    const lines = script.lines;
    let raf = 0;
    progressOn.current = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const tick = (follow = false) => {
      const t = a.currentTime;
      const k = activeLineIndex(starts, t);
      setActive(k, follow);
      if (k >= 0 && progressOn.current) {
        const l = lines[k], el = rowEl(k);
        if (el) el.style.setProperty('--ra-p', String(l.end > l.start ? Math.min(1, Math.max(0, (t - l.start) / (l.end - l.start))) : 1));
      }
    };
    const loop = () => { tick(); raf = requestAnimationFrame(loop); };
    const onPlay = () => { setPlaying(true); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); };
    const onStop = () => { setPlaying(false); cancelAnimationFrame(raf); tick(); };
    const onTime = () => { if (a.paused) tick(); };          // while playing the frame loop already runs
    const onSeek = () => { releaseHold(); tick(true); };     // a chapter jump or line click: follow at once

    a.addEventListener('play', onPlay);
    a.addEventListener('pause', onStop);
    a.addEventListener('ended', onStop);
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('seeking', onSeek);
    a.addEventListener('seeked', onSeek);
    setPlaying(!a.paused);
    tick(a.currentTime > 0);
    if (!a.paused) raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      a.removeEventListener('play', onPlay);
      a.removeEventListener('pause', onStop);
      a.removeEventListener('ended', onStop);
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('seeking', onSeek);
      a.removeEventListener('seeked', onSeek);
    };
  }, [audio, script, starts, setActive, releaseHold, rowEl]);

  useEffect(() => () => { if (holdTimer.current) clearTimeout(holdTimer.current); }, []);

  // ---- manual scrolling pauses following (intent events only: our own smooth scrolls also fire `scroll`)
  useEffect(() => {
    const s = scroller.current;
    if (!s || !script) return;
    let raf = 0;
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(checkOffscreen); };
    const onPointer = (e: PointerEvent) => { if (e.target === s) hold(); };     // the scrollbar
    s.addEventListener('wheel', hold, { passive: true });
    s.addEventListener('touchmove', hold, { passive: true });
    s.addEventListener('pointerdown', onPointer);
    s.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      s.removeEventListener('wheel', hold);
      s.removeEventListener('touchmove', hold);
      s.removeEventListener('pointerdown', onPointer);
      s.removeEventListener('scroll', onScroll);
    };
  }, [script, hold, checkOffscreen]);

  // ---- play from a line
  const playFrom = useCallback((k: number) => {
    const a = audio.current, l = script?.lines[k];
    if (!a || !l) return;
    releaseHold();
    const t = l.start + SEEK_NUDGE;
    if (a.readyState < 1) a.addEventListener('loadedmetadata', () => { a.currentTime = t; }, { once: true });
    a.currentTime = t;
    a.play().catch(() => {});                    // synchronously inside the gesture (iOS)
    setActive(k, true);
  }, [audio, script, releaseHold, setActive]);

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-k]');
    if (!b) return;
    const k = Number(b.dataset.k);
    const old = rowEl(roving.current);
    if (old && old !== b) old.tabIndex = -1;
    b.tabIndex = 0;
    roving.current = k;
    playFrom(k);
  };

  const togglePlay = useCallback(() => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) a.play().catch(() => {}); else a.pause();
  }, [audio]);

  const focusRow = (k: number) => {
    if (!script) return;
    const n = Math.max(0, Math.min(script.lines.length - 1, k));
    const el = rowEl(n), old = rowEl(roving.current);
    if (!el) return;
    if (old && old !== el) old.tabIndex = -1;
    el.tabIndex = 0;
    roving.current = n;
    el.focus({ preventScroll: true });
    const s = scroller.current;
    if (s && !rowInView(el)) s.scrollTo({ top: Math.max(0, el.offsetTop - s.clientHeight * 0.32) });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as HTMLElement;
    if (e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();                          // no page scroll, no button activation: Space is play/pause here
      if (!e.repeat) togglePlay();
      return;
    }
    const k = t.dataset?.k != null ? Number(t.dataset.k) : null;
    const step = (STEPS as Record<string, number | undefined>)[e.key];
    if (step && k != null) { e.preventDefault(); hold(); focusRow(k + step); return; }
    if (e.key === 'Home' && k != null) { e.preventDefault(); hold(); focusRow(0); return; }
    if (e.key === 'End' && k != null) { e.preventDefault(); hold(); focusRow(Infinity); return; }
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(e.key) && t === scroller.current) hold();
  };
  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => { if (e.key === ' ' || e.key === 'Spacebar') e.preventDefault(); };

  const backToCurrent = () => {
    releaseHold();
    if (cur.current >= 0) { scrollToRow(cur.current, true); }
  };

  const sc = scenes.find((s) => s.n === sceneN);
  const heading = sceneN != null ? headings.get(sceneN) : null;

  return (
    <section className="ra" aria-labelledby="ra-title" onKeyDown={onKeyDown} onKeyUp={onKeyUp}>
      <header className="ra-bar">
        <div className="ra-where" aria-live="off">
          <p className="wr-eyebrow" id="ra-title">Read along</p>
          <b>{heading ?? (sc ? `Scene ${sc.n}` : 'The script')}{sc?.title ? <span className="wr-muted"> · {sc.title}</span> : null}</b>
        </div>
        <button type="button" className="ra-play" onClick={togglePlay} aria-label={playing ? 'Pause the table read' : 'Play the table read'} disabled={!script}>
          <span aria-hidden="true">{playing ? '❚❚' : '▶'}</span>
        </button>
      </header>

      <div className="ra-body">
        <div ref={scroller} className="ra-scroll" onClick={onClick} role="region" aria-label="Script. Space plays or pauses; arrow keys move between lines; Enter plays from a line.">
          {script ? (
            <Rows script={script} />
          ) : failed ? (
            <div className="ra-state">
              <p>We couldn&rsquo;t load the script just now.</p>
              <button type="button" className="wr-btn small" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
            </div>
          ) : (
            <div className="ra-state" aria-busy="true"><p className="wr-muted">Loading the script&hellip;</p></div>
          )}
        </div>
        {script && offscreen ? (
          <button type="button" className="ra-back" onClick={backToCurrent}>
            <span aria-hidden="true">↓</span> Back to the current line
          </button>
        ) : null}
      </div>
    </section>
  );
}

export const ReadAlong = memo(ReadAlongImpl);
