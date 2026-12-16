'use client';
// Capture room controls: change the board where you read it. Steps tick off, status, dates, blocker and "next" edit in
// place on the selected readiness card; deadlines, new items and "log something done" sit in a quick-add bar. Every
// change goes through /api/console/capture/edit (the same engine Helix uses by voice), shows "Done · Undo" for ten
// minutes, and is listed with who made it. Helix changes refresh the room through the genovus:capture-changed event.
import { useState } from 'react';
import type { Readiness, ReadyState } from '@/lib/capture';

export type EditResult = { ok: boolean; error?: string; choices?: string[]; done?: string; change?: string };
export type Edit = (args: Record<string, unknown>) => Promise<EditResult>;

const STATUS: [ReadyState, string][] = [['active', 'In progress'], ['blocked', 'Blocked'], ['next', 'Next'], ['submitted', 'Submitted'], ['done', 'Done'], ['later', 'Later'], ['dropped', 'Dropped']];

export function newEditId() { return `ui-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`; }

/** The editable body of a selected readiness card. */
export function ReadinessEditor({ item, edit, busy }: { item: Readiness; edit: Edit; busy: boolean }) {
  const [blocker, setBlocker] = useState(item.blocker ?? '');
  const [next, setNext] = useState(item.next ?? '');
  const [note, setNote] = useState(item.now ?? '');
  const [step, setStep] = useState('');
  const [mine, setMine] = useState(false);
  const [start, setStart] = useState(item.start);
  const [end, setEnd] = useState(item.end);
  const steps = item.steps ?? [];
  const open = steps.filter((s) => !s.done).length;
  return (
    <div className="ce" data-busy={busy ? '1' : '0'}>
      {steps.length ? (
        <>
          <div className="ce-h"><span className="fg-label">Steps</span><span className="ce-sub">{steps.length - open} of {steps.length} done · tap to tick off or reopen</span></div>
          <ul className="ce-steps">
            {steps.map((s, i) => (
              <li key={`${i}-${s.t}`} data-done={s.done ? '1' : '0'}>
                <button type="button" className="ce-tick" disabled={busy} aria-pressed={!!s.done} aria-label={s.done ? `Reopen: ${s.t}` : `Mark done: ${s.t}`}
                  onClick={() => edit({ action: s.done ? 'step_open' : 'step_done', item: item.id, step: `${item.id} ${i + 1}` })}>{s.done ? '✓' : ''}</button>
                <span className="ce-t">{s.t}{s.who === 'operator' ? <em>you</em> : null}</span>
                {s.done ? <small>{new Date(`${s.done}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</small> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <form className="ce-add" onSubmit={async (e) => { e.preventDefault(); if (!step.trim()) return; const r = await edit({ action: 'add_step', item: item.id, text: step, ...(mine ? { who: 'operator' } : {}) }); if (r.ok) { setStep(''); setMine(false); } }}>
        <input value={step} onChange={(e) => setStep(e.target.value)} placeholder="Add a step…" aria-label="New step" maxLength={200} />
        <label className="ce-chk"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> mine</label>
        <button className="fg-btn sm" disabled={busy || !step.trim()}>Add</button>
      </form>

      <div className="ce-grid">
        <label><span className="fg-label">Status</span>
          <select value={item.state} disabled={busy} onChange={(e) => edit({ action: 'set_status', item: item.id, status: e.target.value === 'active' ? 'in progress' : e.target.value })}>
            {STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label><span className="fg-label">Start</span><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label><span className="fg-label">Finish</span><input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        <button type="button" className="fg-btn sm ce-save" disabled={busy || !start || !end || (start === item.start && end === item.end)} onClick={() => edit({ action: 'set_dates', item: item.id, start, end })}>Save dates</button>
      </div>

      <Field label="Blocker" value={blocker} set={setBlocker} busy={busy} placeholder="What is it waiting on?"
        save={() => edit({ action: 'set_blocker', item: item.id, text: blocker })} dirty={blocker.trim() !== (item.blocker ?? '') && !!blocker.trim()}
        extra={item.blocker || item.state === 'blocked' ? <button type="button" className="fg-btn sm" disabled={busy} onClick={async () => { const r = await edit({ action: 'clear_blocker', item: item.id }); if (r.ok) setBlocker(''); }}>Unblock</button> : null} />
      <Field label="Next" value={next} set={setNext} busy={busy} placeholder="The very next move" save={() => edit({ action: 'set_next', item: item.id, text: next })} dirty={next.trim() !== (item.next ?? '') && !!next.trim()} />
      <Field label="Status note" value={note} set={setNote} busy={busy} placeholder="Where it stands, in a sentence" save={() => edit({ action: 'set_note', item: item.id, text: note })} dirty={note.trim() !== (item.now ?? '') && !!note.trim()} />
    </div>
  );
}

function Field({ label, value, set, save, dirty, busy, placeholder, extra }: { label: string; value: string; set: (v: string) => void; save: () => void; dirty: boolean; busy: boolean; placeholder: string; extra?: React.ReactNode }) {
  return (
    <form className="ce-field" onSubmit={(e) => { e.preventDefault(); if (dirty) save(); }}>
      <span className="fg-label">{label}</span>
      <input value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} aria-label={label} maxLength={300} />
      <button className="fg-btn sm" disabled={busy || !dirty}>Save</button>
      {extra}
    </form>
  );
}

/** Quick add: a deadline on the calendar, a new readiness item, or something finished for the log. */
export function QuickAdd({ edit, busy, today }: { edit: Edit; busy: boolean; today: string }) {
  const [kind, setKind] = useState<'date' | 'bid' | 'item' | 'lead' | 'log'>('date');
  const [market, setMarket] = useState('Film & TV');
  const [buyer, setBuyer] = useState('');
  const [link, setLink] = useState('');
  const [text, setText] = useState('');
  const [date, setDate] = useState('');
  const [end, setEnd] = useState('');
  const [mk, setMk] = useState<'deadline' | 'target' | 'event'>('deadline');
  const ready = text.trim() && (kind === 'log' || (kind === 'date' || kind === 'bid' ? date : end));
  const MARKETS = ['Film & TV', 'Corporate supplier program', 'Small business', 'Nonprofit & private institutions'];
  const go = async () => {
    const args = kind === 'bid' ? { action: 'add_bid', text, date, buyer, ...(link ? { link } : {}) } : kind === 'date' ? { action: 'add_date', text, date, kind: mk } : kind === 'item' ? { action: 'add_item', text, start: date || today, end, status: 'next' } : kind === 'lead' ? { action: 'add_item', text, start: today, end, status: 'next', lane: 'commercial', market, ...(buyer ? { buyer } : {}), ...(link ? { link } : {}) } : { action: 'log', text, ...(date ? { date } : {}) };
    const r = await edit(args);
    if (r.ok) { setText(''); setDate(''); setEnd(''); setBuyer(''); setLink(''); }
  };
  return (
    <form className="ce-quick" onSubmit={(e) => { e.preventDefault(); if (ready) void go(); }} data-helix-item="Capture · quick add">
      <div className="ce-seg" role="tablist" aria-label="What to add">
        {([['date', 'Deadline'], ['bid', 'Open bid'], ['item', 'Readiness item'], ['lead', 'Commercial lead'], ['log', 'Log done']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}>{l}</button>)}
      </div>
      <input className="ce-q-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={200} aria-label="Title"
        placeholder={kind === 'bid' ? 'Solicitation title, e.g. County website redesign RFP' : kind === 'date' ? 'e.g. Schools vendor form due' : kind === 'item' ? 'e.g. Georgia annual registration' : kind === 'lead' ? 'e.g. Training videos for a hospital system' : 'e.g. Called SBA about VetCert'} />
      {kind === 'bid' ? (
        <>
          <input value={buyer} onChange={(e) => setBuyer(e.target.value)} maxLength={120} aria-label="Buyer" placeholder="Buyer" style={{ flex: '0 1 180px' }} />
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Responses due" title="Responses due" />
          <input value={link} onChange={(e) => setLink(e.target.value)} maxLength={400} aria-label="Link" placeholder="https://… (optional)" style={{ flex: '0 1 200px' }} />
        </>
      ) : kind === 'date' ? (
        <>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
          <select value={mk} onChange={(e) => setMk(e.target.value as typeof mk)} aria-label="Kind"><option value="deadline">Deadline</option><option value="target">Target</option><option value="event">Event</option></select>
        </>
      ) : kind === 'item' ? (
        <>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Start" title="Start (today if empty)" />
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} aria-label="Finish by" title="Finish by" />
        </>
      ) : kind === 'lead' ? (
        <>
          <select value={market} onChange={(e) => setMarket(e.target.value)} aria-label="Market">{MARKETS.map((m) => <option key={m}>{m}</option>)}</select>
          <input value={buyer} onChange={(e) => setBuyer(e.target.value)} maxLength={120} aria-label="Buyer" placeholder="Company" style={{ flex: '0 1 160px' }} />
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} aria-label="Follow up by" title="Follow up by" />
          <input value={link} onChange={(e) => setLink(e.target.value)} maxLength={400} aria-label="Link" placeholder="https://… (optional)" style={{ flex: '0 1 180px' }} />
        </>
      ) : <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Done on" title="Done on (today if empty)" />}
      <button className="fg-btn sm primary" disabled={busy || !ready}>Add</button>
      <span className="ce-hint">or tell Helix: “mark the SAM letter upload done”, “add a deadline Jan 10 for the schools form”, “pass on the Asthma calculator”, “we’re bidding the county website RFP”</span>
    </form>
  );
}
