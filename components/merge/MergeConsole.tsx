'use client';
// The Merge Console: how Georgia Commute Options and ARC staff run the carpool pilot from day one. Nine working
// areas (overview, matching, drivers and safety, payments and bonuses, support, MyGCO sync, marketing kit,
// training, reports and invoices) with one shared activity log. Invented sample data, labeled on screen.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Wordmark } from '@/components/Wordmark';
import { AskHelix, HelixMark } from './AskHelix';
import {
  DEMAND, HOURS, HOTSPOTS, RULES, DRIVERS, INCIDENTS, WEEKS, BONUSES, INCENTIVE_BUDGET, NEAR_1099, TICKETS, SYNCS, MAPPING,
  ASSETS, TRAINING, MONTHS, START_ACTIVITY, type Area, type Activity, type Driver, type Bonus, type Ticket, type Asset,
} from '@/lib/merge-console';

const SECTIONS = [
  ['overview', 'Pilot overview'], ['matching', 'Matching and demand'], ['drivers', 'Drivers and safety'], ['payments', 'Payments and bonuses'],
  ['support', 'Support inbox'], ['mygco', 'MyGCO sync'], ['marketing', 'Marketing kit'], ['training', 'Training and partners'], ['reports', 'Reports and invoices'],
] as const;
type Section = (typeof SECTIONS)[number][0];

const ROWS: [string, number, number][] = [
  ['Registrations', 702, 582], ['Rides searched', 2810, 2330], ['Rides completed', 2240, 1666],
  ['Drivers registered', 288, 224], ['Riders registered', 414, 358], ['Unfilled or unmatched trips', 570, 664],
];
const AVG_MI = { A: 13.1, B: 11.4 };
const fmt = (n: number) => n.toLocaleString('en-US');
const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const now = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function csv(name: string, rows: (string | number)[][]) {
  const body = rows.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv' })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function textFile(name: string, body: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/plain' })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function Pill({ tone, children }: { tone: 'good' | 'warn' | 'bad' | 'info' | 'mute'; children: React.ReactNode }) {
  return <span className={`mc-pill mc-${tone}`}>{children}</span>;
}

export function MergeConsole() {
  const [sec, setSec] = useState<Section>('overview');
  const [area, setArea] = useState<'all' | Area>('all');
  const [log, setLog] = useState<Activity[]>(START_ACTIVITY);
  const [toast, setToast] = useState('');
  const [helix, setHelix] = useState(false);
  const act = (text: string, who = 'You (GCO staff)') => { setLog((l) => [{ at: now(), who, text }, ...l].slice(0, 40)); setToast(text); };

  useEffect(() => {
    const read = () => { const h = window.location.hash.slice(1) as Section; if (SECTIONS.some(([k]) => k === h)) setSec(h); };
    read(); window.addEventListener('hashchange', read); return () => window.removeEventListener('hashchange', read);
  }, []);
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(''), 3500); return () => clearTimeout(id); }, [toast]);
  const go = (k: Section) => { setSec(k); history.replaceState(null, '', `#${k}`); document.querySelector('.mc-main')?.scrollTo?.(0, 0); window.scrollTo(0, 0); };

  const title = SECTIONS.find(([k]) => k === sec)![1];
  return (
    <div className="mc">
      <aside className="mc-side">
        <div className="mg-brand"><svg width="28" height="28" viewBox="0 0 36 36" aria-hidden="true"><path d="M4 8 C14 8 16 18 18 18 M4 28 C14 28 16 18 18 18 L32 18" fill="none" stroke="#47C1C4" strokeWidth="4" strokeLinecap="round" /><circle cx="32" cy="18" r="3.5" fill="#FF9A5C" /></svg><span style={{ fontSize: 20 }}>Merge Console</span></div>
        <nav aria-label="Console">
          {SECTIONS.map(([k, label]) => <a key={k} href={`#${k}`} className={sec === k ? 'on' : ''} aria-current={sec === k ? 'page' : undefined} onClick={(e) => { e.preventDefault(); go(k); }}>{label}</a>)}
          <Link href="/pilot/merge" className="mc-back">Back to the app demo</Link>
        </nav>
        <button className="mc-helix" onClick={() => setHelix(true)}><HelixMark size={20} /><span><b>Ask Helix</b><small>Answers from the pilot&apos;s data</small></span></button>
        <p className="mg-fine" style={{ marginTop: 'auto' }}>GCO staff · role-based access · every action logged</p>
        <p className="mc-sig">Intelliware by <Wordmark size={15} flat /></p>
      </aside>
      <main className="mc-main">
        <div className="mc-bar">
          <div><div style={{ fontSize: 13, color: '#4E5666' }}>Sample pilot data · Month 4</div><h1>{title}</h1></div>
          <div className="mc-actions">
            {(['all', 'A', 'B'] as const).map((a) => <button key={a} className="mc-btn" aria-pressed={area === a} onClick={() => setArea(a)}>{a === 'all' ? 'Both areas' : `Area ${a}`}</button>)}
          </div>
        </div>
        <div className="mc-warn">Every figure, person and message here is invented sample data. The workflows are real: this is how GCO runs the pilot from the day of award.</div>
        {toast && <div className="mc-toast" role="status">{toast}</div>}
        {sec === 'overview' && <Overview area={area} log={log} go={go} />}
        {sec === 'matching' && <Matching area={area} act={act} />}
        {sec === 'drivers' && <Drivers area={area} act={act} />}
        {sec === 'payments' && <Payments act={act} />}
        {sec === 'support' && <Support act={act} />}
        {sec === 'mygco' && <MyGco act={act} />}
        {sec === 'marketing' && <Marketing act={act} />}
        {sec === 'training' && <Training act={act} />}
        {sec === 'reports' && <Reports area={area} act={act} log={log} />}
      </main>
      <div className={`mc-hx ${helix ? 'on' : ''}`}><AskHelix mode="console" open={helix} onClose={() => setHelix(false)} /></div>
    </div>
  );
}

function pickArea(area: 'all' | Area, r: [string, number, number]) { return area === 'A' ? r[1] : area === 'B' ? r[2] : r[1] + r[2]; }

function Overview({ area, log, go }: { area: 'all' | Area; log: Activity[]; go: (k: Section) => void }) {
  const get = (name: string) => pickArea(area, ROWS.find((r) => r[0] === name)!);
  const searched = get('Rides searched'), done = get('Rides completed');
  const miles = area === 'A' ? AVG_MI.A : area === 'B' ? AVG_MI.B : (AVG_MI.A * 2240 + AVG_MI.B * 1666) / 3906;
  return (
    <>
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
          <div style={{ display: 'flex', gap: 16, fontSize: 12, color: '#C9D2E1', flexWrap: 'wrap' }}><span>Teal: trip origins</span><span style={{ color: '#FF9A5C' }}>Peach: unmatched searches, recruit drivers here</span></div>
        </div>
        <div className="mc-side-cards">
          <div className="mc-card"><b className="mc-h">Needs attention</b>
            <button className="mc-link" onClick={() => go('drivers')}>2 drivers waiting on approval</button>
            <button className="mc-link" onClick={() => go('support')}>2 new support tickets</button>
            <button className="mc-link" onClick={() => go('matching')}>41 unmatched morning searches in area B</button>
            <button className="mc-link" onClick={() => go('marketing')}>2 marketing pieces waiting for GCO review</button>
          </div>
          <div className="mc-card"><b className="mc-h">Activity log</b>
            <ul className="mc-log">{log.slice(0, 6).map((a, i) => <li key={i}><span>{a.at} · {a.who}</span>{a.text}</li>)}</ul>
          </div>
        </div>
      </div>
      <h2 className="mc-h2">ARC reporting set</h2>
      <div style={{ overflowX: 'auto' }}>
        <table className="mc-table">
          <thead><tr><th scope="col" style={{ width: '40%', textAlign: 'left' }}>Metric</th><th scope="col" className="n" style={{ width: '20%' }}>Area A</th><th scope="col" className="n" style={{ width: '20%' }}>Area B</th><th scope="col" className="n" style={{ width: '20%' }}>Total</th></tr></thead>
          <tbody>
            {ROWS.map((r) => <tr key={r[0]}><th scope="row">{r[0]}</th><td className="n">{fmt(r[1])}</td><td className="n">{fmt(r[2])}</td><td className="n"><b>{fmt(r[1] + r[2])}</b></td></tr>)}
            <tr><th scope="row">Average trip distance (mi)</th><td className="n">{AVG_MI.A}</td><td className="n">{AVG_MI.B}</td><td className="n"><b>{miles.toFixed(1)}</b></td></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

function Matching({ area, act }: { area: 'all' | Area; act: (t: string) => void }) {
  const [rules, setRules] = useState(RULES);
  const [saved, setSaved] = useState(RULES);
  const [recruited, setRecruited] = useState<string[]>([]);
  const series = useMemo(() => {
    const pick = (k: 'searched' | 'matched') => HOURS.map((_, i) => (area === 'B' ? 0 : DEMAND.A[k][i]) + (area === 'A' ? 0 : DEMAND.B[k][i]));
    return { s: pick('searched'), m: pick('matched') };
  }, [area]);
  const max = Math.max(...series.s);
  const dirty = JSON.stringify(rules) !== JSON.stringify(saved);
  return (
    <>
      <div className="mc-card">
        <b className="mc-h">Searched vs matched, by hour (30 days)</b>
        <div className="mc-chart" role="img" aria-label="Bar chart of searched and matched rides by hour">
          {HOURS.map((h, i) => (
            <div key={h} className="mc-col">
              <div className="mc-bars"><div className="mc-b1" style={{ height: `${(series.s[i] / max) * 100}%` }} title={`${series.s[i]} searched`} /><div className="mc-b2" style={{ height: `${(series.m[i] / max) * 100}%` }} title={`${series.m[i]} matched`} /></div>
              <span>{h}</span><small>{Math.round((series.m[i] / series.s[i]) * 100)}%</small>
            </div>
          ))}
        </div>
        <div className="mc-legend"><span><i className="mc-b1" />Searched</span><span><i className="mc-b2" />Matched</span><span>Percent = match rate</span></div>
      </div>
      <div className="mc-split">
        <div className="mc-card" style={{ flex: '1 1 380px' }}>
          <b className="mc-h">Unmatched hotspots</b>
          {HOTSPOTS.filter((h) => area === 'all' || h.area === area).map((h) => (
            <div key={h.place} className="mc-item">
              <div><b>{h.place}</b><p>Area {h.area} · {h.unmatched} unmatched · {h.window}</p></div>
              {recruited.includes(h.place) ? <Pill tone="good">Drive running</Pill> : <button className="mc-btn" onClick={() => { setRecruited((r) => [...r, h.place]); act(`Driver recruiting push started: ${h.place} (${h.window}), in-app offer to nearby registered drivers.`); }}>Recruit drivers</button>}
            </div>
          ))}
        </div>
        <div className="mc-card" style={{ flex: '1 1 380px' }}>
          <b className="mc-h">Matching rules</b>
          <label className="mc-field">Match window (hours before the trip)<input type="number" min={1} max={24} value={rules.windowHours} onChange={(e) => setRules({ ...rules, windowHours: Math.min(24, Math.max(1, Number(e.target.value))) })} /></label>
          <label className="mc-field">Longest driver detour (minutes)<input type="number" min={0} max={30} value={rules.maxDetourMin} onChange={(e) => setRules({ ...rules, maxDetourMin: Number(e.target.value) })} /></label>
          <label className="mc-field">Longest rider walk to pickup (minutes)<input type="number" min={0} max={15} value={rules.maxWalkMin} onChange={(e) => setRules({ ...rules, maxWalkMin: Number(e.target.value) })} /></label>
          {([['sameEmployerFirst', 'Prefer riders from the same employer'], ['expressFirst', 'Prefer third-seat matches on I-85 Express'], ['returnTripLock', 'Lock the ride home when the morning is booked']] as const).map(([k, l]) => (
            <label key={k} className="mc-check"><input type="checkbox" checked={rules[k]} onChange={(e) => setRules({ ...rules, [k]: e.target.checked })} />{l}</label>
          ))}
          <button className="mc-btn mc-btn-dark" disabled={!dirty} onClick={() => { setSaved(rules); act(`Matching rules updated: window ${rules.windowHours} h, detour ${rules.maxDetourMin} min, walk ${rules.maxWalkMin} min. Takes effect at the next matching run.`); }}>{dirty ? 'Save rules' : 'Rules saved'}</button>
        </div>
      </div>
    </>
  );
}

function Drivers({ area, act }: { area: 'all' | Area; act: (t: string) => void }) {
  const [list, setList] = useState<Driver[]>(DRIVERS);
  const [filter, setFilter] = useState<'all' | Driver['status']>('all');
  const [inc, setInc] = useState(INCIDENTS);
  const set = (id: string, status: Driver['status'], text: string) => { setList((l) => l.map((d) => (d.id === id ? { ...d, status } : d))); act(text); };
  const shown = list.filter((d) => (area === 'all' || d.area === area) && (filter === 'all' || d.status === filter));
  const count = (s: Driver['status']) => list.filter((d) => d.status === s).length;
  const tone = { approved: 'good', pending: 'info', expiring: 'warn', suspended: 'bad' } as const;
  return (
    <>
      <div className="mc-chips">
        {(['all', 'pending', 'expiring', 'approved', 'suspended'] as const).map((s) => <button key={s} className="mc-btn" aria-pressed={filter === s} onClick={() => setFilter(s)}>{s === 'all' ? `All (${list.length})` : `${s[0].toUpperCase()}${s.slice(1)} (${count(s)})`}</button>)}
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="mc-table">
          <thead><tr><th scope="col" style={{ width: '22%', textAlign: 'left' }}>Driver</th><th scope="col" style={{ width: '12%', textAlign: 'left' }}>Status</th><th scope="col" style={{ width: '14%', textAlign: 'left' }}>Record check</th><th scope="col" style={{ width: '18%', textAlign: 'left' }}>Insurance</th><th scope="col" className="n" style={{ width: '10%' }}>Rides</th><th scope="col" style={{ width: '24%', textAlign: 'left' }}>Action</th></tr></thead>
          <tbody>
            {shown.map((d) => (
              <tr key={d.id}>
                <th scope="row">{d.name}<div className="mc-sub">{d.id} · Area {d.area}{d.rating ? ` · ${d.rating.toFixed(1)}` : ''}</div></th>
                <td><Pill tone={tone[d.status]}>{d.status}</Pill></td>
                <td>{d.mvr}</td><td>{d.insurance}</td><td className="n">{d.rides}</td>
                <td><div className="mc-row-actions">
                  {d.status === 'pending' && d.mvr === 'Clear' && <button className="mc-btn" onClick={() => set(d.id, 'approved', `Approved driver ${d.id}.`)}>Approve</button>}
                  {d.status === 'pending' && d.mvr !== 'Clear' && <button className="mc-btn" onClick={() => act(`Asked ${d.id} to finish the record check and connect insurance.`)}>Request documents</button>}
                  {d.status === 'expiring' && <button className="mc-btn" onClick={() => act(`Reminder sent to ${d.id}: reconnect insurance before it expires.`)}>Send reminder</button>}
                  {d.status === 'approved' && <button className="mc-btn" onClick={() => set(d.id, 'suspended', `Suspended driver ${d.id} pending review.`)}>Suspend</button>}
                  {d.status === 'suspended' && <button className="mc-btn" onClick={() => set(d.id, 'approved', `Reinstated driver ${d.id}.`)}>Reinstate</button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mc-split">
        <div className="mc-card" style={{ flex: '2 1 420px' }}>
          <b className="mc-h">Incident reports</b>
          {inc.filter((i) => area === 'all' || i.area === area).map((i) => (
            <div key={i.id} className="mc-item">
              <div><b>{i.id} · {i.kind} · Area {i.area}</b><p>{i.text}</p></div>
              {i.open ? <button className="mc-btn" onClick={() => { setInc((l) => l.map((x) => (x.id === i.id ? { ...x, open: false } : x))); act(`Incident ${i.id} resolved and both parties notified.`); }}>Resolve</button> : <Pill tone="mute">Resolved</Pill>}
            </div>
          ))}
        </div>
        <div className="mc-card" style={{ flex: '1 1 260px' }}>
          <b className="mc-h">Screening services</b>
          <div className="mc-kv"><span>Driving records (Checkr)</span><Pill tone="info">Ready at award</Pill></div>
          <div className="mc-kv"><span>Live insurance (Axle)</span><Pill tone="info">Ready at award</Pill></div>
          <div className="mc-kv"><span>Work email check</span><Pill tone="good">Built in</Pill></div>
          <p>Record checks run automatically when a driver signs up. ARC can price them per check or in batches (Task 3).</p>
        </div>
      </div>
    </>
  );
}

function Payments({ act }: { act: (t: string) => void }) {
  const [bonuses, setBonuses] = useState<Bonus[]>(BONUSES);
  const [form, setForm] = useState({ name: 'Area B south-edge mornings', area: 'B' as Area | 'Both', amount: 5, budget: 1200, window: 'Weekdays, 7-8 AM' });
  const committed = bonuses.reduce((s, b) => s + b.budget, 0);
  const spent = bonuses.reduce((s, b) => s + b.spent, 0);
  return (
    <>
      <div className="mc-kpis">
        <div className="mc-kpi"><small>Paid to drivers (4 weeks)</small><b>{usd(WEEKS.reduce((s, w) => s + w.payouts, 0))}</b><span>rider shares plus subsidies</span></div>
        <div className="mc-kpi"><small>Incentive budget used</small><b>{Math.round((spent / INCENTIVE_BUDGET) * 100)}%</b><span>{usd(spent)} of {usd(INCENTIVE_BUDGET)}</span></div>
        <div className="mc-kpi"><small>Payouts held at cost</small><b>{WEEKS.reduce((s, w) => s + w.capped, 0)}</b><span>cost cap kept drivers not-for-hire</span></div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="mc-table">
          <thead><tr><th scope="col" style={{ width: '20%', textAlign: 'left' }}>Week of</th><th scope="col" className="n" style={{ width: '14%' }}>Rides</th><th scope="col" className="n" style={{ width: '18%' }}>Riders paid</th><th scope="col" className="n" style={{ width: '16%' }}>Subsidies</th><th scope="col" className="n" style={{ width: '18%' }}>Driver payouts</th><th scope="col" className="n" style={{ width: '14%' }}>Held at cost</th></tr></thead>
          <tbody>{WEEKS.map((w) => <tr key={w.week}><th scope="row">{w.week}</th><td className="n">{fmt(w.rides)}</td><td className="n">{usd(w.riderPaid)}</td><td className="n">{usd(w.subsidies)}</td><td className="n">{usd(w.payouts)}</td><td className="n">{w.capped}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="mc-split">
        <div className="mc-card" style={{ flex: '2 1 420px' }}>
          <b className="mc-h">Bonus campaigns</b>
          {bonuses.map((b) => (
            <div key={b.id} className="mc-item">
              <div style={{ flex: 1 }}><b>{b.name}</b><p>{b.area === 'Both' ? 'Both areas' : `Area ${b.area}`} · {b.window} · ${b.amount} per ride · {b.drivers} drivers</p>
                <div className="mc-meter"><div style={{ width: `${Math.min(100, (b.spent / b.budget) * 100)}%` }} /></div><p>{usd(b.spent)} of {usd(b.budget)}</p></div>
              <Pill tone={b.status === 'Running' ? 'good' : b.status === 'Scheduled' ? 'info' : 'mute'}>{b.status}</Pill>
            </div>
          ))}
        </div>
        <div className="mc-card" style={{ flex: '1 1 300px' }}>
          <b className="mc-h">New one-time bonus</b>
          <label className="mc-field">Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="mc-field">Area<select value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value as Area | 'Both' })}><option value="A">Area A</option><option value="B">Area B</option><option value="Both">Both areas</option></select></label>
          <label className="mc-field">When<input value={form.window} onChange={(e) => setForm({ ...form, window: e.target.value })} /></label>
          <label className="mc-field">Per ride ($)<input type="number" min={1} max={20} value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} /></label>
          <label className="mc-field">Budget cap ($)<input type="number" min={100} step={100} value={form.budget} onChange={(e) => setForm({ ...form, budget: Number(e.target.value) })} /></label>
          <p>{committed + form.budget > INCENTIVE_BUDGET ? `Over the incentive budget by ${usd(committed + form.budget - INCENTIVE_BUDGET)}.` : `Leaves ${usd(INCENTIVE_BUDGET - committed - form.budget)} uncommitted.`}</p>
          <button className="mc-btn mc-btn-dark" disabled={!form.name.trim() || committed + form.budget > INCENTIVE_BUDGET} onClick={() => { setBonuses((l) => [...l, { id: `B-${20 + l.length}`, name: form.name.trim(), area: form.area, window: form.window, amount: form.amount, drivers: 0, budget: form.budget, spent: 0, status: 'Scheduled' }]); act(`Bonus scheduled: ${form.name.trim()}, $${form.amount} per ride, cap ${usd(form.budget)}. Drivers are notified in the app.`); }}>Schedule bonus</button>
        </div>
      </div>
      <div className="mc-card">
        <b className="mc-h">Tax forms watch</b>
        <p>Bonuses are taxable. A driver who gets $600 or more in a year from one payer may need a 1099; Stripe issues them. Drivers nearing that line:</p>
        {NEAR_1099.map((d) => <div key={d.id} className="mc-kv"><span>{d.name} ({d.id})</span><span>{usd(d.bonuses)} of $600</span></div>)}
        <button className="mc-btn" onClick={() => csv('merge-payouts-sample.csv', [['Week of', 'Rides', 'Riders paid', 'Subsidies', 'Driver payouts', 'Held at cost'], ...WEEKS.map((w) => [w.week, w.rides, w.riderPaid, w.subsidies, w.payouts, w.capped])])}>Download payouts (CSV)</button>
      </div>
    </>
  );
}

function Support({ act }: { act: (t: string) => void }) {
  const [tickets, setTickets] = useState<Ticket[]>(TICKETS);
  const [open, setOpen] = useState(TICKETS[0].id);
  const [filter, setFilter] = useState<'Open' | 'Solved'>('Open');
  const t = tickets.find((x) => x.id === open);
  const [reply, setReply] = useState(TICKETS[0].draft);
  const list = tickets.filter((x) => (filter === 'Open' ? x.status !== 'Solved' : x.status === 'Solved'));
  return (
    <div className="mc-split">
      <div className="mc-card" style={{ flex: '1 1 300px' }}>
        <div className="mc-chips">{(['Open', 'Solved'] as const).map((f) => <button key={f} className="mc-btn" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}</div>
        {list.map((x) => (
          <button key={x.id} className={`mc-ticket ${open === x.id ? 'on' : ''}`} onClick={() => { setOpen(x.id); setReply(x.draft); }}>
            <span><b>{x.subject}</b><small>{x.from} · {x.role} · {x.age}</small></span><Pill tone={x.status === 'New' ? 'warn' : x.status === 'Waiting' ? 'info' : 'mute'}>{x.status}</Pill>
          </button>
        ))}
        <p>Promise: a person answers the same business day. Helix drafts each reply; staff approve it.</p>
      </div>
      {t && (
        <div className="mc-card" style={{ flex: '2 1 440px' }}>
          <b className="mc-h">{t.subject}</b>
          <p><b>{t.from}</b> ({t.role}) · {t.id}</p>
          <div className="mc-quote">{t.body}</div>
          {t.status !== 'Solved' ? (
            <>
              <label className="mc-field">Reply (drafted by Helix; edit before sending)<textarea rows={5} value={reply} onChange={(e) => setReply(e.target.value)} /></label>
              <div className="mc-row-actions">
                <button className="mc-btn mc-btn-dark" disabled={!reply.trim()} onClick={() => { setTickets((l) => l.map((x) => (x.id === t.id ? { ...x, status: 'Solved' } : x))); act(`Replied to ${t.id} (${t.from}) and marked it solved.`); }}>Send and solve</button>
                <button className="mc-btn" onClick={() => { setTickets((l) => l.map((x) => (x.id === t.id ? { ...x, status: 'Waiting' } : x))); act(`${t.id} assigned to the Area TMA contact.`); }}>Assign to TMA</button>
              </div>
            </>
          ) : <Pill tone="mute">Solved</Pill>}
        </div>
      )}
    </div>
  );
}

function MyGco({ act }: { act: (t: string) => void }) {
  const [syncs, setSyncs] = useState(SYNCS);
  return (
    <>
      <div className="mc-split">
        <div className="mc-card" style={{ flex: '1 1 300px' }}>
          <b className="mc-h">Connection</b>
          <div className="mc-kv"><span>MyGCO (CommuteHub by RideAmigos)</span><Pill tone="info">Sample</Pill></div>
          <div className="mc-kv"><span>Method</span><span>Partner trip-log API</span></div>
          <div className="mc-kv"><span>Schedule</span><span>Daily, 6:00 AM</span></div>
          <div className="mc-kv"><span>Fallback</span><span>Secure file drop (CSV)</span></div>
          <p>Goes live when ARC and RideAmigos issue partner credentials, planned for the first week after award. Riders link their MyGCO account once; verified carpool trips then count toward GCO points and the 8-day monthly carpool reward on their own.</p>
          <div className="mc-row-actions">
            <button className="mc-btn mc-btn-dark" onClick={() => { setSyncs((l) => [{ at: `Today ${now()}`, sent: 37, accepted: 37, rejected: 0, note: 'Manual sync, all accepted' }, ...l]); act('Manual MyGCO sync: 37 verified trips sent, all accepted.'); }}>Sync now</button>
            <button className="mc-btn" onClick={() => csv('mygco-fallback-sample.csv', [['external_trip_id', 'member_id', 'trip_start', 'trip_end', 'mode', 'distance_miles', 'occupants'], ['MRG-20270427-0001', 'GCO-000000', '2027-04-27T07:42', '2027-04-27T08:16', 'carpool (passenger)', '19.6', '3']])}>Download fallback file</button>
          </div>
        </div>
        <div className="mc-card" style={{ flex: '1 1 300px' }}>
          <b className="mc-h">What each trip sends</b>
          {MAPPING.map(([a, b]) => <div key={a} className="mc-kv"><span>{a}</span><code>{b}</code></div>)}
          <p>Field names are placeholders until RideAmigos confirms its partner format.</p>
        </div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="mc-table">
          <thead><tr><th scope="col" style={{ width: '22%', textAlign: 'left' }}>Run</th><th scope="col" className="n" style={{ width: '12%' }}>Sent</th><th scope="col" className="n" style={{ width: '12%' }}>Accepted</th><th scope="col" className="n" style={{ width: '12%' }}>Rejected</th><th scope="col" style={{ width: '42%', textAlign: 'left' }}>Note</th></tr></thead>
          <tbody>{syncs.map((s) => <tr key={s.at}><th scope="row">{s.at}</th><td className="n">{s.sent}</td><td className="n">{s.accepted}</td><td className="n">{s.rejected}</td><td>{s.note}</td></tr>)}</tbody>
        </table>
      </div>
    </>
  );
}

function Marketing({ act }: { act: (t: string) => void }) {
  const [assets, setAssets] = useState<Asset[]>(ASSETS);
  const next = { Draft: 'In GCO review', 'In GCO review': 'Approved', Approved: 'Approved' } as const;
  return (
    <>
      <p className="mc-intro">Task 2 kit, written to GCO&apos;s voice with light, swappable branding. Every piece moves Draft, then GCO review, then Approved, and downloads ready to use.</p>
      <div className="mc-assets">
        {assets.map((a) => (
          <div key={a.id} className="mc-card">
            <div className="mc-kv"><small className="mc-kind">{a.kind}</small><Pill tone={a.status === 'Approved' ? 'good' : a.status === 'Draft' ? 'mute' : 'info'}>{a.status}</Pill></div>
            {a.kind === 'Poster' ? (
              <div className="mc-poster"><b>Two commutes in.<br />One car out.</b><span>Share the ride to work. Ride home guaranteed.</span><i>Georgia Commute Options · carpool pilot</i></div>
            ) : <b className="mc-h">{a.title}</b>}
            <div className="mc-copy">{a.body}</div>
            <div className="mc-row-actions">
              {a.status !== 'Approved' && <button className="mc-btn mc-btn-dark" onClick={() => { setAssets((l) => l.map((x) => (x.id === a.id ? { ...x, status: next[x.status] } : x))); act(`${a.kind} "${a.title}" ${a.status === 'Draft' ? 'sent to GCO for review' : 'approved by GCO'}.`); }}>{a.status === 'Draft' ? 'Send to GCO review' : 'Approve'}</button>}
              <button className="mc-btn" onClick={() => textFile(`merge-${a.kind.toLowerCase().replace(/\s+/g, '-')}.txt`, `${a.kind}: ${a.title}\n\n${a.body}\n`)}>Download</button>
              <button className="mc-btn" onClick={() => { navigator.clipboard?.writeText(a.body); act(`Copied the ${a.kind.toLowerCase()} text.`); }}>Copy text</button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function Training({ act }: { act: (t: string) => void }) {
  const [rows, setRows] = useState(TRAINING);
  const [who, setWho] = useState('');
  return (
    <div className="mc-split">
      <div style={{ flex: '2 1 460px', minWidth: 0, overflowX: 'auto' }}>
        <table className="mc-table">
          <thead><tr><th scope="col" style={{ width: '14%', textAlign: 'left' }}>Date</th><th scope="col" style={{ width: '28%', textAlign: 'left' }}>Who</th><th scope="col" style={{ width: '40%', textAlign: 'left' }}>Topic</th><th scope="col" style={{ width: '18%', textAlign: 'left' }}>Status</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}><th scope="row">{r.date}</th><td>{r.who}</td><td>{r.topic}</td><td><Pill tone={r.status === 'Scheduled' ? 'good' : r.status === 'Done' ? 'mute' : 'info'}>{r.status}</Pill></td></tr>)}</tbody>
        </table>
      </div>
      <div className="mc-side-cards">
        <div className="mc-card"><b className="mc-h">Book a session</b>
          <label className="mc-field">Partner or team<input value={who} placeholder="For example, a TMA or an employer's HR team" onChange={(e) => setWho(e.target.value)} /></label>
          <button className="mc-btn mc-btn-dark" disabled={!who.trim()} onClick={() => { setRows((l) => [...l, { date: 'To schedule', who: who.trim(), topic: 'Platform tour and outreach playbook (45 min, virtual)', status: 'Planned' }]); act(`Training requested for ${who.trim()}.`); setWho(''); }}>Request training</button>
        </div>
        <div className="mc-card"><b className="mc-h">Monthly ARC meeting</b>
          <div className="mc-kv"><span>Next</span><span>First Tuesday, 10:00 AM</span></div>
          <div className="mc-kv"><span>Agenda</span><span>Dashboard, issues, next month</span></div>
          <p>Partners who appear here: GCO commute consultants, the two pilot-area TMAs and employer HR contacts.</p>
        </div>
      </div>
    </div>
  );
}

function Reports({ area, act, log }: { area: 'all' | Area; act: (t: string) => void; log: Activity[] }) {
  const [months, setMonths] = useState(MONTHS);
  const exportReport = () => csv(`merge-arc-report-${area === 'all' ? 'both' : area}-sample.csv`, [
    ['Merge monthly report for ARC (SAMPLE DATA)', `Area: ${area === 'all' ? 'both' : area}`], ['Metric', 'Area A', 'Area B', 'Total'],
    ...ROWS.map((r) => [r[0], r[1], r[2], r[1] + r[2]]), ['Average trip distance (mi)', AVG_MI.A, AVG_MI.B, ((AVG_MI.A * 2240 + AVG_MI.B * 1666) / 3906).toFixed(1)],
    [], ['Activity log'], ...log.map((a) => [a.at, a.who, a.text]),
  ]);
  return (
    <>
      <div className="mc-split">
        <div className="mc-card" style={{ flex: '1 1 320px' }}>
          <b className="mc-h">This month&apos;s report</b>
          <p>Every RFP902 metric by area, the activity log, incidents and the incentive spend, ready for the monthly meeting.</p>
          <button className="mc-btn mc-btn-dark" onClick={exportReport}>Download report (CSV)</button>
        </div>
        <div className="mc-card" style={{ flex: '1 1 320px' }}>
          <b className="mc-h">Records</b>
          <p>CMAQ rules: every record kept for seven years. Trips, payouts, checks and this log are stored and exportable on request.</p>
        </div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="mc-table">
          <thead><tr><th scope="col" style={{ width: '30%', textAlign: 'left' }}>Month</th><th scope="col" style={{ width: '30%', textAlign: 'left' }}>Report</th><th scope="col" style={{ width: '20%', textAlign: 'left' }}>Invoice</th><th scope="col" style={{ width: '20%', textAlign: 'left' }}>Action</th></tr></thead>
          <tbody>{months.map((m) => (
            <tr key={m.month}><th scope="row">{m.month}</th><td>{m.report}</td><td>{m.invoice}</td>
              <td>{m.report === 'Ready to send' ? <button className="mc-btn" onClick={() => { setMonths((l) => l.map((x) => (x.month === m.month ? { ...x, report: `Sent ${now()}`, invoice: 'Submitted' } : x))); act(`${m.month} report and invoice submitted to ARC.`); }}>Submit to ARC</button> : <Pill tone="mute">Done</Pill>}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
