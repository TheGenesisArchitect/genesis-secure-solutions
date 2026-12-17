'use client';
// "The Commute": a road runs down the left of the scroll story and a car holds mid-screen while the page moves
// under it. Each chapter is a stop on the road; the Express chapter takes the car into the HOV 3+ lane under a
// toll gantry, and the two lanes merge into one at the end, the Merge mark drawn by the road. Decorative only
// (aria-hidden); shown on wide screens, still under reduced motion.
import { useEffect, useRef, useState } from 'react';

const L = 41, R = 103, C = 72; // right lane, express (left) lane, merged lane centres
const MERGE_H = 300;
const RIDERS: Record<string, number> = { hero: 1, match: 1, pickup: 2 };
type Box = { top: number; h: number };
type Layout = Record<string, Box>;

const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

function Sign({ num, label, peach, top = '40%' }: { num: string; label: string; peach?: boolean; top?: string }) {
  return (
    <div className={`mr-sign ${peach ? 'peach' : ''}`} style={{ top }}>
      <div className="mr-plate"><b>{num}</b><span>{label}</span></div><i />
    </div>
  );
}
const Diamond = ({ top }: { top: string }) => (
  <svg className="mr-diamond" style={{ top }} viewBox="0 0 26 44"><path d="M13 2 L24 22 L13 42 L2 22 Z" /></svg>
);

function Stop({ id, box }: { id: string; box: Box }) {
  const style = { top: box.top, height: box.h };
  if (id === 'match') return (
    <div className="mr-stop" style={style}>
      <Sign num="01" label="Match" />
    </div>
  );
  if (id === 'pickup') return (
    <div className="mr-stop" style={style}>
      <svg className="mr-pin" viewBox="0 0 24 32"><path d="M12 1C5.9 1 1 5.8 1 11.8 1 20 12 31 12 31s11-11 11-19.2C23 5.8 18.1 1 12 1z" fill="#FF9A5C" /><circle cx="12" cy="11.5" r="4.2" fill="#0D1524" /></svg>
      <Sign num="02" label="Pickup" />
    </div>
  );
  if (id === 'express') return (
    <div className="mr-stop mr-express" style={style}>
      <div className="mr-xlane" /><div className="mr-xdiv" />
      <div className="mr-word" style={{ top: '31%' }}>EXPRESS<br />ONLY</div>
      <Diamond top="42%" />
      <div className="mr-word" style={{ top: '55%' }}>HOV<br />3+</div>
      <Diamond top="70%" />
      <div className="mr-gantry" data-gantry>
        <div className="mr-g-shadow" /><div className="mr-g-leg l" /><div className="mr-g-leg r" /><div className="mr-g-beam" />
        <div className="mr-g-reader" /><div className="mr-g-light" />
        <div className="mr-g-panel"><i /><b>I-85 EXPRESS</b><span>3+ in the car · toll free</span></div>
      </div>
      <Sign num="03" label="Ride" peach top="56%" />
    </div>
  );
  if (id === 'wallet') return (
    <div className="mr-stop" style={style}>
      <div className="mr-board" style={{ top: '30%' }}><span>Your share</span><b>$5.74</b><span>at cost</span></div>
      <Sign num="04" label="Split" top="58%" />
    </div>
  );
  if (id === 'ledger') return (
    <div className="mr-stop" style={style}>
      <svg className="mr-station" viewBox="0 0 56 150" style={{ top: '22%' }}>
        <rect x="2" y="6" width="52" height="16" rx="3" fill="#152036" stroke="#47C1C4" strokeWidth="1.5" />
        <rect x="6" y="10" width="44" height="2" rx="1" fill="#47C1C4" opacity=".6" />
        <rect x="9" y="22" width="4" height="96" fill="#56617A" /><rect x="43" y="22" width="4" height="96" fill="#56617A" />
        <rect x="20" y="62" width="16" height="26" rx="3" fill="#22304A" stroke="#7D889B" />
        <rect x="23" y="66" width="10" height="7" rx="1" fill="#47C1C4" opacity=".85" />
        <path d="M36 70 q8 2 8 12 v8" fill="none" stroke="#7D889B" strokeWidth="2" />
        <g className="mr-receipt"><rect x="14" y="98" width="22" height="30" rx="2" fill="#EEF1F6" /><path d="M18 106h14M18 111h10M18 116h14M18 121h8" stroke="#8C97AA" strokeWidth="1.6" /></g>
      </svg>
      <Sign num="05" label="Ledger" top="66%" />
    </div>
  );
  if (id === 'safety') return (
    <div className="mr-stop" style={style}>
      <svg className="mr-shield" viewBox="0 0 40 46" style={{ top: '32%' }}><path d="M20 2 L37 8 V22 C37 33 29 40 20 44 C11 40 3 33 3 22 V8 Z" fill="#0F2A2E" stroke="#47C1C4" strokeWidth="2.5" /><path d="M12 23 l6 6 l11 -12" fill="none" stroke="#EEF1F6" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <Sign num="06" label="Safety" top="56%" />
    </div>
  );
  if (id === 'iw') return (
    <div className="mr-stop" style={style}>
      <div className="mr-overhead" style={{ top: '18%' }}>
        <div className="mr-g-beam" />
        <div className="mr-o-panel"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M7 3c0 6 10 6 10 12s-10 6-10 6M17 3c0 6-10 6-10 12" fill="none" stroke="#47C1C4" strokeWidth="2.2" strokeLinecap="round" /></svg><b>Ask Helix</b></div>
      </div>
      <Sign num="07" label="Helix" top="60%" />
    </div>
  );
  return null;
}

export function MergeRoad({ active }: { active: string }) {
  const [lay, setLay] = useState<Layout>({});
  const car = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);

  // Measure every chapter inside the story column so the road and its stops line up with them.
  useEffect(() => {
    const col = root.current?.parentElement;
    if (!col) return;
    const measure = () => {
      const next: Layout = {};
      col.querySelectorAll<HTMLElement>('[data-ch]').forEach((el) => { next[el.dataset.ch!] = { top: el.offsetTop, h: el.offsetHeight }; });
      setLay(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(col);
    return () => ro.disconnect();
  }, []);

  // Steer the car: into the Express lane at the gantry, back out after, then follow the merge curve.
  useEffect(() => {
    const x = lay.express, end = lay.end;
    if (!x || !end || !root.current) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const grid = root.current.closest('.ms')?.querySelector<HTMLElement>('.mr-grid');
    const gantry = root.current.querySelector<HTMLElement>('[data-gantry]');
    let last = NaN, raf = 0, idle = 0; // NaN: first frame after (re)measuring draws the car straight
    const frame = () => {
      raf = 0;
      if (!car.current || !body.current || !root.current) return;
      const y = car.current.getBoundingClientRect().top - root.current.getBoundingClientRect().top + 42;
      let cx = L + (R - L) * ease((y - (x.top + x.h * 0.08)) / 140) - (R - L) * ease((y - (x.top + x.h * 0.92)) / 160);
      if (y > end.top) cx = L + (C - L) * ease((y - end.top) / 230);
      const steer = Number.isNaN(last) ? 0 : Math.max(-14, Math.min(14, (cx - last) * 2.2));
      last = cx;
      body.current.style.transform = `translateX(${cx}px) rotate(${-steer}deg)`;
      car.current.style.setProperty('--x', `${cx}px`);
      if (gantry) { const g = gantry.getBoundingClientRect().top - root.current.getBoundingClientRect().top + 34; gantry.classList.toggle('read', Math.abs(y - g) < 70); }
      if (grid && !reduce) grid.style.transform = `translateY(${-scrollY * 0.12}px)`;
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(frame);
      clearTimeout(idle);
      if (reduce) { idle = window.setTimeout(frame, 160); return; }
      root.current?.classList.add('moving');
      idle = window.setTimeout(() => { root.current?.classList.remove('moving'); frame(); }, 160); // settle: straighten the wheel
    };
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll);
    frame();
    return () => { removeEventListener('scroll', onScroll); removeEventListener('resize', onScroll); cancelAnimationFrame(raf); clearTimeout(idle); };
  }, [lay]);

  const end = lay.end;
  const riders = RIDERS[active] ?? (active ? 3 : 1);
  return (
    <div className="mr" ref={root} aria-hidden="true">
      {end && <>
        <div className="mr-road" style={{ height: end.top }} />
        {Object.entries(lay).map(([id, box]) => <Stop key={id} id={id} box={box} />)}
        <div className="mr-merge" style={{ top: end.top, height: end.h - 64 }}>
          <svg viewBox="0 0 150 300" preserveAspectRatio="none" style={{ height: MERGE_H }}>
            <defs>
              <linearGradient id="mr-edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="rgba(232,237,245,.86)" /><stop offset=".75" stopColor="#47C1C4" /></linearGradient>
              <linearGradient id="mr-asph" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#1F2635" /><stop offset=".5" stopColor="#252D3E" /><stop offset="1" stopColor="#1F2635" /></linearGradient>
            </defs>
            <path d="M0 0 H150 C150 120 107 150 107 230 V300 H43 V230 C43 150 0 120 0 0 Z" fill="url(#mr-asph)" />
            <path d="M11.5 0 C11.5 112 46 150 46 230 V300" fill="none" stroke="url(#mr-edge)" strokeWidth="3" />
            <path d="M138.5 0 C138.5 112 104 150 104 230 V300" fill="none" stroke="url(#mr-edge)" strokeWidth="3" />
            <path d="M75 0 V120" stroke="rgba(232,237,245,.8)" strokeWidth="3" strokeDasharray="38 38" />
          </svg>
          <div className="mr-single" />
        </div>
        <div className="mr-track" style={{ height: end.top + end.h - 64 }}>
          <div className="mr-car" ref={car} data-riders={riders}>
            <div className="mr-streaks" />
            <div className="mr-body" ref={body}>
              <div className="mr-cone" />
              <svg viewBox="0 0 44 84">
                <defs>
                  <linearGradient id="mr-paint" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#C8642C" /><stop offset=".25" stopColor="#FF9A5C" /><stop offset=".55" stopColor="#FFB585" /><stop offset="1" stopColor="#C8642C" /></linearGradient>
                  <linearGradient id="mr-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0B1220" /><stop offset="1" stopColor="#1E2C45" /></linearGradient>
                </defs>
                <rect x="1" y="10" width="5" height="13" rx="2" fill="#0A0D13" /><rect x="38" y="10" width="5" height="13" rx="2" fill="#0A0D13" />
                <rect x="1" y="58" width="5" height="13" rx="2" fill="#0A0D13" /><rect x="38" y="58" width="5" height="13" rx="2" fill="#0A0D13" />
                <rect x="4" y="2" width="36" height="80" rx="13" fill="url(#mr-paint)" />
                <rect x="8" y="5" width="7" height="3" rx="1.5" fill="#E2283A" /><rect x="29" y="5" width="7" height="3" rx="1.5" fill="#E2283A" />
                <path d="M9 16 Q22 12 35 16 L33 26 Q22 24 11 26 Z" fill="url(#mr-glass)" />
                <rect x="10" y="27" width="24" height="27" rx="5" fill="#1A2436" stroke="rgba(255,255,255,.08)" />
                <circle className="mr-head h1" cx="16.5" cy="45" r="4" fill="#47C1C4" />
                <circle className="mr-head h2" cx="27.5" cy="45" r="4" fill="#EEF1F6" />
                <circle className="mr-head h3" cx="22" cy="34" r="4" fill="#EEF1F6" />
                <path d="M10 56 Q22 54 34 56 L36 66 Q22 70 8 66 Z" fill="url(#mr-glass)" />
                <rect x="7" y="76" width="9" height="4" rx="2" fill="#FFF4E0" /><rect x="28" y="76" width="9" height="4" rx="2" fill="#FFF4E0" />
              </svg>
            </div>
            <div className={`mr-chip ${active === 'express' ? 'show' : ''}`}>3 in the car</div>
          </div>
        </div>
      </>}
    </div>
  );
}

