'use client';
// The Merge page as one scroll: each chapter asks the pinned phone to show its screen. On small screens the phone is
// the page itself, so chapters only read; nothing auto-switches.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Wordmark } from '@/components/Wordmark';
import { MergeApp } from './MergeApp';
import { MergeRoad } from './MergeRoad';

type Chapter = { id: string; tab?: 'today' | 'trip' | 'wallet' | 'ledger' | 'safety'; kicker: string; title: string; body: string; try?: string };
const CHAPTERS: Chapter[] = [
  { id: 'match', tab: 'today', kicker: '01 · Match', title: 'Matched by people, not just places.', body: 'Coworkers first, then neighbors on your route. Every driver shows a verified photo, the exact car, the walk to pickup and your fair share before you book.', try: 'Tap the location button to put your real GPS on the map.' },
  { id: 'pickup', tab: 'today', kicker: '02 · Pickup', title: 'Know the car before it pulls up.', body: 'After you book, the plate appears and the Pickup Beacon brings your driver to your pin. Both of you confirm face, car and plate. A driver never sees a rider\'s face before booking.', try: 'Tap "Ride with Marcus", then "Running 2 min late".' },
  { id: 'express', tab: 'trip', kicker: '03 · Ride', title: 'Three in the car. The Express Lane is free.', body: 'Merge gets the driver\'s Peach Pass ready, finds the third seat and prompts the official Peach Pass Verify app at the right moment. Trip proof is zero-tap.', try: 'Tap "I\'m in the car" and watch the trip run live.' },
  { id: 'wallet', tab: 'wallet', kicker: '04 · Fair split', title: 'Cost shared, never marked up.', body: 'Every share is capped at the real cost at the IRS mileage rate, so drivers recover their costs and rides stay not-for-hire. Employer subsidies and parking split automatically.' },
  { id: 'ledger', tab: 'ledger', kicker: '05 · Driver ledger', title: 'Pull into a gas station. Merge remembers.', body: 'A geofence nudges the driver to snap the receipt; Claude reads it straight into a tax-ready ledger. At year end, one download for the tax preparer.', try: 'Tap "Simulate a gas stop", then try the sample receipt.' },
  { id: 'safety', tab: 'safety', kicker: '06 · Safety', title: 'Safe from the first tap.', body: 'Verified work email, license and live selfie. Share-my-trip, same-day reports and Guaranteed Ride Home through Georgia Commute Options when plans change.' },
];

function go(detail: object) { window.dispatchEvent(new CustomEvent('merge:go', { detail })); }

export function MergeStory() {
  const [active, setActive] = useState('');
  const [copied, setCopied] = useState(false);
  const refs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    const wide = window.matchMedia('(min-width: 901px)');
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const id = (e.target as HTMLElement).dataset.ch!;
        setActive(id);
        const ch = CHAPTERS.find((c) => c.id === id);
        if (ch?.tab && wide.matches) go({ tab: ch.tab });
      }
    }, { rootMargin: '-45% 0px -45% 0px' });
    Object.values(refs.current).forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  async function share() {
    const url = `${location.origin}/pilot/merge`;
    if (navigator.share) { navigator.share({ title: 'Merge · carpool pilot demo', text: 'Two commutes in. One car out.', url }).catch(() => {}); return; }
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2400); } catch {}
  }

  return (
    <main className="ms">
      <div className="mr-grid" aria-hidden="true" />
      <div className="ms-col">
        <MergeRoad active={active} />
        <section className="ms-hero" ref={(el) => { refs.current.hero = el; }} data-ch="hero">
          <div className="mg-brand"><svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true"><path d="M4 8 C14 8 16 18 18 18 M4 28 C14 28 16 18 18 18 L32 18" fill="none" stroke="#47C1C4" strokeWidth="4" strokeLinecap="round" /><circle cx="32" cy="18" r="3.5" fill="#FF9A5C" /></svg><span>Merge</span></div>
          <p className="mg-eyebrow">Peer-to-peer carpool pilot · Georgia Commute Options</p>
          <h1>Two commutes in.<br />One car out.</h1>
          <p className="mg-lede">A working demo for the Atlanta Regional Commission&apos;s carpool technology pilot. The map, your GPS position, receipt reading and Ask Helix are live; people, trips and money are sample data. Faces and cars are AI-generated: no real person is pictured.</p>
          <div className="ms-ctas">
            <button className="ms-cta ms-cta-peach" onClick={() => go({ signup: true })}>Try the sign-up</button>
            <button className="ms-cta" onClick={share}>{copied ? 'Link copied' : 'Share this demo'}</button>
            <Link className="ms-cta" href="/pilot/merge/console">ARC pilot dashboard</Link>
          </div>
          <p className="ms-scroll" aria-hidden="true">Scroll to drive: the phone follows the story</p>
        </section>

        {CHAPTERS.map((c) => (
          <section key={c.id} className={`ms-ch ${active === c.id ? 'on' : ''}`} ref={(el) => { refs.current[c.id] = el; }} data-ch={c.id}>
            <p className="ms-kicker">{c.kicker}</p>
            <h2>{c.title}</h2>
            <p className="mg-lede">{c.body}</p>
            {c.try && <p className="ms-try"><b>Try it</b> {c.try}</p>}
          </section>
        ))}

        <section className={`ms-ch ms-iw ${active === 'iw' ? 'on' : ''}`} ref={(el) => { refs.current.iw = el; }} data-ch="iw">
          <p className="ms-kicker">07 · Intelligence</p>
          <h2>Ask Helix. It already knows.</h2>
          <p className="mg-lede">Helix is the intelligence inside Merge. Riders ask when to leave or what they&apos;ve saved; GCO staff ask where to recruit drivers and how the incentive budget is holding up. Every answer comes from the pilot&apos;s own data.</p>
          <div className="ms-iw-card">
            <div className="ms-iw-mark"><span>Intelliware by</span><Wordmark size={30} /></div>
            <ul>
              <li><b>Sees the whole pilot.</b> Matching, trips, payouts, support and MyGCO sync in one place.</li>
              <li><b>Drafts, people decide.</b> Helix writes the reply or the campaign; GCO staff approve it.</li>
              <li><b>Built to hand over.</b> ARC owns the data, the reports and the exports.</li>
            </ul>
          </div>
          <p className="ms-try"><b>Try it</b> Tap Ask Helix on the phone.</p>
        </section>

        <section className={`ms-ch ms-end ${active === 'end' ? 'on' : ''}`} ref={(el) => { refs.current.end = el; }} data-ch="end">
          <h2>Take it with you.</h2>
          <div className="ms-share">
            <img src="/pilot/merge/qr.svg" alt="QR code for genovus.io/pilot/merge" width={132} height={132} />
            <div>
              <p className="mg-lede">Scan to open Merge on your phone, or share the link with your team.</p>
              <div className="ms-ctas">
                <button className="ms-cta ms-cta-peach" onClick={share}>{copied ? 'Link copied' : 'Share this demo'}</button>
                <Link className="ms-cta" href="/pilot/merge/console">ARC pilot dashboard</Link>
              </div>
            </div>
          </div>
          <p className="mg-fine">Genesis Secure Solutions LLC · Fayetteville, Georgia · Veteran-owned. &quot;Merge&quot; is a working name.</p>
        </section>
      </div>

      <div className="ms-stage">
        <div className="mg-device">
          <span className="mg-key mg-key-action" aria-hidden="true" />
          <span className="mg-key mg-key-up" aria-hidden="true" />
          <span className="mg-key mg-key-down" aria-hidden="true" />
          <span className="mg-key mg-key-power" aria-hidden="true" />
          <div className="mg-phone">
            <span className="mg-island" aria-hidden="true" />
            <MergeApp />
            <span className="mg-glare" aria-hidden="true" />
          </div>
        </div>
      </div>
    </main>
  );
}
