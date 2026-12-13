'use client';
// First visit to a room (per room, per device): a quiet welcome with three ways in. Not a modal: it sits above the
// room and goes when dismissed. Nothing plays until the writer presses play.
import { useEffect, useState } from 'react';

export function WelcomeCard({ roomId, firstName }: { roomId: string; firstName?: string | null }) {
  const key = `wr-welcome:${roomId}`;
  const [show, setShow] = useState(false);
  useEffect(() => { try { setShow(localStorage.getItem(key) !== '1'); } catch { setShow(false); } }, [key]);
  if (!show) return null;
  const dismiss = () => { try { localStorage.setItem(key, '1'); } catch { /* private mode */ } setShow(false); };
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <section className="wr-welcome-card" aria-labelledby="wr-welcome-h">
      <div>
        <h2 id="wr-welcome-h">Welcome{firstName ? `, ${firstName}` : ''}.</h2>
        <p>Your script, performed by a full cast. Start wherever you like.</p>
      </div>
      <div className="acts">
        <button type="button" className="wr-btn primary small" onClick={() => window.dispatchEvent(new CustomEvent('wr:seek', { detail: { play: true } }))}>
          <span aria-hidden="true">▶</span> Press play
        </button>
        <button type="button" className="wr-btn small" onClick={() => scrollTo('wr-cast')}>Meet the cast</button>
        <button type="button" className="wr-btn small" onClick={() => {
          const t = document.querySelector<HTMLTextAreaElement>('[data-wr-note]');
          if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'center' }); t.focus({ preventScroll: true }); }
        }}>Leave a note</button>
        <button type="button" className="wr-btn ghost small" onClick={dismiss} aria-label="Dismiss the welcome">Got it</button>
      </div>
    </section>
  );
}
