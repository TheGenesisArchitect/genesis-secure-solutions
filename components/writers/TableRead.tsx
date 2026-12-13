'use client';
// The table read: the full read (one file, chapters seek inside it) or, when there is no full file, one file per
// scene. The scene playing is highlighted. Native controls plus real buttons keep it all keyboard accessible.
// With a full read AND a script (read.script), the Read along panel sits beside the player (stacked under it on
// narrow screens) and follows this same <audio>; there is never a second audio element.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RoomManifest } from '@/lib/writers';
import { clock, mediaUrl, minutes, numberWord } from './shared';
import { ReadAlong } from './ReadAlong';

type Scene = RoomManifest['scenes'][number];
type Group = { act: number; scenes: Scene[] };

export function TableRead({ m }: { m: RoomManifest }) {
  const audio = useRef<HTMLAudioElement>(null);
  const pendingSeek = useRef<number | null>(null);
  const full = m.read.full;
  const chapterMedia = useMemo(() => new Map(m.read.chapters.map((c) => [c.scene, c.media])), [m.read.chapters]);
  const [chapter, setChapter] = useState<number | null>(full ? null : m.read.chapters[0]?.scene ?? null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);

  const src = full ? mediaUrl(m.roomId, full.path) : chapter != null && chapterMedia.get(chapter) ? mediaUrl(m.roomId, chapterMedia.get(chapter)!.path) : null;

  const current: number | null = full
    ? m.scenes.find((s) => time >= s.start_s && time < s.end_s)?.n ?? null
    : chapter;

  const playable = (s: Scene) => (full ? true : chapterMedia.has(s.n));
  // the script's times are full-read seconds: no full read, no read-along (older manifests have no script either)
  const scriptPath = full && m.read.script?.path ? m.read.script.path : null;

  useEffect(() => {
    // Per-scene mode: after the source changes, start the newly chosen chapter.
    if (full || pendingSeek.current == null) return;
    const a = audio.current;
    if (!a) return;
    pendingSeek.current = null;
    a.play().catch(() => {});
  }, [src, full]);

  function go(s: Scene) {
    const a = audio.current;
    if (!a) return;
    if (full) {
      a.currentTime = Math.max(0, s.start_s);
      setTime(s.start_s);
      a.play().catch(() => {});
    } else if (chapter === s.n) {
      a.currentTime = 0;
      a.play().catch(() => {});
    } else {
      pendingSeek.current = 0;
      setChapter(s.n);
    }
  }

  // Other sections (Character Bible scene chips, the welcome card) ask the player to play a scene or a moment:
  // window CustomEvent 'wr:seek' {scene?: number, t?: number, play?: boolean}. Only ever on a click, never on its own.
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const on = (e: Event) => {
      const d = ((e as CustomEvent).detail ?? {}) as { scene?: unknown; t?: unknown; play?: unknown };
      const a = audio.current;
      document.getElementById('listen')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const s = typeof d.scene === 'number' ? m.scenes.find((x) => x.n === d.scene) : undefined;
      if (typeof d.t === 'number' && full && a) {
        const t = Math.max(0, d.t);
        if (a.readyState < 1) a.addEventListener('loadedmetadata', () => { a.currentTime = t; }, { once: true });
        else a.currentTime = t;
        setTime(t);
        a.play().catch(() => {});
      } else if (s && (full || chapterMedia.has(s.n))) goRef.current(s);
      else if (d.play && a) a.play().catch(() => {});
    };
    window.addEventListener('wr:seek', on);
    return () => window.removeEventListener('wr:seek', on);
  }, [m.scenes, full, chapterMedia]);

  // "Continue from Scene N" (P0 welcome): the last position is remembered per room on this device; returning shows a
  // button near the player. It never plays on its own.
  const posKey = `wr-pos:${m.roomId}`;
  const [resume, setResume] = useState<{ scene: number; t: number | null } | null>(null);
  const lastSave = useRef(0);
  useEffect(() => {
    try {
      const r = JSON.parse(localStorage.getItem(posKey) ?? 'null') as { scene?: unknown; t?: unknown } | null;
      if (!r || typeof r.scene !== 'number' || !m.scenes.some((s) => s.n === r.scene)) return;
      const t = typeof r.t === 'number' && Number.isFinite(r.t) ? r.t : null;
      const firstScene = m.scenes[0]?.n;
      if (t !== null ? t > 20 && t < m.read.duration_s - 15 : r.scene !== firstScene) setResume({ scene: r.scene, t });
    } catch { /* private mode */ }
  }, [posKey, m.scenes, m.read.duration_s]);
  function remember(force: boolean) {
    const a = audio.current;
    const now = Date.now();
    if (!a || (!force && now - lastSave.current < 5000)) return;
    const t = a.currentTime;
    const scene = full ? m.scenes.find((s) => t >= s.start_s && t < s.end_s)?.n : chapter;
    if (scene == null) return;
    lastSave.current = now;
    try { localStorage.setItem(posKey, JSON.stringify({ scene, t: full ? Math.round(t) : null })); } catch { /* ignore */ }
  }
  function continueFrom() {
    const r = resume;
    if (!r) return;
    setResume(null);
    if (r.t !== null && full) window.dispatchEvent(new CustomEvent('wr:seek', { detail: { t: r.t } }));
    else { const s = m.scenes.find((x) => x.n === r.scene); if (s) go(s); }
  }

  function onEnded() {
    setPlaying(false);
    if (full || chapter == null) return;
    // Per-scene mode: carry on to the next scene that has audio.
    const order = m.scenes.map((s) => s.n).filter((n) => chapterMedia.has(n));
    const i = order.indexOf(chapter);
    if (i >= 0 && i + 1 < order.length) { pendingSeek.current = 0; setChapter(order[i + 1]); }
  }

  const byAct = m.acts.length
    ? m.acts.map((a) => ({ act: a.act, scenes: m.scenes.filter((s) => s.act === a.act) }))
    : [{ act: 0, scenes: m.scenes }];
  const currentScene = m.scenes.find((s) => s.n === current);
  const total = minutes(m.read.duration_s);

  if (!src && !m.read.chapters.length) {
    return (
      <section className="wr-card" aria-labelledby="wr-read">
        <h2 id="wr-read">Table read</h2>
        <p className="wr-soft">Your table read is still being prepared. We&rsquo;ll email you when it&rsquo;s ready.</p>
      </section>
    );
  }

  return (
    <section className={`wr-card wr-player${scriptPath ? ' has-script' : ''}`} aria-labelledby="wr-read" id="listen">
      <div className="wr-head">
        <div>
          <p className="wr-eyebrow">Table read</p>
          <h2 id="wr-read">{m.read.title || 'The full read'}</h2>
        </div>
        <span className="mono wr-muted">
          {[total, m.characters.length ? `${m.characters.length} voices` : null, m.read.narration ? 'with narration' : null].filter(Boolean).join(' · ')}
        </span>
      </div>

      <div className={scriptPath ? 'wr-read-grid' : 'wr-read-solo'}>
        <div className="wr-read-player">
          {src ? (
            <audio
              ref={audio}
              src={src}
              controls
              preload="metadata"
              aria-label={full ? 'Full table read' : `Table read, scene ${chapter}`}
              onTimeUpdate={(e) => { setTime(e.currentTarget.currentTime); remember(false); }}
              onPlay={() => { setPlaying(true); setResume(null); }}
              onPause={() => { setPlaying(false); remember(true); }}
              onEnded={onEnded}
            />
          ) : null}

          {resume && !playing ? (
            <button type="button" className="wr-btn small wr-continue" onClick={continueFrom}>
              <span aria-hidden="true">↻</span> Continue from Scene {resume.scene}
            </button>
          ) : null}

          <div className="wr-now" aria-live="polite">
            {currentScene ? (
              <>
                <span className="wr-eyebrow">{playing ? 'Now playing' : 'Paused at'}</span>
                <b>{currentScene.title}</b>
                {full ? <span className="mono wr-muted">{clock(time)}</span> : null}
              </>
            ) : null}
          </div>
        </div>

        {scriptPath ? <ReadAlong audio={audio} roomId={m.roomId} path={scriptPath} scenes={m.scenes} /> : null}

        <SceneNav
          roomId={m.roomId}
          groups={byAct}
          current={current}
          playing={playing}
          playable={playable}
          onGo={go}
        />
      </div>
    </section>
  );
}

/** Scene One with Foley: the featured room-sound pass. */
export function FoleyFeature({ m }: { m: RoomManifest }) {
  if (!m.foley.length) return null;
  return (
    <>
      {m.foley.map((f) => {
        const scene = m.scenes.find((s) => s.n === f.scene);
        return (
          <section key={`${f.scene}-${f.version}`} className="wr-feature" aria-labelledby={`wr-foley-${f.scene}`}>
            <span className="wr-new">New: room sound</span>
            <h3 id={`wr-foley-${f.scene}`}>Scene {numberWord(f.scene)} with Foley</h3>
            {scene ? <p className="wr-soft" style={{ margin: 0 }}>{scene.title}</p> : null}
            {f.note ? <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.55, color: '#e9d9c8' }}>{f.note}</p> : null}
            <audio src={mediaUrl(m.roomId, f.media.path)} controls preload="none" style={{ width: '100%', colorScheme: 'dark' }} aria-label={`Scene ${f.scene} with Foley`} />
            <span className="mono wr-muted" style={{ fontSize: 12 }}>Version {f.version}</span>
          </section>
        );
      })}
    </>
  );
}

/** Scenes navigator (operator 2026-12-13, Bag Lady has 142 scenes): collapsible so the room stays a clean workspace and
 *  everything below the script is a short scroll away. Collapsed it shows the scene playing with previous/next; open it
 *  adds a filter (number or title), act chips and a list that scrolls inside its own box, following the scene playing.
 *  The open/closed choice is remembered per room. Long scripts start collapsed; short ones start open. */
function SceneNav({ roomId, groups, current, playing, playable, onGo }: {
  roomId: string; groups: Group[]; current: number | null; playing: boolean; playable: (s: Scene) => boolean; onGo: (s: Scene) => void;
}) {
  const all = useMemo(() => groups.flatMap((g) => g.scenes), [groups]);
  const key = `wr-scenes-open:${roomId}`;
  const [open, setOpen] = useState(all.length <= 12);
  const [q, setQ] = useState('');
  const [act, setAct] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try { const v = localStorage.getItem(key); if (v === '1' || v === '0') setOpen(v === '1'); } catch { /* private mode */ }
  }, [key]);
  const toggle = () => setOpen((o) => { try { localStorage.setItem(key, o ? '0' : '1'); } catch { /* ignore */ } return !o; });

  // keep the scene playing in view INSIDE the list box (never scrolls the page)
  useEffect(() => {
    if (!open || current == null) return;
    const b = box.current, el = b?.querySelector<HTMLElement>(`[data-n="${current}"]`);
    if (!b || !el) return;
    const top = el.offsetTop, bottom = top + el.offsetHeight;   // the list box is the offsetParent
    if (top < b.scrollTop || bottom > b.scrollTop + b.clientHeight) b.scrollTo({ top: Math.max(0, top - b.clientHeight / 3) });
  }, [open, current]);

  const idx = current == null ? -1 : all.findIndex((s) => s.n === current);
  const step = (d: number) => {
    for (let k = (idx < 0 ? (d > 0 ? -1 : all.length) : idx) + d; k >= 0 && k < all.length; k += d) {
      if (playable(all[k])) { onGo(all[k]); return; }
    }
  };
  const cur = idx >= 0 ? all[idx] : null;
  const needle = q.trim().toLowerCase();
  const shown = groups
    .filter((g) => act == null || g.act === act)
    .map((g) => ({ ...g, scenes: g.scenes.filter((s) => !needle || String(s.n) === needle.replace(/^sc\s*/, '') || s.title.toLowerCase().includes(needle)) }))
    .filter((g) => g.scenes.length);
  const count = shown.reduce((n, g) => n + g.scenes.length, 0);

  return (
    <div className={`wr-chapters${open ? ' open' : ''}`}>
      <div className="wr-scn-bar">
        <button type="button" className="wr-scn-toggle" aria-expanded={open} aria-controls={`wr-scn-${roomId}`} onClick={toggle}>
          <span className="chev" aria-hidden="true">{open ? '\u25BE' : '\u25B8'}</span>
          Scenes <span className="wr-muted mono">{all.length}</span>
        </button>
        <div className="wr-scn-step">
          <button type="button" className="wr-btn ghost small" onClick={() => step(-1)} disabled={idx <= 0} aria-label="Previous scene">&#8249;</button>
          <button type="button" className="wr-btn ghost small" onClick={() => step(1)} disabled={idx >= all.length - 1} aria-label="Next scene">&#8250;</button>
        </div>
      </div>
      {!open && cur ? (
        <p className="wr-scn-cur"><span className="mono wr-muted">Sc {cur.n}</span> {cur.title}</p>
      ) : null}
      {open ? (
        <div id={`wr-scn-${roomId}`} className="wr-scn-panel">
          {all.length > 12 ? (
            <div className="wr-scn-tools">
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a scene (number or place)"
                aria-label="Find a scene" className="wr-scn-find" />
              {groups.length > 1 ? (
                <div className="wr-scn-acts" role="group" aria-label="Filter by act">
                  <button type="button" aria-pressed={act == null} onClick={() => setAct(null)}>All</button>
                  {groups.map((g) => (
                    <button key={g.act} type="button" aria-pressed={act === g.act} onClick={() => setAct(act === g.act ? null : g.act)}>Act {g.act}</button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          <div className="wr-scn-list" ref={box}>
            {count === 0 ? <p className="wr-soft" style={{ margin: '8px 4px' }}>No scene matches &ldquo;{q}&rdquo;.</p> : null}
            {shown.map((g) => (
              <div key={g.act} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {g.act ? <h3>Act {numberWord(g.act)}</h3> : null}
                <ol>
                  {g.scenes.map((s) => {
                    const on = s.n === current;
                    return (
                      <li key={s.n} data-n={s.n}>
                        <button type="button" className="wr-chap" aria-current={on ? 'true' : undefined} disabled={!playable(s)}
                          onClick={() => onGo(s)} aria-label={`Play scene ${s.n}: ${s.title}, starts at ${clock(s.start_s)}`}>
                          <span className="n">
                            {on && playing ? <span className="eq" aria-hidden="true"><i /><i /><i /></span> : null}
                            Sc {s.n}
                          </span>
                          <span className="t">{s.title}</span>
                          <span className="time">{clock(s.start_s)} · {clock(Math.max(0, s.end_s - s.start_s))}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
