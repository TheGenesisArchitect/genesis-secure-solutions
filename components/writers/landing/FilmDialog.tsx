'use client';
// "Watch the Film · 60s": a native modal <dialog> (focus moves in, Escape closes, focus returns to the button). Until a
// film is configured it says so plainly ("Film coming soon"); nothing is faked. With a film: native controls, a
// captions track and a transcript link. The video only loads when the dialog opens (preload="none").
import { useRef, useState } from 'react';
import { track } from './beacon';

export type FilmMedia = { src: string; captions: string | null; transcript: string | null } | null;

export function FilmDialog({ film }: { film: FilmMedia }) {
  const ref = useRef<HTMLDialogElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const [open, setOpen] = useState(false);

  function show() {
    track('hero_play', { film: !!film });
    ref.current?.showModal();
    setOpen(true);
  }
  function close() {
    vid.current?.pause();
    ref.current?.close();
  }

  return (
    <>
      <button ref={btn} type="button" className="wrl-btn ghost" onClick={show} aria-haspopup="dialog">
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.5v9l7-4.5z" fill="currentColor" /></svg>
        Watch the Film · 60s
      </button>
      <dialog ref={ref} className="wrl-dialog" aria-labelledby="wrl-film-h" onClose={() => { setOpen(false); vid.current?.pause(); btn.current?.focus(); }}
        onClick={(e) => { if (e.target === ref.current) close(); }}>
        <div className="wrl-dialog-in">
          <div className="wrl-dialog-head">
            <h2 id="wrl-film-h">The Writer&rsquo;s Room · the film</h2>
            <button type="button" className="wrl-btn ghost small" onClick={close} autoFocus>Close<span className="sr-only"> the film</span></button>
          </div>
          {film ? (
            <>
              <video ref={vid} className="wrl-film" controls playsInline preload="none" src={open ? film.src : undefined}>
                {film.captions ? <track kind="captions" src={film.captions} srcLang="en" label="English" default /> : null}
              </video>
              <p className="wrl-small">
                {film.transcript ? <a href={film.transcript}>Read the transcript</a> : 'Transcript coming with the film.'}
              </p>
            </>
          ) : (
            <div className="wrl-soon" role="status">
              <p className="wrl-eyebrow">Film coming soon</p>
              <p>Our 60-second film is in production. Until it premieres, hear the idea for yourself: the same line, performed three ways, is just below.</p>
              <p className="wrl-small">When it arrives it will have captions and a full transcript.</p>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}
