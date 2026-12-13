'use client';
// Meet the Cast: one card per character, each with its voice sample. One shared <audio> means one sample at a time,
// and the room's OneSoundAtATime pauses the table read when a sample starts (and the reverse).
// A character with a profile (newer packages) gets a collapsed "How we hear them" disclosure; manifest text is
// rendered as text, never HTML, and fields of the wrong type are skipped.
import { useRef, useState } from 'react';
import type { RoomManifest } from '@/lib/writers';
import { mediaUrl } from './shared';

const txt = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

function Profile({ p }: { p: unknown }) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const r = p as Record<string, unknown>;
  const rows = ([['Speech', txt(r.speech)], ['Arc', txt(r.arc)], ['Relationships', txt(r.relationships)]] as const).filter(([, v]) => v);
  const palette = Array.isArray(r.palette) ? r.palette.map(txt).filter((x): x is string => !!x).slice(0, 12) : [];
  if (!rows.length && !palette.length) return null;
  return (
    <details className="wr-profile">
      <summary>How we hear them</summary>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
        {palette.length ? (
          <div><dt>Palette</dt><dd className="wr-tags">{palette.map((t, i) => <span key={i} className="wr-tag">{t}</span>)}</dd></div>
        ) : null}
      </dl>
    </details>
  );
}

export function Cast({ m }: { m: RoomManifest }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!m.characters.length) return null;
  const names = new Map(m.characters.map((c) => [c.id, c.name]));

  function toggle(id: string, path: string) {
    const a = audio.current;
    if (!a) return;
    setErr(null);
    if (on === id && playing) { a.pause(); return; }
    if (on !== id) { a.src = mediaUrl(m.roomId, path); setOn(id); }
    a.play().catch(() => setErr("That sample wouldn't play. Please try again."));
  }

  return (
    <section className="wr-card" aria-labelledby="wr-cast">
      <div className="wr-head">
        <h2 id="wr-cast">Meet the Cast</h2>
        <span className="wr-muted" style={{ fontSize: 14 }}>Each voice was cast from your pages. Tap to hear them.</span>
      </div>
      <audio
        ref={audio}
        preload="none"
        hidden
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => { if (on) { setPlaying(false); setErr("That sample couldn't load. Please try again."); } }}
      />
      {err ? <p className="wr-err" role="alert">{err}</p> : null}
      <div className="wr-cast">
        {m.characters.map((c) => {
          const active = on === c.id && playing;
          const to = (c.speaks_most_to ?? []).map((id) => names.get(id) ?? id).filter(Boolean);
          return (
            <article key={c.id} className={'wr-person' + (active ? ' on' : '')}>
              <h3>{c.name}</h3>
              <div className="meta">
                <span className="num">{c.lines.toLocaleString('en-US')} lines</span>
                {to.length ? <span>Speaks most to {to.join(', ')}</span> : null}
              </div>
              {c.note ? <p>{c.note}</p> : null}
              {c.voice ? <span className="voice">Voice: {c.voice}</span> : null}
              <Profile p={c.profile} />
              {c.sample ? (
                <button type="button" className={'wr-btn small' + (active ? ' primary' : '')} aria-pressed={active} onClick={() => toggle(c.id, c.sample!.path)}>
                  <span aria-hidden="true">{active ? '❚❚' : '▶'}</span>
                  {active ? `Pause ${c.name}` : `Hear ${c.name}`}
                </button>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
