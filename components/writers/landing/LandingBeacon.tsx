'use client';
// landing_view once per page view, and cta_click for any element marked data-cta="hero|nav|access" (links and the
// inline join form). One small listener; the static sections stay server-rendered.
import { useEffect } from 'react';
import { track } from './beacon';

export function LandingBeacon({ preview }: { preview: boolean }) {
  useEffect(() => {
    track('landing_view', preview ? { preview: true } : {});
    const onClick = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.('a[data-cta]');
      if (el) track('cta_click', { where: el.getAttribute('data-cta') ?? '' });
    };
    const onSubmit = (e: SubmitEvent) => {
      const f = e.target as HTMLFormElement | null;
      if (f?.dataset?.cta) track('cta_click', { where: f.dataset.cta });
    };
    document.addEventListener('click', onClick);
    document.addEventListener('submit', onSubmit);
    return () => { document.removeEventListener('click', onClick); document.removeEventListener('submit', onSubmit); };
  }, [preview]);
  return null;
}
