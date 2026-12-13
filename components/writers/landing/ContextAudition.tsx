'use client';
// The signature moment: one line, "I knew you'd come back.", performed in three contexts. One shared <audio>, so only
// one take plays at a time. Until the takes are recorded each card says so ("Performances recording") instead of
// pretending to play. The line itself is the transcript, printed on every card.
import { useRef, useState } from 'react';
import { track } from './beacon';
import type { AuditionContext } from '@/lib/writers-events-core';

export const LINE = 'I knew you’d come back.';
const CARDS: { name: AuditionContext; context: string }[] = [
  { name: 'Affection', context: 'She waited years for him.' },
  { name: 'Betrayal', context: 'He sold her out.' },
  { name: 'Threat', context: 'He’s here to finish it.' },
];

export function ContextAudition({ takes }: { takes: Record<AuditionContext, string | null> }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState<AuditionContext | null>(null);
  const [note, setNote] = useState('');

  async function pick(c: AuditionContext) {
    const src = takes[c];
    track('audition_play', { context: c, ready: !!src });
    const a = audio.current;
    if (!src || !a) {
      setNote(`The ${c} take is still being recorded. It will play here soon.`);
      return;
    }
    if (playing === c && !a.paused) { a.pause(); return; }
    a.src = src;
    try {
      await a.play();
      setPlaying(c);
      setNote(`Playing the ${c} take.`);
    } catch {
      setPlaying(null);
      setNote('Your browser blocked playback. Press the card again to play.');
    }
  }

  const anyReady = CARDS.some((c) => !!takes[c.name]);
  return (
    <div className="wrl-aud">
      <ul className="wrl-aud-cards" role="list">
        {CARDS.map((c) => {
          const ready = !!takes[c.name], on = playing === c.name;
          return (
            <li key={c.name}>
              <button type="button" className={`wrl-take${on ? ' on' : ''}${ready ? '' : ' pending'}`} onClick={() => pick(c.name)} aria-pressed={on}
                aria-label={`${c.name}: ${c.context} ${ready ? (on ? 'Pause this take' : 'Play this take') : 'Performance recording, not playable yet'}`}>
                <span className="wrl-take-top">
                  <span className="wrl-take-name">{c.name}</span>
                  <span className="wrl-take-play" aria-hidden="true">
                    {on ? <svg width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 1.5h2.5v9H2.5zM7 1.5h2.5v9H7z" fill="currentColor" /></svg>
                      : <svg width="12" height="12" viewBox="0 0 12 12"><path d="M3 1.5v9l7-4.5z" fill="currentColor" /></svg>}
                  </span>
                </span>
                <span className="wrl-take-ctx">{c.context}</span>
                <span className="wrl-take-line" aria-hidden="true">&ldquo;{LINE}&rdquo;</span>
                <span className="wrl-take-state" aria-hidden="true">{ready ? (on ? 'Now playing' : 'Tap to hear') : 'Performance recording'}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <audio ref={audio} preload="none" onEnded={() => { setPlaying(null); setNote(''); }} onPause={() => setPlaying(null)} />
      <p className="sr-only" role="status" aria-live="polite">{note}</p>
      {!anyReady ? <p className="wrl-small wrl-aud-state">Performances recording. The three takes will play here once they&rsquo;re recorded.</p> : null}
    </div>
  );
}
