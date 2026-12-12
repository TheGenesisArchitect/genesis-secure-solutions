'use client';
// Shown when a Tier 1 writer has used every submission. The server already refuses the upload (402 from
// /api/writers/upload-token and /api/writers/projects); this is the professional way forward, not the guard.
import { useState } from 'react';
import Link from 'next/link';

export function UpgradePrompt({ quota, requested, message }: { quota: number; requested: boolean; message?: string | null }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'err'>(requested ? 'done' : 'idle');
  async function ask() {
    setState('busy');
    try {
      const res = await fetch('/api/writers/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'request_upgrade' }) });
      setState(res.ok ? 'done' : 'err');
    } catch { setState('err'); }
  }
  return (
    <section className="wr-card warm wr-upgrade" aria-labelledby="wr-upgrade-h" role="region">
      <p className="wr-eyebrow">Tier 1 · {quota} of {quota} submissions used</p>
      <h2 id="wr-upgrade-h">You&rsquo;ve filled your shelf.</h2>
      <p className="wr-soft" style={{ margin: 0, fontSize: 16, lineHeight: 1.55 }}>
        {message && !/submissions on Tier 1/.test(message) ? `${message} ` : ''}
        Tier 1 includes {quota} scripts, each prepared as a full production. To bring another script into the room, move up to the next plan.
      </p>
      <ul className="wr-upgrade-list">
        <li>More submissions on one account</li>
        <li>Every script cast, read and given its own room</li>
        <li>Your current projects stay exactly as they are</li>
      </ul>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        {state === 'done' ? (
          <p className="wr-done-note" role="status" style={{ margin: 0 }}>Upgrade requested. We&rsquo;ll be in touch by email to set it up.</p>
        ) : (
          <button type="button" className="wr-btn primary" onClick={ask} disabled={state === 'busy'} aria-busy={state === 'busy'}>{state === 'busy' ? 'Sending…' : 'Request an upgrade'}</button>
        )}
        <Link href="/writers" className="wr-btn ghost">Back to your projects</Link>
      </div>
      {state === 'err' ? <div className="wr-alert" role="alert">We couldn&rsquo;t send that request. Please try again in a moment.</div> : null}
    </section>
  );
}
