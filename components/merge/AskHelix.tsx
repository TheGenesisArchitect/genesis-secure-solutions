'use client';
// Ask Helix: the intelligence layer of Merge (Genovus Intelliware). Suggestion chips answer instantly from sample
// data; typed questions go to the live model, a few per visit. If live answers are off, the chips still work.
import { useEffect, useRef, useState } from 'react';
import { SUGGESTIONS, HELIX_LIMIT, type HelixMode } from '@/lib/merge-helix';

type Turn = { q: string; a: string; live?: boolean };
const COUNT = 'merge-helix-count-v1';

export function HelixMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="hx-mark">
      <path d="M7 3c0 6 10 6 10 12s-10 6-10 6M17 3c0 6-10 6-10 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="12" cy="9" r="1.4" fill="currentColor" /><circle cx="12" cy="15" r="1.4" fill="currentColor" />
    </svg>
  );
}

export function AskHelix({ mode, open, onClose }: { mode: HelixMode; open: boolean; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { const b = end.current?.parentElement; if (open && b) b.scrollTo({ top: b.scrollHeight, behavior: 'smooth' }); }, [turns, busy, open]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => input.current?.focus({ preventScroll: true }), 250);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => { clearTimeout(t); window.removeEventListener('keydown', esc); };
  }, [open, onClose]);

  function chip(s: { q: string; a: string }) {
    setNote('');
    setTurns((t) => [...t, { q: s.q, a: s.a }]);
  }
  async function ask() {
    const question = q.trim();
    if (!question || busy) return;
    const used = Number(sessionStorage.getItem(COUNT) || '0');
    if (used >= HELIX_LIMIT) { setNote('That is the live-question limit for this demo visit. The suggestions still answer instantly.'); return; }
    sessionStorage.setItem(COUNT, String(used + 1));
    setQ(''); setBusy(true); setNote('');
    try {
      const r = await fetch('/api/pilot/merge/helix', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode, question }) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; answer?: string; error?: string };
      if (j.ok && j.answer) setTurns((t) => [...t, { q: question, a: j.answer!, live: true }]);
      else { setTurns((t) => [...t, { q: question, a: j.error || 'Helix could not answer just now. Try a suggestion below.' }]); }
    } catch {
      setTurns((t) => [...t, { q: question, a: 'No connection. Try a suggestion below.' }]);
    } finally { setBusy(false); }
  }

  return (
    <div className={`hx-sheet ${open ? 'on' : ''} hx-${mode}`} role="dialog" aria-modal="false" aria-label="Ask Helix" aria-hidden={!open}>
      <div className="hx-head">
        <span className="hx-title"><HelixMark size={20} /> Ask Helix</span>
        <span className="hx-by">Intelliware by Genovus</span>
        <button className="hx-x" onClick={onClose} aria-label="Close Ask Helix" tabIndex={open ? 0 : -1}>×</button>
      </div>
      <div className="hx-body">
        {turns.length === 0 && <p className="hx-hello">{mode === 'rider' ? 'I know your commute, your matches and your savings. Ask me anything about your ride.' : 'I know every driver, trip, ticket and dollar in the pilot. Ask me what to do next.'}</p>}
        {turns.map((t, i) => (
          <div key={i} className="hx-turn">
            <div className="hx-q">{t.q}</div>
            <div className="hx-a">{t.a}{t.live && <span className="hx-live">Live answer</span>}</div>
          </div>
        ))}
        {busy && <div className="hx-turn"><div className="hx-a hx-thinking"><i /><i /><i /></div></div>}
        <div ref={end} />
      </div>
      <div className="hx-chips">{SUGGESTIONS[mode].map((s) => <button key={s.q} onClick={() => chip(s)} tabIndex={open ? 0 : -1}>{s.q}</button>)}</div>
      {note && <p className="hx-note">{note}</p>}
      <form className="hx-input" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <input ref={input} value={q} maxLength={300} onChange={(e) => setQ(e.target.value)} placeholder={mode === 'rider' ? 'Ask about your ride…' : 'Ask about the pilot…'} aria-label="Your question" tabIndex={open ? 0 : -1} />
        <button type="submit" disabled={!q.trim() || busy} aria-label="Ask" tabIndex={open ? 0 : -1}>↑</button>
      </form>
      <p className="hx-fine">Answers come from this demo&apos;s sample data. Merge doesn&apos;t save your questions.</p>
    </div>
  );
}
