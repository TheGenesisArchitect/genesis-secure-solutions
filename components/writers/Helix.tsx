'use client';
// Helix in the Writer's Room, the same panel on the shelf, the upload page and in a room. The opening line comes from
// the server and is always true; answers come from /api/writers/helix. Helix proposes, the person taps: play a scene,
// or save a note. The conversation follows the person from page to page.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { HelixTurn, Surface } from '@/lib/writers-helix';

type SaveNote = (n: { text: string; scene: number | null }) => Promise<{ ok: true } | { ok: false; error: string }>;

function NoteOffer({ n, save }: { n: { text: string; scene: number | null }; save: SaveNote }) {
  const [s, setS] = useState<'idle' | 'busy' | 'saved'>('idle');
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState(n.text);
  const id = useId();
  if (s === 'saved') return <p className="wr-done-note" role="status">✓ Note saved{n.scene !== null ? ` on scene ${n.scene}` : ''}</p>;
  return (
    <div className="wr-hx-note">
      <label htmlFor={id}>Suggested note{n.scene !== null ? ` · scene ${n.scene}` : ''}</label>
      <textarea id={id} value={text} rows={3} maxLength={1000} onChange={(e) => setText(e.target.value)} />
      <button type="button" className="wr-btn small" disabled={s === 'busy' || !text.trim()} aria-busy={s === 'busy'} onClick={async () => {
        setS('busy'); setErr(null);
        const r = await save({ text, scene: n.scene });
        if (r.ok) setS('saved'); else { setS('idle'); setErr(r.error); }
      }}>{s === 'busy' ? 'Saving…' : 'Save this note'}</button>
      {err ? <p className="wr-err" role="alert">{err}</p> : null}
    </div>
  );
}

export function Helix({ surface, roomId = null, line, suggest, saveNote }: { surface: Surface; roomId?: string | null; line: string; suggest: string[]; saveNote?: SaveNote }) {
  const [turns, setTurns] = useState<HelixTurn[]>([]);
  const [fresh, setFresh] = useState<Set<string>>(new Set());      // offers show only on answers from this visit
  const [earlier, setEarlier] = useState(false);
  const [q, setQ] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    let live = true;
    fetch('/api/writers/helix', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j: { turns?: HelixTurn[] } | null) => {
      if (live && Array.isArray(j?.turns)) setTurns((now) => [...j.turns!.filter((t) => !now.some((n) => n.id === t.id)), ...now]);
    }).catch(() => { /* the panel still works without the earlier conversation */ });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!asking) return;
    setSecs(0);
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [asking]);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [turns, asking, earlier]);

  async function ask(text: string) {
    const question = text.trim();
    if (!question || asking) return;
    setAsking(question); setErr(null); setQ('');
    try {
      const res = await fetch('/api/writers/helix', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface, roomId, question }) });
      const j = (await res.json().catch(() => ({}))) as { turn?: HelixTurn; error?: string };
      if (res.ok && j.turn) { const t = j.turn; setTurns((x) => [...x, t]); setFresh((s) => new Set(s).add(t.id)); }
      else { setErr(j.error ?? 'Helix couldn’t answer just now. Please ask again.'); setQ(question); }
    } catch { setErr('We couldn’t reach Helix. Check your connection and ask again.'); setQ(question); }
    setAsking(null);
  }
  const old = turns.filter((t) => !fresh.has(t.id));
  const shown = earlier ? turns : turns.filter((t) => fresh.has(t.id));

  return (
    <section className="wr-card warm wr-helix" aria-labelledby={`${id}-h`}>
      <div className="wr-hx-head"><img src="/brand/genovus/genovus-egg.svg" alt="" width={28} height={34} /><h2 id={`${id}-h`}>Helix</h2></div>
      <p className="wr-hx-say">{line}</p>
      {old.length && !earlier ? <button type="button" className="wr-hx-link" onClick={() => setEarlier(true)}>Show our earlier conversation ({old.length})</button> : null}
      {shown.length || asking ? (
        <div className="wr-hx-log" ref={log} role="log" aria-label="Conversation with Helix" tabIndex={0}>
          {shown.map((t) => (
            <div key={t.id} className="wr-hx-turn">
              <p className="wr-hx-me">{t.q}</p>
              <p className="wr-hx-say">{t.a.text}</p>
              {t.a.checkQuote ? <p className="wr-hx-flag">I couldn’t match a quote here to your pages. Check it against the script.</p> : null}
              {surface === 'room' && t.roomId === roomId && t.a.scene !== null ? (
                <button type="button" className="wr-btn small" onClick={() => {
                  window.dispatchEvent(new CustomEvent('wr:seek', { detail: { scene: t.a.scene, play: true } }));
                  document.getElementById('listen')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}>▶ Play scene {t.a.scene}</button>
              ) : null}
              {saveNote && fresh.has(t.id) && t.a.note ? <NoteOffer n={t.a.note} save={saveNote} /> : null}
            </div>
          ))}
          {asking ? <div className="wr-hx-turn"><p className="wr-hx-me">{asking}</p><p className="wr-hx-wait" role="status">{surface === 'room' && secs < 60 ? 'Reading your pages' : 'Thinking it through'}… <span aria-hidden="true">{secs}s</span></p></div> : null}
        </div>
      ) : null}
      {!shown.length && !asking ? <div className="wr-hx-sugg">{suggest.map((s) => <button key={s} type="button" className="wr-btn ghost small" onClick={() => void ask(s)}>{s}</button>)}</div> : null}
      <form className="wr-hx-ask" onSubmit={(e: FormEvent) => { e.preventDefault(); void ask(q); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={1000} placeholder="Ask Helix" aria-label="Ask Helix" />
        <button type="submit" className="wr-btn primary small" disabled={!!asking || !q.trim()}>Ask</button>
      </form>
      {err ? <p className="wr-err" role="alert">{err}</p> : null}
    </section>
  );
}
