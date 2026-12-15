'use client';
// Review player for the Writer's Room cockpit (Writers Console v2.1, operator 2026-12-14: "listening is the heart of the
// room"). ONE <audio> element: Play all walks the "Needs your ear" queue with autoplay-next, a sticky bar, the playing
// line highlighted, and resume per room (localStorage wr_resume_<roomId>), the same behaviour as the staff scene preview
// page. Each line plays its slice of the full read through the staff media route (private Blob, proxied; never a public
// URL). Marks: Keep / Redo / Change cue (delivery tags only; the writer's words are never editable here, and the server
// refuses any attempt). Run fixes shows the plan's estimate first and needs a confirm; nothing spends until a pod runs it.
// v2.2 (operator 2026-12-15): the queue opens on what needs a decision (fails, open-engine lines, retakes, marked lines);
// warnings-only lines fold behind a toggle. Play all walks the visible list; resume is stored as a line number.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type EarMark = { mark: 'keep' | 'redo' | 'cue'; cue?: { lead: string[]; inserts: { after: string; tag: string }[] }; by: string; at: string; fixId?: string | null };
export type EarItemView = {
  line: number; scene: number; who: string[]; text: string; start: number; end: number;
  sources: ('reviewer' | 'open_engine' | 'retake')[]; checks: { what: string; status: string }[];
  retake: { ok: boolean; wer: number | null; fixId: string | null } | null; mark: EarMark | null; resolved: boolean; why: string;
  level: 'fail' | 'listen' | 'warn';
};
export type EarView = {
  staged: boolean; full: string | null; chapters: { scene: number; path: string; title: string }[];
  items: EarItemView[]; drops: { scene: number; title: string; start: number; end: number; lines: number }[];
  releaseLines: { line: number; why: string; resolved: boolean; level: 'fail' | 'listen' | 'warn' }[];
  fixRequest: { fixId: string; status: string; by: string; at: string; rows: number; estimate: { generations_worst: number; credits_worst: number; usd_worst: number } } | null;
  ear: { fixId: string | null; at: string } | null;
};
type Estimate = { rows: number; generations: number; generations_worst: number; credits: number; credits_worst: number; usd: number; usd_worst: number };

const TAGS = ['whispers', 'softly', 'quietly', 'hushed', 'warm', 'tender', 'firm', 'serious', 'dry', 'deadpan', 'sarcastic', 'playful', 'teasing', 'excited', 'cheerful',
  'nervous', 'hesitant', 'tense', 'angry', 'frustrated', 'shouting', 'pleading', 'sad', 'tearful', 'tired', 'laughs', 'chuckles', 'sighs', 'gasps', 'pause', 'long pause', 'slowly', 'rushed'];
const SRC: Record<string, string> = { reviewer: 'Reviewer', open_engine: 'Open engine', retake: 'Retake' };
const LEVEL: Record<string, string> = { fail: 'Fails a check', listen: 'Listen', warn: 'Warning only' };
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const media = (roomId: string, path: string) => `/api/writers/media?r=${encodeURIComponent(roomId)}&f=${encodeURIComponent(path)}`;

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/console/writers/ear', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j: j as Record<string, unknown> };
}

export function WritersEar({ roomId, jobId, ear, onChanged }: { roomId: string; jobId: string | null; ear: EarView; onChanged: () => void }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const stopAt = useRef<number | null>(null);
  const [now, setNow] = useState<number | null>(null);            // index into the queue
  const [auto, setAuto] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [cueFor, setCueFor] = useState<number | null>(null);
  const [cue, setCue] = useState<{ lead: string[]; after: string; tag: string }>({ lead: [], after: '', tag: '' });
  const [plan, setPlan] = useState<{ estimate: Estimate; rows: number[]; queueable: boolean; local: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [showWarn, setShowWarn] = useState(false);
  const key = `wr_resume_${roomId}`;
  const all = ear.items;
  // the default view: what needs a decision; warnings-only lines fold away (a marked line always shows)
  const items = useMemo(() => (showWarn ? all : all.filter((x) => x.level !== 'warn' || !!x.mark)), [all, showWarn]);
  const folded = all.length - items.length;
  // resume is stored as a LINE number, so folding or unfolding never resumes on the wrong line
  const resumeAt = useMemo(() => { try { const ln = Number(localStorage.getItem(key)); const i = items.findIndex((x) => x.line === ln); return i > 0 ? i : 0; } catch { return 0; } }, [key, items]);
  const autoRef = useRef(auto); autoRef.current = auto;
  const nowRef = useRef(now); nowRef.current = now;

  const play = useCallback((i: number) => {
    const a = audio.current, it = items[i];
    if (!a || !it || !ear.full) return;
    const src = media(roomId, ear.full);
    if (!a.src.endsWith(src)) a.src = src;
    const start = Math.max(0, it.start - 0.3);
    stopAt.current = it.end + 0.4;
    const go = () => { a.currentTime = start; void a.play().catch(() => setMsg('Press play: the browser blocked autoplay.')); };
    if (a.readyState >= 1) go(); else a.addEventListener('loadedmetadata', go, { once: true });
    setNow(i);
    try { localStorage.setItem(key, String(it.line)); } catch { /* private mode */ }
    document.getElementById(`wr-ear-${it.line}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [items, ear.full, roomId, key]);

  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    const tick = () => {
      if (stopAt.current !== null && a.currentTime >= stopAt.current) {
        stopAt.current = null; a.pause();
        const i = nowRef.current;
        if (autoRef.current && i !== null && i + 1 < items.length) play(i + 1); else setNow(null);
      }
    };
    const on = () => setPlaying(true), off = () => setPlaying(false);
    a.addEventListener('timeupdate', tick); a.addEventListener('play', on); a.addEventListener('pause', off);
    return () => { a.removeEventListener('timeupdate', tick); a.removeEventListener('play', on); a.removeEventListener('pause', off); };
  }, [items.length, play]);

  const playScene = (path: string) => { const a = audio.current; if (!a) return; stopAt.current = null; setNow(null); a.src = media(roomId, path); void a.play().catch(() => {}); };

  async function mark(line: number, m: 'keep' | 'redo' | 'cue' | 'clear', c?: { lead: string[]; inserts: { after: string; tag: string }[] }) {
    setBusy(true); setMsg(null); setPlan(null);
    const r = await post(m === 'clear' ? { action: 'clear', roomId, line } : { action: 'mark', roomId, line, mark: m, ...(c ? { cue: c } : {}) });
    setBusy(false);
    if (!r.ok) { setMsg(String(r.j.error ?? `Not saved (HTTP ${r.status}).`)); return; }
    setCueFor(null); onChanged();
  }
  async function review() {
    setBusy(true); setMsg(null);
    const r = await post({ action: 'plan', roomId, ...(jobId ? { jobId } : {}) });
    setBusy(false);
    if (!r.ok) { setMsg(String(r.j.error ?? 'No plan.')); return; }
    setPlan({ estimate: r.j.estimate as Estimate, rows: (r.j.plan as { rows: number[] }).rows, queueable: !!r.j.queueable, local: (r.j.local as string) ?? null });
  }
  async function runFixes() {
    if (!plan || !jobId) return;
    setBusy(true); setMsg(null);
    const r = await post({ action: 'run_fixes', roomId, jobId, confirm: true, credits_worst: plan.estimate.credits_worst });
    setBusy(false);
    if (!r.ok) { setMsg(String(r.j.error ?? 'Not queued.')); return; }
    setPlan(null); setMsg('Fix queued. The next worker run picks it up; the new takes come back here for a listen.'); onChanged();
  }

  const open = items.filter((x) => !x.resolved).length;
  const fails = all.filter((x) => x.level === 'fail' && !x.resolved).length;
  const hear = all.filter((x) => x.level === 'listen' && !x.resolved).length;
  const warnOpen = all.filter((x) => x.level === 'warn' && !x.resolved).length;
  const fixable = all.some((x) => x.mark && x.mark.mark !== 'keep' && !x.mark.fixId);
  return (
    <section className="fg-instrument wr-ear">
      <header><span className="fg-label">Needs your ear</span><span className="fg-label">{fails} failing · {hear} to hear{folded ? ` · ${folded} warning${folded === 1 ? '' : 's'} folded` : ''}{ear.staged ? ' · staged revision' : ''}</span></header>
      {folded || showWarn ? (
        <div className="fg-line wr-fold"><span className="dcr-hint">{showWarn ? 'Showing every flagged line, warnings included.' : `${folded} line${folded === 1 ? '' : 's'} with warnings only (no re-render suggested) are folded.`}{warnOpen ? ` ${warnOpen} still count as open for the release guard.` : ''}</span>
          <button type="button" className="fg-btn sm ghost" aria-pressed={showWarn} onClick={() => { setShowWarn((v) => !v); setNow(null); }}>{showWarn ? 'Fold warnings' : `Show ${folded} warning${folded === 1 ? '' : 's'}`}</button></div>
      ) : null}
      <div className="wr-player" role="region" aria-label="Review player">
        <button type="button" className="fg-btn primary" disabled={!items.length || !ear.full} onClick={() => (playing ? audio.current?.pause() : play(now ?? resumeAt))}>
          {playing ? '❚❚ Pause' : now !== null ? '▶ Play' : resumeAt > 0 ? `▶ Resume at line ${items[resumeAt]?.line}` : '▶ Play all'}
        </button>
        <label className="wr-auto"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Autoplay next</label>
        <span className="wr-nowp" aria-live="polite">{now !== null && items[now] ? `Line ${items[now].line} · scene ${items[now].scene} · ${items[now].who.join(', ') || 'narrator'}` : ear.full ? 'Ready' : 'No full read in this room yet'}</span>
        <audio ref={audio} preload="none" controls className="wr-audio" />
      </div>
      {ear.drops.length ? (
        <div className="wr-drops"><span className="fg-label">Newest scene drops</span>{ear.drops.map((d) => {
          const ch = ear.chapters.find((c) => c.scene === d.scene);
          return <button key={d.scene} type="button" className="fg-btn sm" disabled={!ch} onClick={() => ch && playScene(ch.path)}>▶ Scene {d.scene} · {d.title} · {d.lines} lines</button>;
        })}</div>
      ) : null}
      {items.length ? (
        <ol className="wr-queue">
          {items.map((it, i) => (
            <li key={it.line} id={`wr-ear-${it.line}`} data-level={it.level} className={`${now === i ? 'now' : ''} ${it.resolved ? 'done' : ''}`}>
              <div className="wr-qhead">
                <button type="button" className="fg-btn sm" onClick={() => play(i)} aria-label={`Play line ${it.line}`}>▶</button>
                <b>Line {it.line}</b><span>scene {it.scene} · {it.who.join(', ') || 'narrator'} · {fmt(it.start)}</span>
                <span className="wr-src wr-lvl" data-s={it.level}>{LEVEL[it.level]}</span>
                {it.sources.map((s) => <span key={s} className="wr-src" data-s={s}>{SRC[s]}</span>)}
                <span className="fg-lamp sm" data-s={it.resolved ? 'operational' : it.mark ? 'building' : 'validating'}><i aria-hidden />{it.resolved ? 'settled' : it.mark ? (it.mark.fixId ? 'fix queued' : `marked ${it.mark.mark}`) : 'open'}</span>
              </div>
              {/* the writer's exact words: read-only, never an input */}
              <blockquote className="wr-words">{it.text}</blockquote>
              <ul className="wr-checks">{it.checks.map((c, k) => <li key={k} data-s={c.status}>{c.what}</li>)}</ul>
              <div className="wr-marks" role="group" aria-label={`Mark line ${it.line}`}>
                {(['keep', 'redo'] as const).map((m) => <button key={m} type="button" className={`fg-btn sm ${it.mark?.mark === m ? 'on' : ''}`} disabled={busy} onClick={() => mark(it.line, m)}>{m === 'keep' ? 'Keep' : 'Redo'}</button>)}
                <button type="button" className={`fg-btn sm ${it.mark?.mark === 'cue' ? 'on' : ''}`} disabled={busy} onClick={() => { setCueFor(cueFor === it.line ? null : it.line); setCue({ lead: it.mark?.cue?.lead ?? [], after: '', tag: '' }); }}>Change cue</button>
                {it.mark ? <button type="button" className="fg-btn sm ghost" disabled={busy} onClick={() => mark(it.line, 'clear')}>Clear</button> : null}
                {it.mark ? <span className="dcr-hint">{it.mark.mark}{it.mark.cue ? ` [${[...it.mark.cue.lead, ...it.mark.cue.inserts.map((x) => `${x.tag} after "${x.after}"`)].join('] [')}]` : ''} · {it.mark.by}</span> : null}
              </div>
              {cueFor === it.line ? (
                <div className="wr-cue">
                  <span className="fg-label">Delivery cue (tags only; the words stay exactly as written)</span>
                  <div className="wr-chips">{TAGS.map((t) => <button key={t} type="button" className={`wr-chip ${cue.lead.includes(t) ? 'on' : ''}`} aria-pressed={cue.lead.includes(t)}
                    onClick={() => setCue((c) => ({ ...c, lead: c.lead.includes(t) ? c.lead.filter((x) => x !== t) : [...c.lead, t].slice(-2) }))}>{t}</button>)}</div>
                  <label className="wr-cuein"><span className="fg-label">Optional: a tag after the writer&rsquo;s exact words</span>
                    <select value={cue.after} onChange={(e) => setCue((c) => ({ ...c, after: e.target.value }))}>
                      <option value="">(none)</option>
                      {[...new Set(it.text.split(/(?<=[,.;:!?—])\s+/).map((s) => s.trim()).filter((s) => s && it.text.split(s).length === 2))].slice(0, 8).map((s) => <option key={s} value={s}>after &ldquo;{s.slice(-40)}&rdquo;</option>)}
                    </select>
                    <select value={cue.tag} onChange={(e) => setCue((c) => ({ ...c, tag: e.target.value }))} disabled={!cue.after}><option value="">tag…</option>{TAGS.map((t) => <option key={t}>{t}</option>)}</select>
                  </label>
                  <button type="button" className="fg-btn sm primary" disabled={busy || (!cue.lead.length && !(cue.after && cue.tag))}
                    onClick={() => mark(it.line, 'cue', { lead: cue.lead, inserts: cue.after && cue.tag ? [{ after: cue.after, tag: cue.tag }] : [] })}>Save cue</button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      ) : <p className="fg-pad">{folded ? 'Nothing here needs a decision; only warnings are left (folded above).' : 'Nothing flagged for a listen. Reviewer flags, open-engine lines and retakes land here.'}</p>}
      <div className="fg-line wr-actions">
        {ear.fixRequest && ear.fixRequest.status !== 'done' ? <span className="fg-lamp" data-s="building"><i aria-hidden />Fix {ear.fixRequest.status} · {ear.fixRequest.rows} row(s) · up to {ear.fixRequest.estimate.credits_worst} credits · {ear.fixRequest.by}</span> : null}
        {!plan ? <button type="button" className="fg-btn" disabled={busy || !fixable} onClick={review}>Run fixes…</button> : (
          <div className="wr-plan">
            <b>Fix plan: {plan.estimate.rows} row(s): {plan.rows.slice(0, 12).join(', ')}{plan.rows.length > 12 ? '…' : ''}</b>
            <span>Estimate: {plan.estimate.generations} generation(s), {plan.estimate.credits} credits (${plan.estimate.usd.toFixed(2)}); worst case with the one ASR retry each: {plan.estimate.generations_worst} generations, {plan.estimate.credits_worst} credits (${plan.estimate.usd_worst.toFixed(2)}). Same voice, new seed; words never change.</span>
            {plan.queueable ? <span className="wr-planbtns"><button type="button" className="fg-btn primary" disabled={busy} onClick={runFixes}>Confirm: queue the fix</button><button type="button" className="fg-btn ghost" onClick={() => setPlan(null)}>Cancel</button></span>
              : <span className="dcr-hint">Access-list room (no job): run it from the engine folder: <code>{plan.local}</code></span>}
          </div>
        )}
        {msg ? <span role="status" className="dcr-hint">{msg}</span> : null}
      </div>
    </section>
  );
}
