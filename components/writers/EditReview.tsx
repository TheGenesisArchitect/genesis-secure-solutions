'use client';
// A book's first edit, in the room: the story choices only the writer can make, the line notes to accept or decline,
// the continuity sheet, and what we need before recording. Every answer is saved through the room's own decisions
// (confirm_correction, keyed by the item's line number), so the studio sees them where it sees script answers.
// The manuscript itself is never changed here. Reviewers can read; only the writer (and staff) can answer.
import { useId, useState } from 'react';
import type { RoomManifest } from '@/lib/writers';
import { filedAs, type BookEdit } from '@/lib/writers-core';
import { answerMeaning } from '@/lib/writers-questions';
import { useRoom } from './RoomState';

const NOTE_MAX = 440;                 // the server keeps 500 characters, less the option label
type Choice = BookEdit['choices'][number];
type Item = BookEdit['notes'][number];

function useAnswer(line: number) {
  const { state, send } = useRoom();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save(decision: 'ok' | 'change', note?: string) {
    setBusy(true); setErr(null);
    const r = await send({ action: 'confirm_correction', line, decision, note: note?.trim() || undefined });
    setBusy(false);
    if (!r.ok) setErr(r.error);
    return r.ok;
  }
  return { saved: state.corrections[line], busy, err, save };
}

function ChoiceCard({ c, k, canAnswer }: { c: Choice; k: number; canAnswer: boolean }) {
  const { saved, busy, err, save } = useAnswer(c.line);
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const [pick, setPick] = useState<string>('');
  const [note, setNote] = useState('');
  const open = canAnswer && (!saved || editing);
  return (
    <li className={'wr-ed-choice' + (saved ? ' done' : '')}>
      <p className="wr-ed-n">Choice {k} <span>{c.pages}</span></p>
      <h3 id={`${uid}-h`}>{c.title}</h3>
      <p className="wr-ed-why">{c.issue}</p>
      {c.compare ? (
        <div className="wr-ed-scroll" tabIndex={0} role="region" aria-label={`${c.title}: side by side`}>
          <table className="wr-ed-table compare">
            <thead><tr>{c.compare.head.map((h, i) => <th key={i} scope="col">{h || <span className="sr-only">Moment</span>}</th>)}</tr></thead>
            <tbody>{c.compare.rows.map((r, i) => <tr key={i}>{r.map((x, j) => (j ? <td key={j}>{x}</td> : <th key={j} scope="row">{x}</th>))}</tr>)}</tbody>
          </table>
        </div>
      ) : null}
      <div role="radiogroup" aria-labelledby={`${uid}-h`} className="wr-ed-opts">
        {[...c.options, { key: 'Mine', text: 'Something else. I’ll tell you below.' }].map((o) => (
          <label key={o.key} className={'wr-ed-opt' + (pick === o.key ? ' on' : '')}>
            <input type="radio" name={uid} value={o.key} disabled={!open || busy} checked={pick === o.key} onChange={() => setPick(o.key)} />
            <span>{o.key !== 'Mine' ? <b>{o.key}. </b> : null}{o.text}{c.recommended === o.key ? <em className="wr-ed-rec">We’d choose this</em> : null}</span>
          </label>
        ))}
      </div>
      {c.after ? <p className="wr-ed-after">{c.after}</p> : null}
      {saved && !editing ? (
        <div className="wr-ed-row">
          <span className="wr-done-note" role="status">✓ Saved{saved.note ? `: ${saved.note}` : ''}</span>
          {canAnswer ? <button type="button" className="wr-btn ghost small" onClick={() => {
            const mm = /^(?:Option ([A-Z])|(My own))\.?\s*([\s\S]*)$/.exec(saved.note ?? '');
            setPick(mm?.[1] ?? (mm?.[2] ? 'Mine' : '')); setNote(mm?.[3] ?? ''); setEditing(true);
          }}>Change my answer</button> : null}
        </div>
      ) : null}
      {open ? (
        <>
          <label className="wr-ed-label" htmlFor={`${uid}-t`}>Your thoughts {pick === 'Mine' ? '' : '(optional)'}</label>
          <textarea id={`${uid}-t`} rows={2} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="wr-ed-row">
            <button type="button" className="wr-btn primary small" disabled={busy || !pick || (pick === 'Mine' && !note.trim())} aria-busy={busy}
              onClick={async () => { if (await save(pick === 'Mine' ? 'change' : 'ok', `${pick === 'Mine' ? 'My own' : `Option ${pick}`}. ${note.trim()}`)) setEditing(false); }}>
              {busy ? 'Saving…' : 'Save my choice'}
            </button>
            {editing ? <button type="button" className="wr-btn ghost small" disabled={busy} onClick={() => setEditing(false)}>Cancel</button> : null}
          </div>
        </>
      ) : null}
      {err ? <p className="wr-err" role="alert">{err}</p> : null}
    </li>
  );
}

function NoteCard({ x, canAnswer }: { x: Item; canAnswer: boolean }) {
  const { saved, busy, err, save } = useAnswer(x.line);
  const uid = useId();
  const [mode, setMode] = useState<'idle' | 'ask' | 'write'>('idle');
  const [note, setNote] = useState('');
  return (
    <li className={'wr-ed-note' + (saved ? ' done' : '')}>
      <p className="wr-ed-n">{x.id} <span>p. {x.pages}</span>{x.inDraft ? <span className="indraft">In the working draft</span> : null}</p>
      <h3>{x.topic}</h3>
      <p>{x.issue}</p>
      <p className="wr-ed-try"><b>Our suggestion</b>{x.proposal}</p>
      {saved && mode === 'idle' ? (
        <div className="wr-ed-row">
          <span className="wr-done-note" role="status">{!canAnswer ? '✓ Answered by the writer' : saved.decision === 'ok' ? '✓ Yes, use it' : `✓ Your way${saved.note ? `: ${saved.note}` : ': leave it as written'}`}</span>
          {canAnswer ? <button type="button" className="wr-btn ghost small" onClick={() => { setNote(saved.note ?? ''); setMode('ask'); }}>Change</button> : null}
        </div>
      ) : canAnswer && mode !== 'write' ? (
        <div className="wr-ed-row">
          {x.either
            ? <button type="button" className="wr-btn small" disabled={busy} aria-label={`${x.id}: tell us which you prefer`} onClick={() => setMode('write')}>Tell us which</button>
            : <button type="button" className="wr-btn small" disabled={busy} aria-label={`${x.id}: yes, use this suggestion`} onClick={async () => { if (await save('ok')) setMode('idle'); }}>Yes, use this</button>}
          <button type="button" className="wr-btn ghost small" disabled={busy} aria-label={`${x.id}: leave it as written`} onClick={async () => { if (await save('change')) setMode('idle'); }}>Leave it as written</button>
          {x.either ? null : <button type="button" className="wr-btn ghost small" disabled={busy} aria-label={`${x.id}: I have another idea`} onClick={() => setMode('write')}>Another idea</button>}
        </div>
      ) : canAnswer ? (
        <>
          <label className="wr-ed-label" htmlFor={`${uid}-t`}>Your version, or what you’d like</label>
          <textarea id={`${uid}-t`} rows={2} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="wr-ed-row">
            <button type="button" className="wr-btn primary small" disabled={busy || !note.trim()} aria-busy={busy} onClick={async () => { if (await save('change', note)) setMode('idle'); }}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" className="wr-btn ghost small" disabled={busy} onClick={() => setMode('idle')}>Cancel</button>
          </div>
        </>
      ) : null}
      {err ? <p className="wr-err" role="alert">{err}</p> : null}
    </li>
  );
}

function AskCard({ x, canAnswer }: { x: BookEdit['asks'][number]; canAnswer: boolean }) {
  const { saved, busy, err, save } = useAnswer(x.line);
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  return (
    <li className={'wr-ed-note' + (saved ? ' done' : '')}>
      <h3 id={`${uid}-h`}>{x.q}</h3>
      {x.help ? <p>{x.help}</p> : null}
      {saved && !editing ? (
        <div className="wr-ed-row"><span className="wr-done-note" role="status">✓ {saved.note ?? 'Saved'}</span>
          {canAnswer ? <button type="button" className="wr-btn ghost small" onClick={() => { setNote(saved.note ?? ''); setEditing(true); }}>Change</button> : null}</div>
      ) : canAnswer ? (
        <>
          <textarea aria-labelledby={`${uid}-h`} rows={2} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="wr-ed-row"><button type="button" className="wr-btn primary small" disabled={busy || !note.trim()} aria-busy={busy} onClick={async () => { if (await save('ok', note)) setEditing(false); }}>{busy ? 'Saving…' : 'Save'}</button></div>
        </>
      ) : null}
      {err ? <p className="wr-err" role="alert">{err}</p> : null}
    </li>
  );
}

const FILTERS = [['all', 'All'], ['fix', 'Slips to fix'], ['ask', 'Questions'], ['style', 'Style']] as const;

export function EditReview({ m, canAnswer }: { m: RoomManifest; canAnswer: boolean }) {
  const e = m.edit!;
  const { state, known } = useRoom();
  const [f, setF] = useState<(typeof FILTERS)[number][0]>('all');
  const count = (xs: { line: number }[]) => xs.filter((x) => state.corrections[x.line]).length;
  const notes = e.notes.filter((x) => (f === 'all' || x.kind === f) && !state.corrections[x.line]);
  const openNotes = e.notes.filter((x) => !state.corrections[x.line]);
  const choices = e.choices.map((c, i) => ({ c, k: i + 1 })).filter(({ c }) => !state.corrections[c.line]);
  const asks = e.asks.filter((x) => !state.corrections[x.line]);
  const total = e.choices.length + e.notes.length + e.asks.length;
  const done = count(e.choices) + count(e.notes) + count(e.asks);
  return (
    <>
      {canAnswer ? (
        <div className="wr-ed-prog" role="group" aria-label="Your progress">
          <span><b>{known ? done : 0}</b> of {total} answered</span>
          <span className="track" aria-hidden="true"><i style={{ width: `${known ? Math.round((done / total) * 100) : 0}%` }} /></span>
          <span className="wr-muted" role="status">{done === total ? 'Nothing left for you to do.' : done ? `${total - done} left. Answered items are filed at the bottom.` : 'Saves as you go. Come back any time.'}</span>
        </div>
      ) : null}

      {choices.length ? <section className="wr-card warm" id="wr-choices" aria-labelledby="wr-choices-h">
        <div className="wr-head"><h2 id="wr-choices-h">Start here: {choices.length} {choices.length === 1 ? 'choice' : 'choices'} only you can make</h2></div>
        <p className="wr-soft" style={{ margin: 0 }}>These shape the story, so nothing moves until you say so. We’ve marked what we’d do and why.</p>
        <ol className="wr-ed-list">{choices.map(({ c, k }) => <ChoiceCard key={c.line} c={c} k={k} canAnswer={canAnswer} />)}</ol>
      </section> : null}

      {openNotes.length ? <section className="wr-card" id="wr-notes" aria-labelledby="wr-notes-h">
        <div className="wr-head"><h2 id="wr-notes-h">{count(e.notes) ? 'Still open' : 'The line notes'}</h2><span className="wr-muted">{openNotes.length} of {e.notes.length} left</span></div>
        {count(e.notes) ? null : <p className="wr-soft" style={{ margin: 0 }}>{e.notesIntro}</p>}
        {openNotes.length > 5 ? <div className="wr-note-filter" role="group" aria-label="Show">
          {FILTERS.map(([k, l]) => <button key={k} type="button" className={`wr-bib-chip${f === k ? ' on' : ''}`} aria-pressed={f === k} onClick={() => setF(k)}>{l} {k === 'all' ? openNotes.length : openNotes.filter((x) => x.kind === k).length}</button>)}
        </div> : null}
        {notes.length ? <ol className="wr-ed-list">{notes.map((x) => <NoteCard key={x.line} x={x} canAnswer={canAnswer} />)}</ol> : <p className="wr-soft" role="status">Nothing left here.</p>}
      </section> : null}

      <section className="wr-card" id="wr-continuity" aria-labelledby="wr-continuity-h">
        <h2 id="wr-continuity-h">Continuity review</h2>
        <p className="wr-soft" style={{ margin: 0 }}>{e.continuityIntro}</p>
        {e.continuity.map((t, i) => (
          <details key={t.title} className="wr-ed-sheet" open={i === 0 && !done}>
            <summary>{t.title}</summary>
            <div className="wr-ed-scroll" tabIndex={0} role="region" aria-label={t.title}>
              <table className="wr-ed-table">
                <thead><tr>{t.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                <tbody>{t.rows.map((r, k) => <tr key={k}>{r.map((x, j) => (j ? <td key={j}>{x}</td> : <th key={j} scope="row">{x}</th>))}</tr>)}</tbody>
              </table>
            </div>
          </details>
        ))}
      </section>

      {asks.length ? (
        <section className="wr-card" id="wr-asks" aria-labelledby="wr-asks-h">
          <h2 id="wr-asks-h">Before anyone reads it aloud</h2>
          <ol className="wr-ed-list">{asks.map((x) => <AskCard key={x.line} x={x} canAnswer={canAnswer} />)}</ol>
        </section>
      ) : null}

      {done && canAnswer ? (
        <details className="wr-card wr-filed" id="wr-filed">
          <summary><h2>Filed answers</h2><span className="wr-muted">{done} done · open to look back or change one</span></summary>
          <ul>
            {[...e.choices.map((c, i) => ({ line: c.line, card: <ChoiceCard c={c} k={i + 1} canAnswer /> })), ...e.notes.map((x) => ({ line: x.line, card: <NoteCard x={x} canAnswer /> })), ...e.asks.map((x) => ({ line: x.line, card: <AskCard x={x} canAnswer /> }))].filter((x) => state.corrections[x.line]).map(({ line, card }) => {
              const a = state.corrections[line], w = answerMeaning(m, line, a), at = filedAs(e, line, a.at);
              return (
                <li key={line}>
                  <details>
                    <summary><b>{w?.topic}</b><span className={'wr-badge' + (at.did ? ' ready' : '')}>{at.tag}</span><span className="wr-soft">{at.did ?? w?.means}</span></summary>
                    <ul className="wr-ed-list">{card}</ul>
                  </details>
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}
    </>
  );
}
