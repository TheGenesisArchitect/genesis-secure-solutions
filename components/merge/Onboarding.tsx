'use client';
// Merge sign-up, demo edition: splash, work email, ID and selfie check, role, and (for drivers) car and Express Lane
// readiness. Nothing typed is stored or sent; the only thing kept is a "done" flag in this browser.
import { useEffect, useState } from 'react';
import { RIDER } from '@/lib/merge-demo';

type Step = 'splash' | 'welcome' | 'email' | 'code' | 'scan' | 'commute' | 'role' | 'car' | 'done';
const MODES = ['Drive alone', 'Carpool or vanpool', 'Transit', 'Work from home', 'Other'] as const;
export const ONBOARD_KEY = 'merge-onboarded-v1';

function Logo({ size = 64 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden="true">
      <path d="M4 8 C14 8 16 18 18 18 M4 28 C14 28 16 18 18 18 L32 18" fill="none" stroke="#47C1C4" strokeWidth="4" strokeLinecap="round" />
      <circle cx="32" cy="18" r="3.5" fill="#FF9A5C" />
    </svg>
  );
}

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<Step>('splash');
  const [email, setEmail] = useState('dana.k@example-employer.com');
  const [code, setCode] = useState('');
  const [scan, setScan] = useState(0);
  const [role, setRole] = useState<'rider' | 'driver' | 'both'>('both');
  const [mode, setMode] = useState<string>('Drive alone');
  const [days, setDays] = useState(5);
  const [zip, setZip] = useState('30096');
  const [leaving, setLeaving] = useState(false);

  useEffect(() => { if (step !== 'splash') return; const t = setTimeout(() => setStep('welcome'), 1900); return () => clearTimeout(t); }, [step]);
  useEffect(() => {
    if (step !== 'scan' || scan >= 3) return;
    const t = setTimeout(() => setScan((s) => s + 1), scan === 0 ? 900 : 1100);
    return () => clearTimeout(t);
  }, [step, scan]);
  useEffect(() => {
    if (step !== 'code' || code) return;
    const t = setTimeout(() => setCode('482 913'), 1400); // the sample code "arrives" and fills itself, like a one-time code on a real phone
    return () => clearTimeout(t);
  }, [step, code]);

  function finish() {
    try { localStorage.setItem(ONBOARD_KEY, '1'); } catch {}
    setLeaving(true);
    setTimeout(onDone, 420);
  }
  const go = (s: Step) => setStep(s);
  const progress = ['welcome', 'email', 'code', 'scan', 'commute', 'role', 'car', 'done'].indexOf(step);

  return (
    <div className={`ob ${leaving ? 'ob-out' : ''}`} role="dialog" aria-modal="true" aria-label="Sign up for Merge">
      {step === 'splash' ? (
        <div className="ob-splash">
          <div className="ob-logo"><Logo size={84} /></div>
          <div className="ob-word">Merge</div>
          <div className="ob-sig">Intelliware by Genovus</div>
        </div>
      ) : (
        <div className="ob-flow" key={step}>
          <div className="ob-progress" aria-hidden="true"><i style={{ width: `${Math.max(8, (progress / 7) * 100)}%` }} /></div>

          {step === 'welcome' && (<>
            <div className="ob-hero"><Logo size={56} /></div>
            <h1>Two commutes in.<br />One car out.</h1>
            <p className="ob-p">Share the ride with people from your work and your route. Pay your fair share of the real cost, never a markup, and ride the I-85 Express Lane free with three in the car.</p>
            <div className="ob-points">
              <div><b>Verified people</b><span>Work email, ID and a live selfie</span></div>
              <div><b>Your car, your rules</b><span>Coworkers only, women only, quiet ride</span></div>
              <div><b>Backed by Georgia Commute Options</b><span>Guaranteed Ride Home if plans change</span></div>
            </div>
            <button className="ob-btn" onClick={() => go('email')}>Get started</button>
            <button className="ob-link" onClick={finish}>Skip the tour and open the app</button>
          </>)}

          {step === 'email' && (<>
            <h1>Your work email</h1>
            <p className="ob-p">This is how Merge finds coworkers and the employer perks you already have. Use the sample below.</p>
            <label className="ob-field"><span>Work email</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
            </label>
            <p className="ob-fine">Demo only: nothing you type here is saved or sent.</p>
            <button className="ob-btn" disabled={!/.+@.+\..+/.test(email)} onClick={() => { setCode(''); go('code'); }}>Send my code</button>
          </>)}

          {step === 'code' && (<>
            <h1>Check your inbox</h1>
            <p className="ob-p">We sent a 6-digit code to <b>{email}</b>.</p>
            <div className={`ob-code ${code ? 'ob-code-in' : ''}`} aria-live="polite">{(code || '      ').split('').map((c, i) => <span key={i}>{c.trim()}</span>)}</div>
            <p className="ob-fine">{code ? 'Sample code filled in for you.' : 'Waiting for the sample code…'}</p>
            <button className="ob-btn" disabled={!code} onClick={() => { setScan(0); go('scan'); }}>Verify</button>
          </>)}

          {step === 'scan' && (<>
            <h1>Prove it&apos;s you</h1>
            <p className="ob-p">A quick live selfie, matched to your driver&apos;s license. Your face is shown to a driver only after you book.</p>
            <div className="ob-scan">
              <div className={`ob-scan-face ${scan >= 2 ? 'ok' : ''}`}>
                <img src={RIDER.photo} alt="Sample rider selfie (AI-generated)" />
                {scan < 2 && <i className="ob-sweep" />}
              </div>
              <div className={`ob-scan-id ${scan >= 1 ? 'on' : ''}`}>
                <div className="ob-id-top">GEORGIA · SAMPLE</div>
                <div className="ob-id-row"><img src={RIDER.photo} alt="" /><div><i /><i /><i /></div></div>
              </div>
            </div>
            <ul className="ob-checks">
              <li className={scan >= 1 ? 'ok' : ''}>License read</li>
              <li className={scan >= 2 ? 'ok' : ''}>Live selfie matches</li>
              <li className={scan >= 3 ? 'ok' : ''}>Identity verified</li>
            </ul>
            <p className="ob-fine">Demo: the camera stays off. The face shown is AI-generated.</p>
            <button className="ob-btn" disabled={scan < 3} onClick={() => go('commute')}>Continue</button>
          </>)}

          {step === 'commute' && (<>
            <h1>How do you get to work today?</h1>
            <p className="ob-p">Three quick questions, so Georgia Commute Options can measure what changes once you start sharing rides.</p>
            <div className="ob-chips" role="radiogroup" aria-label="Usual commute">
              {MODES.map((m) => <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{m}</button>)}
            </div>
            <div className="ob-field"><span>Days a week you commute</span>
              <div className="ob-days">{[1, 2, 3, 4, 5].map((d) => <button key={d} aria-pressed={days === d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>{d}</button>)}</div>
            </div>
            <label className="ob-field"><span>Home ZIP code</span>
              <input inputMode="numeric" maxLength={5} value={zip} onChange={(e) => setZip(e.target.value.replace(/\D/g, ''))} autoComplete="off" />
            </label>
            <p className="ob-fine">Your answers become the pilot&apos;s before-and-after baseline. Demo only: nothing is saved.</p>
            <button className="ob-btn" disabled={zip.length !== 5} onClick={() => go('role')}>Continue</button>
          </>)}

          {step === 'role' && (<>
            <h1>How will you merge?</h1>
            <div className="ob-roles">
              {([['rider', 'Ride', 'Join a car going your way.'], ['driver', 'Drive', 'Share your seats and recover your costs.'], ['both', 'Both', 'Ride some days, drive others.']] as const).map(([k, t, d]) => (
                <button key={k} className={`ob-role ${role === k ? 'on' : ''}`} aria-pressed={role === k} onClick={() => setRole(k)}><b>{t}</b><span>{d}</span></button>
              ))}
            </div>
            <button className="ob-btn" onClick={() => go(role === 'rider' ? 'done' : 'car')}>Continue</button>
          </>)}

          {step === 'car' && (<>
            <h1>Your car</h1>
            <p className="ob-p">Riders see your car before they book and your plate after, so pickup is never a guess.</p>
            <div className="ob-car">
              <img src="/pilot/merge/camry.webp" alt="Sample car: gray Toyota Camry (AI-generated)" />
              <div className="ob-car-meta"><b>2021 Toyota Camry · Gray</b><span className="mg-plate"><small>GEORGIA</small><b>MRG 1042</b></span></div>
            </div>
            <div className="ob-ins"><span className="ob-ins-ok">✓</span><div><b>Proof of insurance verified</b><span>Card uploaded · policy active through Aug 2027 · driving record check clear</span></div></div>
            <div className="ob-pp">
              <b>Express Lane ready</b>
              <span>Peach Pass Toll Personal account · $5+ balance · this car on the account · Peach Pass Verify app</span>
            </div>
            <button className="ob-btn" onClick={() => go('done')}>Looks right</button>
          </>)}

          {step === 'done' && (<>
            <div className="ob-done-ring"><svg width="54" height="54" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
            <h1>You&apos;re verified</h1>
            <p className="ob-p">Welcome to Merge, Dana. Three coworkers on your route leave within 20 minutes of you tomorrow.</p>
            <button className="ob-btn" onClick={finish}>See my matches</button>
          </>)}
        </div>
      )}
    </div>
  );
}
