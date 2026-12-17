import { MergeApp } from '@/components/merge/MergeApp';
import Link from 'next/link';

const STEPS = [
  ['Tap the location button', 'Your real GPS position appears on the live map. The commute is a sample route, Duluth to Midtown on I-85.'],
  ['Ride with Marcus', 'Watch the Pickup Beacon bring him to your pin. Try "Running 2 min late".'],
  ['I\'m in the car', 'The trip runs live: I-85 Express toll-free with 3 (Merge prompts the driver to start and end Peach Pass Verify), zero-tap trip proof, a hands-free voice message.'],
  ['Wallet', 'The fair split at the IRS mileage rate. Drivers recover cost, never profit.'],
  ['Ledger', 'Simulate pulling into a gas station, then snap a receipt or try the sample. Claude reads it into the ledger.'],
  ['Tax time', 'The driver\'s year-end summary, ready to download for a tax preparer.'],
];

export default function MergeDemoPage() {
  return (
    <main className="mg-stage">
      <section className="mg-guide" aria-label="About this demo">
        <div className="mg-brand"><svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true"><path d="M4 8 C14 8 16 18 18 18 M4 28 C14 28 16 18 18 18 L32 18" fill="none" stroke="#47C1C4" strokeWidth="4" strokeLinecap="round" /><circle cx="32" cy="18" r="3.5" fill="#FF9A5C" /></svg><span>Merge</span></div>
        <p className="mg-eyebrow">Peer-to-peer carpool pilot · Georgia Commute Options</p>
        <h1>Two commutes in. One car out.</h1>
        <p className="mg-lede">A working demo for the Atlanta Regional Commission&apos;s carpool technology pilot. The map, your GPS position and receipt reading are live; people, trips and money are sample data. Faces and cars are AI-generated: no real person is pictured.</p>
        <ol className="mg-steps">{STEPS.map(([h, b]) => <li key={h}><b>{h}</b><span>{b}</span></li>)}</ol>
        <div className="mg-guide-links"><Link href="/pilot/merge/console">Open the ARC pilot dashboard</Link></div>
        <p className="mg-fine">Genesis Secure Solutions LLC · Fayetteville, Georgia · Veteran-owned. &quot;Merge&quot; is a working name.</p>
      </section>
      <div className="mg-phone"><MergeApp /></div>
    </main>
  );
}
