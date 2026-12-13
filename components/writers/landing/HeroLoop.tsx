'use client';
// MediaFallback for the hero: the poster is always there (server-rendered, the page never waits on media). The 12 s
// muted loop is added on top ONLY when one is configured, the visitor hasn't asked for reduced motion, the network
// isn't slow or in data-saver, and the browser lets it autoplay. Any failure leaves the poster as it was.
import { useEffect, useRef, useState } from 'react';

type Conn = { saveData?: boolean; effectiveType?: string };

export function HeroLoop({ src }: { src: string | null }) {
  const [on, setOn] = useState(false);
  const [shown, setShown] = useState(false);
  const v = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!src) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const c = (navigator as Navigator & { connection?: Conn }).connection;
    if (reduce.matches || c?.saveData || /(^|-)2g$/.test(c?.effectiveType ?? '')) return;
    setOn(true);
    const stop = () => { if (reduce.matches) { v.current?.pause(); setShown(false); } };
    reduce.addEventListener('change', stop);
    return () => reduce.removeEventListener('change', stop);
  }, [src]);
  useEffect(() => {
    if (!on || !v.current) return;
    v.current.play().then(() => setShown(true)).catch(() => setOn(false));
  }, [on]);
  if (!src || !on) return null;
  return <video ref={v} className={`wrl-loop${shown ? ' shown' : ''}`} src={src} muted loop playsInline preload="metadata" aria-hidden="true" tabIndex={-1} onError={() => setOn(false)} />;
}
