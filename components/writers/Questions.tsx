'use client';
// "Questions for you": the first thing in a room when we need something from the writer. Each answer saves on its own
// and goes straight to the team's work queue. When nothing is open the card is gone; past answers are filed below.
import { useState } from 'react';
import type { WriterQuestion } from '@/lib/writers-questions';

export function Questions({ roomId, initial, staff }: { roomId: string; initial: WriterQuestion[]; staff: boolean }) {
  const [items, setItems] = useState(initial);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<{ id: string; t: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const open = items.filter((x) => !x.answeredAt);
  if (!items.length) return null;

  async function save(e: React.FormEvent, id: string) {
    e.preventDefault();
    setBusy(id); setErr(null);
    try {
      const res = await fetch('/api/writers/questions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roomId, action: 'answer', id, answer: draft[id] ?? '' }) });
      const j = (await res.json().catch(() => ({}))) as { questions?: WriterQuestion[]; error?: string };
      if (res.ok && j.questions) { setItems(j.questions); setSaved(true); } else setErr({ id, t: j.error ?? 'That did not save. Please try again.' });
    } catch { setErr({ id, t: 'We could not reach the room. Your words are still here; please try again.' }); }
    setBusy(null);
  }
  // nothing waiting: the desk stays clear (past answers are filed at the foot of the room, PastQuestions)
  if (!open.length && !saved) return null;
  return (
    <section id="wr-questions" className="wr-card warm wr-q" aria-labelledby="wr-q-h">
      <div role="status">
        <h2 id="wr-q-h">{open.length ? `${open.length} ${open.length === 1 ? 'question' : 'questions'} for you` : 'That’s everything. Thank you.'}</h2>
        <p className="wr-soft" style={{ margin: '6px 0 0' }}>{open.length ? 'Your answer saves here and goes straight to our team.' : 'Your answers are with our team and we’re moving on them.'}</p>
      </div>
      {open.length ? (
        <ol>
          {open.map((x) => (
            <li key={x.id}>
              <form onSubmit={(e) => save(e, x.id)} style={{ display: 'contents' }}>
                <label htmlFor={`wr-q-${x.id}`}>{x.q}</label>
                {x.help ? <p id={`wr-q-${x.id}-h`} className="wr-soft" style={{ margin: 0 }}>{x.help}</p> : null}
                <textarea id={`wr-q-${x.id}`} maxLength={1000} aria-describedby={x.help ? `wr-q-${x.id}-h` : undefined} value={draft[x.id] ?? ''} onChange={(e) => setDraft({ ...draft, [x.id]: e.target.value })} />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                  <button type="submit" className="wr-btn primary small" disabled={busy !== null || !(draft[x.id] ?? '').trim()}>{busy === x.id ? 'Saving…' : 'Send answer'}</button>
                  {staff ? <span className="wr-muted">Team view: saving here records the answer for the writer.</span> : null}
                  {err?.id === x.id ? <span role="alert" style={{ color: '#ffb48a' }}>{err.t}</span> : null}
                </div>
              </form>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

/** Follow-ups already answered, filed out of the way. */
export function PastQuestions({ items }: { items: WriterQuestion[] }) {
  const done = items.filter((x) => x.answeredAt);
  return done.length ? (
    <details className="wr-card wr-filed">
      <summary><h2>Questions you’ve answered</h2><span className="wr-muted">{done.length}</span></summary>
      <ul>{done.map((x) => <li key={x.id} className="wr-filed-qa"><b>{x.q}</b><span className="wr-soft">{x.answer}</span></li>)}</ul>
    </details>
  ) : null;
}
