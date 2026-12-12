'use client';
// Cover choice (and the hero cover that follows it). The chosen cover comes from state; until one is chosen it is A.
import { useState } from 'react';
import type { RoomManifest } from '@/lib/writers';
import { useRoom } from './RoomState';
import { chosenCover, mediaUrl } from './shared';

export function HeroCover({ m }: { m: RoomManifest }) {
  const { state } = useRoom();
  const c = chosenCover(m, state.cover);
  if (!c) return null;
  return (
    <div className="cover">
      <img src={mediaUrl(m.roomId, c.media.path)} alt={`Cover for ${m.title}: ${c.label}`} />
    </div>
  );
}

export function CoverChoice({ m }: { m: RoomManifest }) {
  const { state, send } = useRoom();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!m.covers.length) return null;
  const current = state.cover && m.covers.some((c) => c.id === state.cover) ? state.cover : null;

  async function pick(id: string) {
    setBusy(id); setErr(null);
    const r = await send({ action: 'choose_cover', coverId: id });
    setBusy(null);
    if (!r.ok) setErr(r.error);
  }

  return (
    <section className="wr-card" aria-labelledby="wr-covers">
      <div className="wr-head">
        <h2 id="wr-covers">Choose your cover</h2>
        <span className="wr-muted" style={{ fontSize: 14 }}>Made from your script by our Art Director. Your pick becomes your thumbnail everywhere.</span>
      </div>
      <div className="wr-covers">
        {m.covers.map((c) => {
          const on = current === c.id;
          return (
            <div key={c.id} className={'wr-cover' + (on ? ' on' : '')}>
              <img src={mediaUrl(m.roomId, (c.thumb ?? c.media).path)} alt={`Cover option: ${c.label}`} loading="lazy" />
              <div className="body">
                <b>{c.label}</b>
                {on ? (
                  <span className="wr-done-note" role="status">✓ Your cover</span>
                ) : (
                  <button type="button" className="wr-btn small" onClick={() => pick(c.id)} disabled={busy !== null} aria-busy={busy === c.id}>
                    {busy === c.id ? 'Saving…' : 'Choose this cover'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {err ? <p className="wr-err" role="alert">{err}</p> : null}
    </section>
  );
}
