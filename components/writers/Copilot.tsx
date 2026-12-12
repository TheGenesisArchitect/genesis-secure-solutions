'use client';
// The Copilot panel: cards from manifest.copilot. A card with a known action asks the studio for it; once the
// request is recorded the card says so (and keeps saying so on the next visit, from state).
import { useState } from 'react';
import type { RoomManifest } from '@/lib/writers';
import { useRoom } from './RoomState';
import { isRequestItem, type RequestItem } from './shared';

const ASK: Record<RequestItem, string> = {
  request_bible: 'Request my Character Bible',
  request_teaser: 'Request a teaser',
  foley_all: 'Room sound for every scene',
  listening_room: 'Open a listening room',
};

function Card({ c }: { c: RoomManifest['copilot'][number] }) {
  const { state, send } = useRoom();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const item = isRequestItem(c.action) ? c.action : null;
  const requested = item ? !!state.requests[item] : false;

  async function ask() {
    if (!item) return;
    setBusy(true); setErr(null);
    const r = await send({ action: 'request', item });
    setBusy(false);
    if (!r.ok) setErr(r.error);
  }

  return (
    <article className="wr-tip">
      <h3>{c.title}</h3>
      <p>{c.body}</p>
      {item ? (
        requested ? (
          <p className="wr-done-note" role="status">✓ Requested, the studio is on it</p>
        ) : (
          <button type="button" className="wr-btn primary small" onClick={ask} disabled={busy} aria-busy={busy} style={{ alignSelf: 'flex-start' }}>
            {busy ? 'Sending…' : ASK[item]}
          </button>
        )
      ) : null}
      {err ? <p className="wr-err" role="alert">{err}</p> : null}
    </article>
  );
}

export function Copilot({ m }: { m: RoomManifest }) {
  if (!m.copilot.length) return null;
  return (
    <section className="wr-card warm wr-copilot" aria-labelledby="wr-copilot">
      <p className="wr-eyebrow">Copilot · gives first</p>
      <h2 id="wr-copilot">From the Copilot</h2>
      {m.copilot.map((c) => <Card key={c.id} c={c} />)}
    </section>
  );
}
