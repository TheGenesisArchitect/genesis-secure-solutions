'use client';
// The Merge carpool demo for ARC RFP902: a rider's morning (match, pickup beacon, verified trip, fair split),
// the driver's tax ledger with receipt reading, and trust and safety. Sample data throughout; the map, the
// visitor's GPS dot and receipt reading are live.
import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { MATCHES, TRIP, PLACES, EXPRESS, PICKUP_INDEX, ROUTE, SAMPLE_LEDGER, SAMPLE_YEAR, IRS_RATE, RIDER, fairSplit, fractionAt, money, type LedgerEntry, type LngLat, type Category } from '@/lib/merge-demo';

import { Portrait, CarPhoto } from './Portrait';
import { Wordmark } from '@/components/Wordmark';
import { AskHelix, HelixMark } from './AskHelix';
import { Onboarding, ONBOARD_KEY } from './Onboarding';

const MergeMap = dynamic(() => import('./MergeMap').then((m) => m.MergeMap), { ssr: false, loading: () => <div className="mg-map mg-map-loading">Loading map</div> });

type Tab = 'today' | 'trip' | 'wallet' | 'ledger' | 'safety';
type Phase = 'idle' | 'pickup' | 'riding' | 'arrived';
type Draft = { merchant: string; date: string; total: string; gallons: string; category: Category; odometer: string; unsure: string[] };

const PICK = fractionAt(ROUTE, PICKUP_INDEX);
const EX_FROM = fractionAt(ROUTE, EXPRESS.from);
const EX_TO = fractionAt(ROUTE, EXPRESS.to);
const STORE = 'merge-demo-ledger-v1';
// The official State Road & Tollway Authority app. Merge never replaces it: it gets the driver ready and opens it.
const PPV_APP = 'https://apps.apple.com/us/app/peach-pass-verify/id1663976193';
const PP_CHECKS = [
  { id: 'account', label: 'Peach Pass Toll Personal account', note: 'Pay n Go and out-of-state passes (E-ZPass, SunPass) do not qualify.' },
  { id: 'balance', label: 'Balance of $5 or more', note: 'Sample balance: $23.40.' },
  { id: 'vehicle', label: 'This car is on the account', note: 'Gray Camry, plate on file.' },
  { id: 'app', label: 'Peach Pass Verify installed', note: 'The official app that confirms each 3-person trip.' },
] as const;
const CATS: Category[] = ['fuel', 'maintenance', 'tires', 'repair', 'parking', 'car wash', 'other'];

function Icon({ d, size = 22 }: { d: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}
const I = {
  home: 'M3 12l9-8 9 8M5 10v10h14V10',
  trip: 'M4 18c4 0 4-12 8-12s4 12 8 12M12 6h.01',
  wallet: 'M3 7h18v12H3zM16 13h2M3 7l3-3h12',
  ledger: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  gps: 'M12 2v3M12 19v3M2 12h3M19 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  check: 'M5 12l5 5 9-10',
  fuel: 'M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M14 9h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V8l-3-3',
};

/** Draw a sample gas receipt on a canvas and return it as a JPEG, so the reader can be tried without a real receipt. */
function sampleReceipt(): string {
  const c = document.createElement('canvas');
  c.width = 560; c.height = 820;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#1b1b1b'; g.textAlign = 'center';
  g.font = 'bold 30px monospace'; g.fillText('PEACH STATE FUEL #214', 280, 70);
  g.font = '20px monospace';
  ['3150 SATELLITE BLVD', 'DULUTH GA 30096', '', '02/18/2027   07:18 AM', 'PUMP 06   REGULAR UNLEADED'].forEach((l, i) => g.fillText(l, 280, 110 + i * 30));
  g.textAlign = 'left';
  const rows: [string, string][] = [['GALLONS', '12.384'], ['PRICE/GAL', '$3.159'], ['FUEL SALE', '$39.12'], ['TAX', 'INCL'], ['', ''], ['TOTAL', '$39.12'], ['VISA ****', 'APPROVED']];
  rows.forEach(([a, b], i) => { g.font = a === 'TOTAL' ? 'bold 26px monospace' : '22px monospace'; g.fillText(a, 60, 300 + i * 42); g.textAlign = 'right'; g.fillText(b, 500, 300 + i * 42); g.textAlign = 'left'; });
  g.textAlign = 'center'; g.font = '20px monospace'; g.fillText('THANK YOU - DRIVE SAFE', 280, 680);
  g.fillText('ODOMETER NOT RECORDED', 280, 715);
  return c.toDataURL('image/jpeg', 0.85);
}

async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

function download(name: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function MergeApp() {
  const [tab, setTab] = useState<Tab>('today');
  const [phase, setPhase] = useState<Phase>('idle');
  const [t, setT] = useState<number | null>(null);
  const [match, setMatch] = useState(MATCHES[0]);
  const [user, setUser] = useState<LngLat | null>(null);
  const [gpsNote, setGpsNote] = useState('');
  const [chat, setChat] = useState<string[]>([]);
  const [toast, setToast] = useState('');
  const [added, setAdded] = useState<LedgerEntry[]>([]);
  const [view, setView] = useState<'ledger' | 'year'>('ledger');
  const [geofence, setGeofence] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [readErr, setReadErr] = useState('');
  const [verify, setVerify] = useState<'none' | 'prompt' | 'started' | 'close' | 'closed'>('none');
  const [ppDone, setPpDone] = useState<string[]>(['account', 'balance', 'vehicle']);
  const [face, setFace] = useState<'ask' | 'ok' | 'off'>('ask');
  const [prefs, setPrefs] = useState({ coworkers: true, women: false });
  const [onboard, setOnboard] = useState(false);
  // The scroll story's Express stop shows a sample ride on the Trip screen without booking one; any tap on the tab bar or a real booking ends it.
  const [preview, setPreview] = useState(false);
  const [helix, setHelix] = useState(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  useEffect(() => { try { if (!localStorage.getItem(ONBOARD_KEY)) setOnboard(true); } catch {} }, []);
  // The page's scroll story asks the phone to show a screen; it never interrupts a trip in progress.
  useEffect(() => {
    const go = (e: Event) => {
      const want = (e as CustomEvent<{ tab?: Tab; signup?: boolean }>).detail ?? {};
      if (want.signup) { setOnboard(true); return; }
      // Before a ride is booked the story's Trip stop shows a sample ride (preview); during a real ride the story only follows to Trip.
      if (!want.tab) return;
      if (phaseRef.current === 'idle') { setPreview(want.tab === 'trip'); setTab(want.tab); }
      else if (want.tab === 'trip') setTab('trip');
    };
    window.addEventListener('merge:go', go);
    return () => window.removeEventListener('merge:go', go);
  }, []);
  async function invite() {
    const url = `${location.origin}/pilot/merge`;
    const text = 'I carpool with Merge: verified coworkers, fair cost sharing and the I-85 Express Lane free with three in the car.';
    if (navigator.share) { navigator.share({ title: 'Ride with me on Merge', text, url }).catch(() => {}); return; }
    try { await navigator.clipboard.writeText(`${text} ${url}`); setToast('Invite link copied.'); } catch { setToast('Invite ready to send.'); }
  }
  const file = useRef<HTMLInputElement>(null);
  const timer = useRef<number | null>(null);
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => { try { setAdded(JSON.parse(localStorage.getItem(STORE) || '[]')); } catch { /* fresh */ } }, []);
  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(added)); } catch { /* private mode */ } }, [added]);
  useEffect(() => { if (!toast) return; const id = window.setTimeout(() => setToast(''), 3200); return () => clearTimeout(id); }, [toast]);
  useEffect(() => () => { if (timer.current) cancelAnimationFrame(timer.current); }, []);

  const ledger = useMemo(() => [...added, ...SAMPLE_LEDGER].sort((a, b) => b.date.localeCompare(a.date)), [added]);
  const split = fairSplit(TRIP.miles, match.people, TRIP.parking, TRIP.subsidy);

  function run(from: number, to: number, ms: number, done: () => void) {
    if (timer.current) cancelAnimationFrame(timer.current);
    if (reduce) { setT(to); done(); return; }
    const start = performance.now();
    const step = (now: number) => {
      const f = Math.min((now - start) / ms, 1);
      setT(from + (to - from) * f);
      if (f < 1) timer.current = requestAnimationFrame(step); else done();
    };
    timer.current = requestAnimationFrame(step);
  }

  function book(m: typeof MATCHES[number]) {
    setPreview(false); setMatch(m); setPhase('pickup'); setTab('trip'); setChat([]); setVerify('none'); setFace('ask');
    run(0, PICK, 16000, () => setToast(`${m.name.split(' ')[0]} is here. Look for the ${m.car}.`));
  }
  function inCar() {
    setPhase('riding');
    setVerify(match.express ? 'prompt' : 'none');
    run(PICK, 1, 30000, () => { setPhase('arrived'); setToast('Arrived. Trip verified: both phones moved together.'); if (match.express) setVerify((v) => (v === 'closed' ? v : 'close')); });
  }
  function locate() {
    if (!navigator.geolocation) { setGpsNote('This browser does not share location.'); return; }
    setGpsNote('Finding you...');
    navigator.geolocation.getCurrentPosition(
      (p) => { setUser([p.coords.longitude, p.coords.latitude]); setGpsNote(`GPS live, within ${Math.round(p.coords.accuracy)} m. The commute shown is a sample route in metro Atlanta.`); },
      () => setGpsNote('Location not shared. The sample route still works.'),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }
  function late() {
    setChat((c) => [...c, 'You: Running 2 minutes late, sorry!', `${match.name.split(' ')[0]}: No problem, I'll wait at the pin.`]);
  }
  function handsFree() {
    const line = 'Message sent to Dana: two minutes out.';
    if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(line); u.rate = 1.05; window.speechSynthesis.speak(u); }
    setChat((c) => [...c, `${match.name.split(' ')[0]} (by voice): Two minutes out.`]);
    setToast('Driver spoke it; Merge sent it. Hands stay on the wheel.');
  }

  async function readImage(dataUrl: string) {
    setBusy(true); setReadErr(''); setDraft(null); setGeofence(false);
    try {
      const r = await fetch('/api/pilot/merge/receipt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image: dataUrl }) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; receipt?: { merchant: string | null; date: string | null; total: number | null; gallons: number | null; category: Category; odometer: number | null; unsure: string[] } };
      if (!j.ok || !j.receipt) { setReadErr(j.error || 'Could not read that one. Enter it by hand.'); setDraft({ merchant: '', date: '', total: '', gallons: '', category: 'fuel', odometer: '', unsure: [] }); return; }
      const x = j.receipt;
      const unsure = [...x.unsure, ...(['merchant', 'date', 'total'] as const).filter((k) => x[k] == null)];
      setDraft({ merchant: x.merchant ?? '', date: x.date ?? '', total: x.total?.toFixed(2) ?? '', gallons: x.gallons?.toString() ?? '', category: x.category, odometer: x.odometer?.toString() ?? '', unsure });
    } catch { setReadErr('No connection. Enter it by hand.'); }
    finally { setBusy(false); }
  }
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try { await readImage(await shrink(f)); } catch { setReadErr('That photo could not be opened.'); }
  }
  function confirm() {
    if (!draft) return;
    const total = Number(draft.total);
    if (!draft.merchant.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(draft.date) || !(total > 0)) { setReadErr('Store, date and total are needed.'); return; }
    setAdded((a) => [{ id: `r${Date.now()}`, date: draft.date, merchant: draft.merchant.trim(), category: draft.category, total, gallons: draft.gallons ? Number(draft.gallons) : null, odometer: draft.odometer ? Number(draft.odometer) : null, source: 'receipt' }, ...a]);
    setDraft(null); setReadErr(''); setToast('Logged. Your year-end summary is up to date.');
  }

  const costs = ledger.reduce((s, e) => s + e.total, 0);
  const mileCost = SAMPLE_YEAR.carpoolMiles * IRS_RATE;
  const underCost = SAMPLE_YEAR.costSharesReceived <= mileCost;
  const exportYear = () => download('merge-driver-2027-summary.csv', [
    ['Merge driver year-end summary (sample driver, sample data)'], [],
    ['Carpool commute miles driven with riders', SAMPLE_YEAR.carpoolMiles],
    ['Cost of those miles at the IRS standard rate', mileCost.toFixed(2)],
    ['Cost shares received from riders', SAMPLE_YEAR.costSharesReceived.toFixed(2)],
    ['Cost shares at or under cost', underCost ? 'Yes' : 'No'],
    ['Bonuses received (taxable)', SAMPLE_YEAR.bonuses.toFixed(2)],
    ['Tolls avoided', SAMPLE_YEAR.tollsAvoided.toFixed(2)], [],
    ['Date', 'Merchant', 'Category', 'Total', 'Gallons', 'Odometer', 'Source'],
    ...ledger.map((e) => [e.date, e.merchant, e.category, e.total.toFixed(2), e.gallons ?? '', e.odometer ?? '', e.source]),
  ]);

  const pv = preview && phase === 'idle';
  const ph: Phase = pv ? 'riding' : phase;
  const tt = pv ? (EX_FROM + EX_TO) / 2 : t;
  const vf = pv ? 'started' : verify;
  const rm = pv ? MATCHES[0] : match;
  const rf = rm.name.split(' ')[0];
  const onExpress = tt != null && ph === 'riding' && tt >= EX_FROM && tt <= EX_TO;
  const rideProgress = tt == null ? 0 : Math.max(0, Math.min(1, (tt - PICK) / (1 - PICK)));
  const etaMin = Math.max(0, Math.round(TRIP.minutes * (1 - rideProgress)));
  const tollSoFar = phase === 'arrived' ? TRIP.tollAvoided : t != null && t > EX_FROM ? TRIP.tollAvoided * Math.min(1, (t - EX_FROM) / (EX_TO - EX_FROM)) : 0;
  const first = match.name.split(' ')[0];

  return (
    <div className="mg-app" onPointerDown={(e) => { if ((e.target as HTMLElement).closest('button, a') && 'vibrate' in navigator) navigator.vibrate(8); }}>
      {onboard && <Onboarding onDone={() => { setOnboard(false); setTab('today'); }} />}
      <AskHelix mode="rider" open={helix} onClose={() => setHelix(false)} />
      {!onboard && !helix && <button className="hx-fab" onClick={() => setHelix(true)} aria-label="Ask Helix"><HelixMark size={22} /><span>Ask Helix</span></button>}
      {toast && <div className="mg-toast" role="status">{toast}</div>}
      {geofence && (
        <div className="mg-push" role="alert">
          <div className="mg-push-icon"><Icon d={I.fuel} size={18} /></div>
          <div style={{ flex: 1 }}><b>Merge</b><div>You stopped at Peach State Fuel. Log this receipt for your carpool ledger?</div></div>
          <div className="mg-push-actions">
            <button className="mg-btn mg-btn-sm mg-btn-peach" onClick={() => { setGeofence(false); setTab('ledger'); setView('ledger'); file.current?.click(); }}>Log it</button>
            <button className="mg-btn mg-btn-sm mg-btn-ghost" onClick={() => setGeofence(false)}>Not now</button>
          </div>
        </div>
      )}
      {(verify === 'prompt' || verify === 'close') && (
        <div className="mg-push" role="alert">
          <div className="mg-push-icon"><Icon d={I.check} size={18} /></div>
          <div style={{ flex: 1 }}><b>Merge · on {first}&apos;s phone</b><div>{verify === 'prompt' ? `${match.people} in the car. Start your trip in Peach Pass Verify before the I-85 Express entry and the lane is toll-free.` : 'You\'re here. End the trip in Peach Pass Verify so the free toll counts.'}</div></div>
          <div className="mg-push-actions">
            <a className="mg-btn mg-btn-sm mg-btn-peach" href={PPV_APP} target="_blank" rel="noopener noreferrer" onClick={() => setVerify(verify === 'prompt' ? 'started' : 'closed')}>Open Verify</a>
            <button className="mg-btn mg-btn-sm mg-btn-ghost" onClick={() => { setVerify(verify === 'prompt' ? 'started' : 'closed'); setToast(verify === 'prompt' ? 'Marked started in Peach Pass Verify.' : 'Trip closed in Peach Pass Verify. Toll savings logged.'); }}>Done</button>
          </div>
        </div>
      )}
      <input ref={file} type="file" accept="image/*" capture="environment" hidden onChange={pick} />

      <div className="mg-screen">
        {tab === 'today' && (
          <>
            <header className="mg-head">
              <div><div className="mg-kicker">Thursday morning</div><h1>Good morning, Dana</h1></div>
              <button className="mg-round" aria-label="Show my location" onClick={locate}><Icon d={I.gps} size={20} /></button>
            </header>
            <MergeMap mode="overview" driverT={null} user={user} height={230} />
            {gpsNote && <p className="mg-note">{gpsNote}</p>}
            <div className="mg-label">Best matches · {PLACES.pickup} to {PLACES.work}</div>
            {MATCHES.map((m, i) => {
              const s = fairSplit(TRIP.miles, m.people, TRIP.parking, TRIP.subsidy);
              return (
                <div key={m.id} className={`mg-card ${i === 0 ? 'mg-card-hot' : ''}`}>
                  <div className="mg-row">
                    <Portrait look={m.look} photo={m.photo} size={56} label={`${m.name}, sample driver`} />
                    <div style={{ flex: 1 }}><div className="mg-strong">{m.name} · {m.rating.toFixed(1)}</div><div className="mg-sub">{m.tag} · {m.rides} shared rides</div><div className="mg-verified"><Icon d={I.check} size={12} /> ID and photo verified</div></div>
                    <div className="mg-price"><div>{money(s.pay)}</div><span>your share</span></div>
                  </div>
                  <div className="mg-carline"><div className="mg-carthumb"><CarPhoto src={m.carPhoto} alt={`${m.color} ${m.year} ${m.make} ${m.model}`} height={52} /></div><div><div className="mg-strong mg-small">{m.year} {m.make} {m.model}</div><div className="mg-sub">{m.color} · plate shown once you book</div></div></div>
                  <div className="mg-chips">
                    <span>Pickup {m.pickup} · {m.detour}</span>
                    {m.express ? <span className="mg-chip-peach">I-85 Express · toll-free with {m.people}</span> : <span>{m.people} in car · no Express Lane</span>}
                    <span className="mg-chip-teal">Ride home locked 5:30</span>
                  </div>
                  <button className={`mg-btn ${i === 0 ? 'mg-btn-peach' : 'mg-btn-ghost'}`} onClick={() => book(m)}>Ride with {m.name.split(' ')[0]}</button>
                </div>
              );
            })}
            <div className="mg-label">Driving? Express Lane, toll-free</div>
            <div className="mg-card">
              <p className="mg-sub">With 3 or more in the car, the I-85 and I-85 Extension Express Lanes are free. Merge gets your Peach Pass ready and finds your third seat; the official Peach Pass Verify app confirms each trip.</p>
              {PP_CHECKS.map((c) => {
                const ok = ppDone.includes(c.id);
                return (
                  <div key={c.id} className="mg-row mg-pp">
                    <span className={ok ? 'mg-check' : 'mg-check mg-check-off'}><Icon d={I.check} size={14} /></span>
                    <div style={{ flex: 1 }}><div className="mg-strong mg-small">{c.label}</div><div className="mg-sub">{c.note}</div></div>
                    {!ok && <a className="mg-btn mg-btn-sm mg-btn-peach" href={PPV_APP} target="_blank" rel="noopener noreferrer" onClick={() => setPpDone((d) => [...d, c.id])}>Get it</a>}
                  </div>
                );
              })}
              <div className="mg-sub">{ppDone.length === PP_CHECKS.length ? 'Ready: your next 3-person trip on I-85 Express is toll-free.' : `${ppDone.length} of ${PP_CHECKS.length} ready.`} Carpools still pay on I-75 and I-575.</div>
            </div>
            <button className="mg-invite" onClick={invite}>
              <span className="mg-invite-faces"><img src="/pilot/merge/marcus.webp" alt="" /><img src="/pilot/merge/jade.webp" alt="" /><i>+</i></span>
              <span style={{ flex: 1, textAlign: 'left' }}><b>Invite a coworker</b><small>Fill your third seat and the Express Lane is free.</small></span>
              <span aria-hidden="true">↗</span>
            </button>
          </>
        )}

        {tab === 'trip' && (
          <>
            {phase === 'idle' && !pv && (
              <div className="mg-empty"><h1>No ride booked yet</h1><p>Pick a match on Today and the trip runs here, live.</p><button className="mg-btn mg-btn-peach" onClick={() => setTab('today')}>See matches</button></div>
            )}
            {phase === 'pickup' && (
              <>
                <header><div className="mg-kicker mg-teal">Pickup Beacon on</div><h1>{t != null && t >= PICK ? `${first} is here` : `${first} is ${Math.max(1, Math.round(8 * (1 - (t ?? 0) / PICK)))} min away`}</h1></header>
                <MergeMap mode="pickup" driverT={t} user={user} height={240} />
                <div className={`mg-card ${t != null && t >= PICK ? 'mg-card-hot' : ''}`}>
                  <div className="mg-sub">Look for</div>
                  <div className="mg-row">
                    <Portrait look={match.look} photo={match.photo} size={72} label={`${match.name}, your driver`} />
                    <div style={{ flex: 1 }}><div className="mg-strong">{match.name}</div><div className="mg-sub">{match.year} {match.make} {match.model} · {match.color}</div><div className="mg-verified"><Icon d={I.check} size={12} /> Photo matches the license on file</div></div>
                  </div>
                  <CarPhoto src={match.carPhoto} alt={`${match.color} ${match.year} ${match.make} ${match.model}, plate ${match.plate}`} height={150} plate={match.plate} />
                  <div className="mg-row mg-seen"><Portrait look={RIDER.look} photo={RIDER.photo} size={40} label="Your photo, as the driver sees it" /><span className="mg-sub">Now that you&apos;re booked, {first} sees your photo too: you&apos;ll be at the bus bay in the blue jacket. Drivers never see a rider&apos;s face before the ride is booked.</span></div>
                  {t != null && t >= PICK && (face === 'ask' ? (
                    <>
                      <div className="mg-strong">Is this {first}, in the {match.color.toLowerCase()} {match.model}, plate {match.plate}?</div>
                      <div className="mg-grid2">
                        <button className="mg-btn mg-btn-teal" onClick={() => { setFace('ok'); setToast(`Pickup confirmed: face, car and plate match. ${first} confirmed you too.`); }}>Yes, that&apos;s {first}</button>
                        <button className="mg-btn mg-btn-ghost" onClick={() => { setFace('off'); setToast('Don\'t get in. Merge cancels this ride, alerts support and finds you a backup.'); }}>Something&apos;s off</button>
                      </div>
                    </>
                  ) : face === 'ok' ? <div className="mg-verified"><Icon d={I.check} size={12} /> Both of you confirmed the match</div> : <div className="mg-sub mg-peach">Ride cancelled for your safety. Support has been alerted and a backup match is on the way (sample).</div>)}
                </div>
                <div className="mg-card">
                  <p className="mg-body">{first} will stop at the <b>{PLACES.pickup}</b> bus bay you pinned. Live location is shared only for the last half mile and stops once you are in the car.</p>
                  {chat.length > 0 && <div className="mg-chat">{chat.map((c, i) => <div key={i}>{c}</div>)}</div>}
                  <div className="mg-grid2">
                    <button className="mg-btn mg-btn-ghost" onClick={late}>Running 2 min late</button>
                    <button className="mg-btn mg-btn-ghost" onClick={() => setChat((c) => [...c, 'You: I\'m by the shelter, blue jacket.'])}>Message</button>
                  </div>
                  <button className="mg-btn mg-btn-teal" disabled={face === 'off'} onClick={inCar}>I&apos;m in the car</button>
                </div>
              </>
            )}
            {(ph === 'riding' || ph === 'arrived') && (
              <>
                <header><div className="mg-kicker mg-peach">{ph === 'arrived' ? 'Arrived · trip verified' : pv ? 'Preview · a sample ride on I-85 Express' : 'On the way · verifying together'}</div><h1>{ph === 'arrived' ? PLACES.work : `${etaMin} min to ${PLACES.work}`}</h1></header>
                <MergeMap mode="trip" driverT={tt} user={null} height={220} />
                <div className={`mg-card ${onExpress ? 'mg-card-hot' : ''}`}>
                  <div className="mg-row mg-between"><span className="mg-sub">Express Lane Autopilot</span><span className="mg-teal mg-small">{rm.express ? `${rm.people} riders · HOV3` : `${rm.people} in car`}</span></div>
                  <div className="mg-big mg-peach">{rm.express ? (vf === 'prompt' ? 'Start Verify for the free toll' : onExpress ? 'On I-85 Express · $0.00 toll' : `${money(tollSoFar)} toll avoided`) : 'No Express Lane on this match'}</div>
                  <p className="mg-sub">{rm.express ? (vf === 'prompt' ? `Waiting for ${rf} to start Peach Pass Verify.` : `${rf} started ${rm.people} riders in Peach Pass Verify${vf === 'closed' ? ' and closed the trip' : ''}. Sample toll figure.`) : 'Add a third rider and this trip qualifies for the I-85 Express Lanes toll-free.'}</p>
                  {rm.express && ph === 'arrived' && <button className="mg-btn mg-btn-ghost" onClick={() => download('merge-toll-record-sample.csv', [['Merge verified trip record (SAMPLE)'], ['Trip', 'MRG-20270218-0001'], ['Date', '2027-02-18'], ['Entered I-85 Express', '7:51 AM'], ['Exited', '8:03 AM'], ['People in car (phones together)', rm.people], ['Peach Pass Verify trip', vf === 'closed' ? 'Started and closed' : 'Started'], ['Toll avoided', TRIP.tollAvoided.toFixed(2)]])}>Charged a toll anyway? Save the trip record</button>}
                </div>
                <div className="mg-card">
                  <div className="mg-sub">Zero-tap trip proof</div>
                  <div className="mg-row"><span className="mg-pulse" /><span>Your phone and {rf}&apos;s are moving together</span></div>
                  <div className="mg-bar"><div style={{ width: `${Math.round(rideProgress * 100)}%` }} /></div>
                  <div className="mg-sub">Counts toward your Georgia Commute Options carpool reward: 6 of 8 days this month.</div>
                </div>
                {chat.length > 0 && <div className="mg-card mg-chat">{chat.map((c, i) => <div key={i}>{c}</div>)}</div>}
                <button className="mg-btn mg-btn-ghost mg-left" onClick={handsFree}><Icon d={I.mic} size={18} /> Hands-free: hear the driver&apos;s voice message</button>
                {ph === 'arrived' && <button className="mg-btn mg-btn-peach" onClick={() => setTab('wallet')}>See the fair split</button>}
              </>
            )}
          </>
        )}

        {tab === 'wallet' && (
          <>
            <header><div className="mg-kicker">Fair-split wallet</div><h1>This trip: {money(split.pay)}</h1></header>
            <div className="mg-card mg-lines">
              <div><span>{TRIP.miles} mi at the IRS rate, split {match.people} ways</span><span>{money(split.mileage)}</span></div>
              <div><span>Carpool parking, prorated</span><span>{money(split.park)}</span></div>
              <div className="mg-teal"><span>Employer carpool subsidy</span><span>−{money(split.subsidy)}</span></div>
              <hr />
              <div className="mg-strong"><span>You pay {first}</span><span>{money(split.pay)}</span></div>
              <p className="mg-sub">Drivers recover cost, never profit. That keeps every ride a not-for-hire rideshare, and keeps what drivers receive tax-free. Sample figures.</p>
            </div>
            <div className="mg-grid2">
              <div className="mg-tile"><b>212 mi</b><span>solo miles avoided this month</span></div>
              <div className="mg-tile"><b>6 / 8</b><span>days to the GCO carpool reward</span></div>
            </div>
          </>
        )}

        {tab === 'ledger' && (
          <>
            <header className="mg-head">
              <div><div className="mg-kicker">Driver tools · sample driver {MATCHES[0].name}</div><h1>{view === 'ledger' ? 'Car ledger' : 'Year-end summary'}</h1></div>
            </header>
            <div className="mg-seg" role="tablist">
              <button role="tab" aria-selected={view === 'ledger'} onClick={() => setView('ledger')}>Ledger</button>
              <button role="tab" aria-selected={view === 'year'} onClick={() => setView('year')}>Tax time</button>
            </div>
            {view === 'ledger' && (
              <>
                <div className="mg-grid2">
                  <button className="mg-btn mg-btn-peach mg-left" onClick={() => file.current?.click()} disabled={busy}><Icon d={I.camera} size={18} /> Snap a receipt</button>
                  <button className="mg-btn mg-btn-ghost" onClick={() => readImage(sampleReceipt())} disabled={busy}>Try a sample receipt</button>
                </div>
                <button className="mg-btn mg-btn-ghost mg-left" onClick={() => setGeofence(true)}><Icon d={I.fuel} size={18} /> Simulate pulling into a gas station</button>
                {busy && <div className="mg-card mg-reading"><span className="mg-pulse" /> Reading the receipt...</div>}
                {readErr && <p className="mg-note mg-peach">{readErr}</p>}
                {draft && (
                  <div className="mg-card mg-form">
                    <div className="mg-strong">Check and confirm</div>
                    {draft.unsure.length > 0 && <p className="mg-sub">Highlighted fields were hard to read. Please check them.</p>}
                    {([['merchant', 'Store'], ['date', 'Date (YYYY-MM-DD)'], ['total', 'Total ($)'], ['gallons', 'Gallons'], ['odometer', 'Odometer']] as const).map(([k, label]) => (
                      <label key={k} className={draft.unsure.includes(k) ? 'mg-unsure' : ''}>{label}<input value={draft[k]} inputMode={k === 'merchant' || k === 'date' ? 'text' : 'decimal'} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></label>
                    ))}
                    <label>Category<select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as Category })}>{CATS.map((c) => <option key={c}>{c}</option>)}</select></label>
                    <div className="mg-grid2"><button className="mg-btn mg-btn-teal" onClick={confirm}>Confirm</button><button className="mg-btn mg-btn-ghost" onClick={() => { setDraft(null); setReadErr(''); }}>Discard</button></div>
                  </div>
                )}
                <div className="mg-card mg-list">
                  {ledger.map((e) => (
                    <div key={e.id} className="mg-row mg-between">
                      <div><div className="mg-strong">{e.merchant}</div><div className="mg-sub">{e.date} · {e.category}{e.gallons ? ` · ${e.gallons} gal` : ''}{e.source === 'receipt' ? ' · read from receipt' : ''}</div></div>
                      <div className="mg-strong">{money(e.total)}</div>
                    </div>
                  ))}
                </div>
              </>
            )}
            {view === 'year' && (
              <>
                <div className={`mg-card ${underCost ? '' : 'mg-card-hot'}`}>
                  <div className="mg-row"><span className="mg-check"><Icon d={I.check} size={16} /></span><span className="mg-strong">{underCost ? 'Cost shares stayed under cost' : 'Cost shares passed cost'}</span></div>
                  <p className="mg-sub">IRS Publication 525: what carpool riders pay a driver for the commute is not income when it only covers the driver&apos;s costs.</p>
                </div>
                <div className="mg-card mg-lines">
                  <div><span>Commute miles with riders</span><span>{SAMPLE_YEAR.carpoolMiles.toLocaleString()}</span></div>
                  <div><span>Cost of those miles (IRS rate)</span><span>{money(mileCost)}</span></div>
                  <div><span>Cost shares from riders</span><span>{money(SAMPLE_YEAR.costSharesReceived)}</span></div>
                  <div><span>Receipts logged ({ledger.length}, part of total cost)</span><span>{money(costs)}</span></div>
                  <div><span>Tolls avoided (I-85 Express, 3+ verified)</span><span>{money(SAMPLE_YEAR.tollsAvoided)}</span></div>
                  <hr />
                  <div className="mg-peach"><span>Bonuses (taxable income)</span><span>{money(SAMPLE_YEAR.bonuses)}</span></div>
                  <p className="mg-sub">Bonuses are income. A 1099 may come from a payer who sends $600 or more in a year. Tolls avoided are savings, not income. Commuting itself is not deductible. General information, not tax advice.</p>
                </div>
                <button className="mg-btn mg-btn-peach" onClick={exportYear}>Download for my tax preparer (CSV)</button>
              </>
            )}
          </>
        )}

        {tab === 'safety' && (
          <>
            <header><div className="mg-kicker">Trust and safety</div><h1>{first} is verified</h1></header>
            <div className="mg-card mg-lines">
              <div><span>Driving record check</span><span className="mg-teal">Clear · Jan 2027</span></div>
              <div><span>Insurance, checked live</span><span className="mg-teal">Active</span></div>
              <div><span>Work email</span><span className="mg-teal">Verified</span></div>
              <div><span>Rating</span><span>{match.rating.toFixed(1)} · {match.rides} rides</span></div>
            </div>
            <div className="mg-card mg-lines">
              <label className="mg-toggle"><span>Match me with coworkers only</span><input type="checkbox" checked={prefs.coworkers} onChange={(e) => setPrefs({ ...prefs, coworkers: e.target.checked })} /></label>
              <label className="mg-toggle"><span>Women-only rides</span><input type="checkbox" checked={prefs.women} onChange={(e) => setPrefs({ ...prefs, women: e.target.checked })} /></label>
            </div>
            <button className="mg-btn mg-btn-ghost mg-left" onClick={() => { const text = `I'm riding with ${match.name} (${match.car}) from ${PLACES.pickup} to ${PLACES.work}. Sample trip link.`; if (navigator.share) navigator.share({ title: 'My Merge trip', text }).catch(() => {}); else setToast('Trip shared with your contact.'); }}>Share my trip with someone</button>
            <button className="mg-btn mg-btn-ghost mg-left" onClick={() => setToast('Report sent. Our team answers the same day.')}>Report a problem</button>
            <button className="mg-btn mg-btn-peach mg-left" onClick={() => setToast('Opening Guaranteed Ride Home: up to 4 rides a year through Georgia Commute Options.')}>Stranded? Get my Guaranteed Ride Home</button>
            <button className="mg-btn mg-btn-ghost mg-left" onClick={() => setOnboard(true)}>Replay sign-up</button>
            <p className="mg-sig">Intelliware by <Wordmark size={13} flat /></p>
          </>
        )}
      </div>

      <nav className="mg-tabs" aria-label="App sections">
        {([['today', 'Today', I.home], ['trip', 'Trip', I.trip], ['wallet', 'Wallet', I.wallet], ['ledger', 'Ledger', I.ledger], ['safety', 'Safety', I.shield]] as const).map(([k, label, d]) => (
          <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => { setPreview(false); setTab(k); }}><Icon d={d} />{label}</button>
        ))}
      </nav>
    </div>
  );
}
