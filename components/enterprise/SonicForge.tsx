'use client';
// Sound Suite · Sonic Forge (GEN-SONIC-FORGE-008). A playable FORGE-001 instrument (live Web Audio preview of the same
// patch parameters as the offline engine forge001.py, which stays the reference for renders), the audition library and
// the Score Map: the film's places, light, pace and own score per section, with the companion-music brief for each.
// Real data only: library and map come from the private snapshot; nothing here is simulated as finished music.
import { useCallback, useEffect, useRef, useState } from 'react';

type Patch = { mix: number; ratios: number[]; decays: number[]; exc: 'strike' | 'bow'; bright: number; b_cut: number; attack: number; release: number; shimmer: number; width: number };
const PATCHES: Record<string, Patch> = {   // identical to forge001.py v0.1.0
  steel_bell: { mix: 0.25, ratios: [1, 2.76, 5.4, 8.93, 13.34, 18.64], decays: [3.2, 2.1, 1.4, 0.9, 0.6, 0.4], exc: 'strike', bright: 7000, b_cut: 2400, attack: 0.002, release: 1.8, shimmer: 0.002, width: 0.7 },
  bowed_plate: { mix: 0.35, ratios: [1, 1.59, 2.14, 2.65, 3.16, 3.65, 4.15], decays: [6, 5, 4, 3.5, 3, 2.5, 2], exc: 'bow', bright: 4500, b_cut: 1800, attack: 0.6, release: 2.5, shimmer: 0.004, width: 0.9 },
  anvil_spark: { mix: 0.1, ratios: [1, 3.01, 4.92, 7.16, 9.87, 12.4], decays: [0.9, 0.5, 0.35, 0.25, 0.18, 0.12], exc: 'strike', bright: 11000, b_cut: 3000, attack: 0.001, release: 0.5, shimmer: 0.001, width: 0.5 },
  warm_forge: { mix: 0.7, ratios: [1, 2, 2.98, 4.07], decays: [4, 3, 2, 1.5], exc: 'bow', bright: 3000, b_cut: 1400, attack: 0.25, release: 1.6, shimmer: 0.003, width: 0.6 },
};
const KEYS = 'awsedftgyhujk';   // a = C, w = C#, s = D ... k = C (one octave up)
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

export type ScoreSection = {
  id: string; place: string; scenes: string; setting: string; start: number; end: number; duration_s: number;
  brief: { mood: string; palette: string; forge: string; motif: string };
  film_score: { key_estimate?: string; key_confidence?: number; tempo_estimate_bpm?: number | null; level_dbfs?: number; brightness_hz?: number };
  picture: { mean_luma: number | null; light: string; cuts_per_min: number };
  turning_points?: { t: number; who: string; turn: string; line: string }[];
};
export type Audition = { id: string; title: string; track: string; take: string; status: string; duration_s?: number; engine: string; lufs?: number; true_peak?: number; listen?: string; note?: string };
export type SonicForgeData = { generated_at: string; album?: string; motifs?: Record<string, number[]>; map: { range: string; method: string; setting: string; sections: ScoreSection[] }; auditions: Audition[]; budget?: { approved_usd: number; spent_usd: number } };

class Forge {
  ctx: AudioContext; out: GainNode; an: AnalyserNode; live = new Set<() => void>();
  constructor() {
    this.ctx = new AudioContext({ sampleRate: 48000 });
    const comp = this.ctx.createDynamicsCompressor(); comp.threshold.value = -10; comp.ratio.value = 4;
    this.out = this.ctx.createGain(); this.out.gain.value = 0.6;
    this.an = this.ctx.createAnalyser(); this.an.fftSize = 2048;
    this.out.connect(comp).connect(this.an).connect(this.ctx.destination);
  }
  note(p: Patch, midi: number, vel: number, mixOverride: number | null, hold = 0.8, when = 0) {
    const c = this.ctx, t = c.currentTime + 0.01 + when, f0 = hz(midi), m = mixOverride ?? p.mix;
    const A = c.createGain(); A.gain.value = Math.cos((m * Math.PI) / 2);
    const B = c.createGain(); B.gain.value = Math.sin((m * Math.PI) / 2);
    A.connect(this.out); B.connect(this.out);
    const nodes: AudioScheduledSourceNode[] = [];
    const end = t + hold + p.release + 0.3;
    p.ratios.forEach((r, i) => {   // layer A: inharmonic modal partials (original synthesis, not recorded steel)
      const f = f0 * r; if (f > 20000) return;
      const o = c.createOscillator(); o.frequency.value = f;
      const lfo = c.createOscillator(); lfo.frequency.value = 0.7 + 0.37 * i; const lg = c.createGain(); lg.gain.value = f * p.shimmer;
      lfo.connect(lg).connect(o.frequency);
      const g = c.createGain(); const peak = (vel ** (1 + 0.3 * i)) / (1 + 0.6 * i) * 0.35;
      const d = p.decays[i] * (p.exc === 'bow' ? 1.2 : 1);
      g.gain.setValueAtTime(0.0001, t);
      if (p.exc === 'strike') { g.gain.exponentialRampToValueAtTime(peak, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.003 + d * 2.5); }
      else { g.gain.linearRampToValueAtTime(peak, t + p.attack); g.gain.setTargetAtTime(peak * 0.6, t + p.attack, d); g.gain.setTargetAtTime(0.0001, t + hold, p.release / 3); }
      const pan = c.createStereoPanner(); pan.pan.value = Math.max(-1, Math.min(1, p.width * Math.sin(1.7 * i + 0.4)));
      o.connect(g).connect(pan).connect(A); o.start(t); lfo.start(t); o.stop(end); lfo.stop(end); nodes.push(o, lfo);
    });
    if (p.exc === 'strike') {   // short noise exciter, low-passed by brightness and velocity
      const len = Math.floor(c.sampleRate * 0.05), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let k = 0; k < len; k++) d[k] = (Math.random() * 2 - 1) * Math.exp(-k / (c.sampleRate * 0.004));
      const n = c.createBufferSource(); n.buffer = buf; const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = p.bright * (0.5 + vel / 2);
      const ng = c.createGain(); ng.gain.value = 0.15 * vel; n.connect(lp).connect(ng).connect(A); n.start(t); nodes.push(n);
    }
    const imag = new Float32Array(24), real = new Float32Array(24); for (let k = 1; k < 24; k++) imag[k] = f0 * k < 20000 ? 1 / k : 0;
    const ob = c.createOscillator(); ob.setPeriodicWave(c.createPeriodicWave(real, imag)); ob.frequency.value = f0;   // layer B: harmonic oscillator
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = p.b_cut * (0.6 + 0.6 * vel);
    const gb = c.createGain(); gb.gain.setValueAtTime(0.0001, t); gb.gain.linearRampToValueAtTime(0.12 * vel, t + Math.max(p.attack, 0.01));
    gb.gain.setTargetAtTime(0.0001, t + hold, p.release / 3);
    ob.connect(lp).connect(gb).connect(B); ob.start(t); ob.stop(end); nodes.push(ob);
    const stop = () => { const n = c.currentTime; nodes.forEach((x) => { try { x.stop(n + 0.05); } catch { /* already stopped */ } }); };
    this.live.add(stop); setTimeout(() => this.live.delete(stop), (end - c.currentTime) * 1000 + 200);
    return stop;
  }
  phrase(p: Patch, motif: number[], mix: number | null, step = 0.55) {   // develop the seed: rhythm variation, passing tone, dynamic arc
    const rh = [step, step * 0.5, step * 1.5, step * 2]; let t = 0;
    motif.forEach((m, i) => {
      this.note(p, m, 0.6 + 0.25 * (i / 3), mix, rh[i] * 0.9, t);
      if (i === 1) this.note(p, Math.floor((m + motif[2]) / 2), 0.45, mix, rh[i] * 0.4, t + rh[i] * 0.5);
      t += rh[i];
    });
  }
  panic() { this.live.forEach((s) => s()); this.live.clear(); }
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Presentation mode is a replica of the real room: FORGE-001 (Genovus' own instrument) plays exactly as in staff mode;
 *  only the client-film parts (Score Map, character motifs, auditions) are withheld, and the presentation API returns no
 *  film data at all (app/api/console/sonicforge/route.ts). */
export function SonicForgeRoom(props: { data: SonicForgeData | null; err: string | null; present: boolean }) {
  return <SonicForgeRoomInner data={props.present ? null : props.data} err={props.err} present={props.present} />;
}

function SonicForgeRoomInner({ data, err, present }: { data: SonicForgeData | null; err: string | null; present: boolean }) {
  const forge = useRef<Forge | null>(null);
  const [patch, setPatch] = useState('steel_bell');
  const [mix, setMix] = useState<number | null>(null);
  const [oct, setOct] = useState(0);
  const [peak, setPeak] = useState(-120);
  const [on, setOn] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const held = useRef(new Map<string, () => void>());
  const ensure = useCallback(() => {
    if (!forge.current) { forge.current = new Forge(); setOn(true); }
    if (forge.current.ctx.state === 'suspended') forge.current.ctx.resume();
    return forge.current;
  }, []);
  useEffect(() => {   // live peak meter from the actual output
    let raf = 0; const buf = new Float32Array(2048);
    const tick = () => { const f = forge.current; if (f) { f.an.getFloatTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v)); setPeak(m > 0 ? 20 * Math.log10(m) : -120); } raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => {   // computer keyboard plays notes (hold = sustain on bowed patches)
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select') || e.repeat || e.metaKey || e.ctrlKey) return;
      const i = KEYS.indexOf(e.key.toLowerCase()); if (i < 0) return;
      const f = ensure(); held.current.set(e.key, f.note(PATCHES[patch], 60 + 12 * oct + i, 0.8, mix, 4));
    };
    const up = (e: KeyboardEvent) => { const s = held.current.get(e.key); if (s && PATCHES[patch].exc === 'bow') s(); held.current.delete(e.key); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [patch, mix, oct, ensure]);
  const pm = PATCHES[patch];
  const MOTIFS = data?.motifs ?? {};   // character seed motifs come from the private snapshot (no client names in this repo)
  const secs = data?.map.sections ?? [];
  const cur = secs.find((s) => s.id === sel) ?? null;
  const total = secs.length ? secs[secs.length - 1].end : 1800;
  return (
    <>
      <section className="fg-instrument">
        <header><span className="fg-label">FORGE-001 · metallic resonance · live preview</span><span className="fg-label">original synthesis · not recorded steel</span></header>
        <div className="fg-well fg-pad sf-inst">
          <div className="sf-row">
            <label className="fg-label" htmlFor="sf-patch">Patch</label>
            <select id="sf-patch" className="sf-select" value={patch} onChange={(e) => { setPatch(e.target.value); setMix(null); }}>
              {Object.keys(PATCHES).map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}
            </select>
            <label className="fg-label" htmlFor="sf-mix">Blend: modal ↔ harmonic</label>
            <input id="sf-mix" type="range" min={0} max={1} step={0.01} value={mix ?? pm.mix} onChange={(e) => setMix(Number(e.target.value))} aria-valuetext={`${Math.round((mix ?? pm.mix) * 100)}% harmonic`} />
            <span className="num sf-val">{Math.round((mix ?? pm.mix) * 100)}%</span>
            <span className="fg-label">Octave</span>
            <button type="button" className="fg-btn sm" onClick={() => setOct((o) => Math.max(-2, o - 1))} aria-label="Octave down">−</button>
            <span className="num sf-val">{oct >= 0 ? `+${oct}` : oct}</span>
            <button type="button" className="fg-btn sm" onClick={() => setOct((o) => Math.min(2, o + 1))} aria-label="Octave up">+</button>
          </div>
          <div className="sf-keys" role="group" aria-label="Keyboard (also keys A W S E D F T G Y H U J K)">
            {Array.from(KEYS).map((k, i) => {
              const black = [1, 3, 6, 8, 10].includes(i % 12);
              return <button key={k} type="button" className={`sf-key ${black ? 'b' : 'w'}`} onPointerDown={() => ensure().note(pm, 60 + 12 * oct + i, 0.85, mix, pm.exc === 'bow' ? 1.6 : 0.8)} aria-label={`Note ${i} (key ${k.toUpperCase()})`}><span>{k.toUpperCase()}</span></button>;
            })}
          </div>
          <div className="sf-row">
            {Object.keys(MOTIFS).length ? <span className="fg-label">Character motifs</span> : null}
            {Object.entries(MOTIFS).map(([who, m]) => <button key={who} type="button" className="fg-btn sm" onClick={() => ensure().phrase(pm, m.map((n) => n + 12 * oct), mix)}>{who}</button>)}
            <button type="button" className="fg-btn sm sf-panic" onClick={() => forge.current?.panic()}>Panic · all notes off</button>
            <span className="sf-meter" aria-label={`Output peak ${peak.toFixed(1)} dBFS`}><i style={{ width: `${Math.max(0, Math.min(100, (peak + 60) / 60 * 100))}%` }} data-hot={peak > -3 ? '1' : '0'} /></span>
            <span className="num sf-val">{peak <= -119 ? '—' : `${peak.toFixed(1)} dBFS`}</span>
          </div>
          <p className="sf-note">{on ? 'Audio on.' : 'Press any key or pad to start audio.'} Live preview runs the same patch parameters as the offline engine (forge001.py v0.1.0, 48 kHz / 24-bit, seeded and hashed), which renders the reference files.</p>
        </div>
      </section>

      {present ? (
        <section className="fg-instrument" role="status">
          <header><span className="fg-label">Score Map · Audition library</span><span className="fg-label">Presentation mode</span></header>
          <div className="fg-well fg-pad"><p>The Score Map (the film&rsquo;s own music, place by place) and the audition library are built on a client&rsquo;s film, so they stay private while the console is shared. The FORGE-001 instrument above is Genovus&rsquo; own and plays live.</p></div>
        </section>
      ) : (<>
      <section className="fg-instrument">
        <header><span className="fg-label">Score Map · {data?.map.range ?? 'loading'}</span><span className="fg-label">{data ? `${secs.length} places` : ''}</span></header>
        <div className="fg-well">
          {!data ? <p className="fg-pad">{err ?? 'Loading the Score Map…'}</p> : (
            <>
              <div className="sf-map" role="list" aria-label="Places in the film, in order">
                {secs.map((s) => (
                  <button key={s.id} type="button" role="listitem" className="sf-sec" aria-pressed={sel === s.id} data-light={s.picture.light.startsWith('night') ? 'night' : 'day'}
                    style={{ flexGrow: s.duration_s / total * 100 }} onClick={() => setSel(sel === s.id ? null : s.id)} title={`${s.place} · ${fmt(s.start)}–${fmt(s.end)}`}>
                    <span>{s.place}</span>
                  </button>
                ))}
              </div>
              {cur ? (
                <div className="fg-pad sf-detail">
                  <div className="sf-dhead"><div><span className="fg-label">{cur.id} · {fmt(cur.start)}–{fmt(cur.end)} · {cur.scenes}</span><h2>{cur.place}</h2><p>{cur.setting}</p></div>
                    <button type="button" className="fg-btn primary" onClick={() => { setPatch(cur.brief.forge); setMix(null); const who = Object.keys(MOTIFS).find((w) => cur.brief.motif.startsWith(w)); if (who) ensure().phrase(PATCHES[cur.brief.forge], MOTIFS[who], null); }}>Hear the brief on FORGE-001</button></div>
                  <div className="sf-grid">
                    <div><span className="fg-label">The film's score here (estimated)</span><p>{cur.film_score.key_estimate ?? '—'} <em>(fit {cur.film_score.key_confidence ?? '—'})</em> · ~{cur.film_score.tempo_estimate_bpm ?? '—'} BPM · {cur.film_score.level_dbfs ?? '—'} dBFS · brightness {cur.film_score.brightness_hz ?? '—'} Hz</p></div>
                    <div><span className="fg-label">Picture</span><p>{cur.picture.light} · {cur.picture.cuts_per_min} cuts/min</p></div>
                    <div><span className="fg-label">Our brief</span><p><b>{cur.brief.mood}</b> · {cur.brief.palette} · patch <code>{cur.brief.forge}</code> · motif {cur.brief.motif}</p></div>
                  </div>
                  {!present && cur.turning_points?.length ? (
                    <div><span className="fg-label">Turning points (audience-safe)</span>
                      <ul className="fg-ev">{cur.turning_points.map((t) => <li key={t.t}><em>{fmt(t.t)}</em> <b>{t.turn}</b> · {t.who} · “{t.line}{t.line.length >= 90 ? '…' : ''}”</li>)}</ul></div>
                  ) : null}
                </div>
              ) : <p className="fg-pad">Pick a place to see the film's own music there (key, tempo, level, light, pace) and our brief for it. {data.map.setting}</p>}
            </>
          )}
        </div>
      </section>

      <section className="fg-instrument">
        <header><span className="fg-label">Audition library{data?.album ? ` · ${data.album}` : ''}</span><span className="fg-label">{data?.budget ? `GPU ${data.budget.spent_usd.toFixed(2)} of ${data.budget.approved_usd.toFixed(2)} approved` : ''}</span></header>
        <div className="fg-well">
          {(data?.auditions ?? []).map((a) => (
            <div key={a.id} className="fg-line">
              <span className={`fg-lamp sm`} data-s={a.status === 'rendered' ? 'operational' : a.status === 'queued' ? 'planned' : 'blocked'}><i aria-hidden />{a.status}</span>
              <div><b>{a.track} · {a.take}</b><span>{a.engine}{a.duration_s ? ` · ${fmt(a.duration_s)}` : ''}{a.lufs != null ? ` · ${a.lufs} LUFS, ${a.true_peak} dBTP` : ''}{a.note ? ` · ${a.note}` : ''}</span></div>
              {a.listen?.startsWith('/api/') ? <audio className="sf-audio" controls preload="none" src={a.listen} aria-label={`${a.track}, ${a.take}`} /> : a.listen ? <a className="fg-btn sm" href={a.listen} target="_blank" rel="noreferrer">Listen ↗</a> : null}
            </div>
          ))}
          {!data?.auditions?.length ? <p className="fg-pad">No auditions yet.</p> : null}
        </div>
      </section>
      </>)}
    </>
  );
}
