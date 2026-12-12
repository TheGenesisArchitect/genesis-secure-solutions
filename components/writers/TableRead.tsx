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
              onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={onEnded}
            />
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

        <div className="wr-chapters">
          {byAct.map((g) => (
            <div key={g.act} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {g.act ? <h3>Act {numberWord(g.act)}</h3> : null}
              <ol>
                {g.scenes.map((s) => {
                  const on = s.n === current;
                  return (
                    <li key={s.n}>
                      <button
                        type="button"
                        className="wr-chap"
                        aria-current={on ? 'true' : undefined}
                        disabled={!playable(s)}
                        onClick={() => go(s)}
                        aria-label={`Play scene ${s.n}: ${s.title}, starts at ${clock(s.start_s)}`}
                      >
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
