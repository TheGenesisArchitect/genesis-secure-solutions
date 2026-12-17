'use client';
// ARC / Georgia Commute Options view of the Merge pilot: every RFP902 reporting metric by pilot area, CSV export,
// unmatched demand, MyGCO sync. Invented sample data, labeled as such on screen.
import { useState } from 'react';
import Link from 'next/link';

type Area = 'A' | 'B';
const ROWS: [string, number, number][] = [
  ['Registrations', 702, 582], ['Rides searched', 2810, 2330], ['Rides completed', 2240, 1666],
  ['Drivers registered', 288, 224], ['Riders registered', 414, 358], ['Unfilled or unmatched trips', 570, 664],
];
const AVG_MI = { A: 13.1, B: 11.4 };

export function MergeConsole() {
  const [area, setArea] = useState<'all' | Area>('all');
  const [note, setNote] = useState('');
  const v = (r: [string, number, number]) => (area === 'A' ? r[1] : area === 'B' ? r[2] : r[1] + r[2]);
  const get = (name: string) => v(ROWS.find((r) => r[0] === name)!);
  const searched = get('Rides searched'), done = get('Rides completed');
  const miles = area === 'A' ? AVG_MI.A : area === 'B' ? AVG_MI.B : (AVG_MI.A * 2240 + AVG_MI.B * 1666) / 3906;
  const fmt = (n: number) => n.toLocaleString('en-US');

  function exportCsv() {
    const rows = [['Merge pilot report (SAMPLE DATA)', `Area: ${area === 'all' ? 'both' : area}`], ['Metric', 'Area A', 'Area B', 'Total'],
      ...ROWS.map((r) => [r[0], r[1], r[2], r[1] + r[2]]), ['Average trip distance (mi)', AVG_MI.A, AVG_MI.B, miles.toFixed(1)]];
    const csv = rows.map((r) => r.map((x) => `"${String(x)}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'merge-pilot-report-sample.csv'; a.click();
  }

  return (
    <div className="mc">
      <aside className="mc-side">
        <div className="mg-brand"><svg width="28" height="28" viewBox="0 0 36 36" aria-hidden="true"><path d="M4 8 C14 8 16 18 18 18 M4 28 C14 28 16 18 18 18 L32 18" fill="none" stroke="#47C1C4" strokeWidth="4" strokeLinecap="round" /><circle cx="32" cy="18" r="3.5" fill="#FF9A5C" /></svg><span style={{ fontSize: 20 }}>Merge Console</span></div>
        <nav aria-label="Console">
          <span className="on">Pilot overview</span><span>Matching and demand</span><span>Drivers and safety</span><span>Payments and bonuses</span><span>Support inbox</span><span>MyGCO sync</span><span>Marketing kit</span>
          <Link href="/pilot/merge">Back to the app demo</Link>
        </nav>
        <p className="mg-fine" style={{ marginTop: 'auto' }}>GCO staff · role-based access · every export logged</p>
      </aside>
      <main className="mc-main">
        <div className="mc-bar">
          <div><div style={{ fontSize: 13, color: '#4E5666' }}>Sample pilot data · Month 4</div><h1>Pilot overview</h1></div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {(['all', 'A', 'B'] as const).map((a) => <button key={a} className="mc-btn" aria-pressed={area === a} onClick={() => setArea(a)}>{a === 'all' ? 'Both areas' : `Area ${a}`}</button>)}
            <button className="mc-btn mc-btn-dark" onClick={exportCsv}>Export CSV</button>
          </div>
        </div>
        <div className="mc-warn">Every figure here is invented sample data to show the layout. Real numbers appear once the pilot runs.</div>
        <div className="mc-kpis">
          <div className="mc-kpi"><small>Registrations</small><b>{fmt(get('Registrations'))}</b><span>{fmt(get('Drivers registered'))} drivers · {fmt(get('Riders registered'))} riders</span></div>
          <div className="mc-kpi"><small>Rides completed</small><b>{fmt(done)}</b><span>of {fmt(searched)} searched · {Math.round((done / searched) * 100)}% matched</span></div>
          <div className="mc-kpi"><small>Solo miles avoided</small><b>{fmt(Math.round(done * miles))}</b><span>VMT, verified trips only</span></div>
          <div className="mc-kpi"><small>Trips verified</small><b>97%</b><span>by phone co-location</span></div>
        </div>
        <div className="mc-split">
          <div className="mc-mapcard">
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>Trip origins and unmatched demand</b><span className="mg-fine">Sample · 30 days</span></div>
            <svg viewBox="0 0 560 300" style={{ width: '100%', height: 'auto' }} role="img" aria-label="Two pilot areas with clusters of trip origins and unmatched searches">
              <rect width="560" height="300" rx="12" fill="#152036" />
              <g stroke="#22304A" strokeWidth="6" fill="none"><path d="M0 90 L560 70" /><path d="M0 220 L560 240" /><path d="M160 0 L190 300" /><path d="M400 0 L380 300" /></g>
              <rect x="70" y="40" width="190" height="150" rx="16" fill="none" stroke="#47C1C4" strokeWidth="2" strokeDasharray="6 6" opacity={area === 'B' ? 0.3 : 1} />
              <rect x="320" y="120" width="190" height="150" rx="16" fill="none" stroke="#47C1C4" strokeWidth="2" strokeDasharray="6 6" opacity={area === 'A' ? 0.3 : 1} />
              <g fill="#47C1C4" opacity={area === 'B' ? 0.25 : 0.9}><circle cx="120" cy="90" r="14" /><circle cx="180" cy="130" r="10" /><circle cx="210" cy="80" r="7" /></g>
              <g fill="#47C1C4" opacity={area === 'A' ? 0.25 : 0.9}><circle cx="380" cy="170" r="16" /><circle cx="450" cy="210" r="9" /><circle cx="420" cy="150" r="6" /></g>
              <g fill="#FF9A5C"><circle cx="230" cy="160" r="8" opacity={area === 'B' ? 0.25 : 1} /><circle cx="480" cy="250" r="10" opacity={area === 'A' ? 0.25 : 1} /><circle cx="350" cy="240" r="6" opacity={area === 'A' ? 0.25 : 1} /></g>
              <text x="80" y="30" fontFamily="Inter, sans-serif" fontSize="13" fill="#C9D2E1">Pilot area A (chosen with ARC)</text>
              <text x="330" y="112" fontFamily="Inter, sans-serif" fontSize="13" fill="#C9D2E1">Pilot area B (chosen with ARC)</text>
            </svg>
            <div style={{ display: 'flex', gap: 16, fontSize: 12, color: '#C9D2E1', flexWrap: 'wrap' }}><span>● Trip origins (teal)</span><span style={{ color: '#FF9A5C' }}>● Unmatched searches: recruit drivers here</span></div>
          </div>
          <div className="mc-side-cards">
            <div className="mc-card"><b style={{ fontSize: 16 }}>Network health</b><p>Match rate is {Math.round((2240 / 2810) * 100)}% in area A and {Math.round((1666 / 2330) * 100)}% in area B. Area B has its unmatched morning searches near the south edge.</p>
              <button className="mg-btn mg-btn-peach" onClick={() => setNote('Sample: a $5 one-time bonus offer went to 38 drivers near area B\'s south edge for next week\'s 7-8 AM trips.')}>Offer a driver bonus in area B</button>
              {note && <p role="status" style={{ color: '#14181F' }}>{note}</p>}
            </div>
            <div className="mc-card"><b style={{ fontSize: 16 }}>MyGCO sync</b>
              <div className="mc-kv"><span>Trips sent today</span><span>142</span></div>
              <div className="mc-kv"><span>Members at the 8-day reward</span><span>318</span></div>
              <div className="mc-kv"><span>Last sync</span><span>6:00 AM · OK</span></div>
            </div>
          </div>
        </div>
        <h2 style={{ fontSize: 22, color: '#14181F' }}>ARC reporting set</h2>
        <div style={{ overflowX: 'auto' }}>
          <table className="mc-table">
            <thead><tr><th scope="col" style={{ width: '40%', textAlign: 'left' }}>Metric</th><th scope="col" className="n" style={{ width: '20%' }}>Area A</th><th scope="col" className="n" style={{ width: '20%' }}>Area B</th><th scope="col" className="n" style={{ width: '20%' }}>Total</th></tr></thead>
            <tbody>
              {ROWS.map((r) => <tr key={r[0]}><th scope="row">{r[0]}</th><td className="n">{fmt(r[1])}</td><td className="n">{fmt(r[2])}</td><td className="n"><b>{fmt(r[1] + r[2])}</b></td></tr>)}
              <tr><th scope="row">Average trip distance (mi)</th><td className="n">{AVG_MI.A}</td><td className="n">{AVG_MI.B}</td><td className="n"><b>{miles.toFixed(1)}</b></td></tr>
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
