'use client';
// The slim screen-only bar above the printed edition (hidden in print): back to the room, and Save as PDF. With
// `autoPrint` (?print=1) it opens the print dialog once, after the fonts and every image are ready.
import { useEffect } from 'react';

declare global { interface Window { __bpPrinted?: boolean } }

export function EditionBar({ roomId, canPrint, autoPrint }: { roomId: string; canPrint: boolean; autoPrint: boolean }) {
  useEffect(() => {
    if (!autoPrint || !canPrint) return;
    let cancelled = false;
    (async () => {
      try { await document.fonts.ready; } catch { /* print anyway */ }
      await Promise.all([...document.images].map((i) => (i.complete ? Promise.resolve() : i.decode().catch(() => undefined))));
      // strict mode mounts twice: only the surviving mount prints, and only once per page
      if (cancelled || window.__bpPrinted) return;
      window.__bpPrinted = true;
      setTimeout(() => window.print(), 120);
    })();
    return () => { cancelled = true; };
  }, [autoPrint, canPrint]);
  return (
    <nav className="bp-bar" aria-label="Printed edition">
      <a href={`/writers/${roomId}#wr-bible`}>← Back to the Writer's Room</a>
      {canPrint ? <button type="button" onClick={() => window.print()}>Download the Bible (PDF)</button> : null}
    </nav>
  );
}
