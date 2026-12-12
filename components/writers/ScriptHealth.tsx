'use client';
// Script health: every fix made so the read plays right. Fixes the writer should confirm come first, with
// "Looks right" / "Change it" (+ note); the rest read "Fixed for the read". The writer's file is never changed.
import { useState } from 'react';
import type { RoomManifest } from '@/lib/writers';
import { useRoom } from './RoomState';

type Fix = RoomManifest['corrections'][number];

function ConfirmControls({ fix }: { fix: Fix }) {
  const { state, send } = useRoom();
  const recorded = state.corrections[fix.line];
  const [mode, setMode] = useState<'idle' | 'note'>('idle');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const noteId = `wr-note-${fix.line}`;

  async function decide(decision: 'ok' | 'change') {
    setBusy(true); setErr(null);
    const r = await send({ action: 'confirm_correction', line: fix.line, decision, note: decision === 'change' ? note.trim() || undefined : undefined });
    setBusy(false);
    if (!r.ok) setErr(r.error);
    else setMode('idle');
  }

  if (recorded && mode === 'idle') {
    return (
      <div className="row" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <span className="wr-done-note" role="status">
          {recorded.decision === 'ok' ? '✓ You confirmed this reads right' : '✓ Change requested, the studio will fix the read'}
        </span>
        {recorded.decision === 'change' && recorded.note ? <span className="wr-soft" style={{ fontSize: 14 }}>&ldquo;{recorded.note}&rdquo;</span> : null}
        <button type="button" className="wr-btn ghost small" onClick={() => { setNote(recorded.note ?? ''); setMode('note'); }}>Edit</button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {mode === 'note' ? (
        <label htmlFor={noteId}>
          What should it say? (optional)
          <textarea id={noteId} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Tell us how the line should read." />
        </label>
      ) : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" className="wr-btn small primary" onClick={() => decide('ok')} disabled={busy}>Looks right</button>
        {mode === 'note' ? (
          <>
            <button type="button" className="wr-btn small" onClick={() => decide('change')} disabled={busy}>Send the change</button>
            <button type="button" className="wr-btn small ghost" onClick={() => setMode('idle')} disabled={busy}>Cancel</button>
          </>
        ) : (
          <button type="button" className="wr-btn small" onClick={() => setMode('note')} disabled={busy} aria-controls={noteId}>Change it</button>
        )}
      </div>
      {err ? <p className="wr-err" role="alert">{err}</p> : null}
    </div>
  );
}

export function ScriptHealth({ m }: { m: RoomManifest }) {
  const { state, known } = useRoom();
  if (!m.corrections.length) return null;
  const sorted = [...m.corrections].sort((a, b) => Number(b.writer_to_confirm) - Number(a.writer_to_confirm) || a.line - b.line);
  const toConfirm = m.corrections.filter((c) => c.writer_to_confirm);
  const open = known ? toConfirm.filter((c) => !state.corrections[c.line]).length : null;
  const sceneTitle = new Map(m.scenes.map((s) => [s.n, s.title]));

  return (
    <section className="wr-card" aria-labelledby="wr-health">
      <div className="wr-head">
        <h2 id="wr-health">
          Script health · {m.corrections.length} {m.corrections.length === 1 ? 'fix' : 'fixes'} for the read
          {toConfirm.length ? ` · ${open ?? toConfirm.length} ${open === null ? 'to confirm' : open === 1 ? 'needs your eye' : 'need your eye'}` : ''}
        </h2>
      </div>
      <p className="wr-soft" style={{ margin: 0 }}>Your script file is never changed. These are fixes we made so the read plays the way you wrote it.</p>
      <ul className="wr-fixes">
        {sorted.map((c) => (
          <li key={`${c.line}-${c.scene}`} className={'wr-fix' + (c.writer_to_confirm ? ' confirm' : '')}>
            <div className="line">
              <span>line {c.line}</span>
              <span>scene {c.scene}{sceneTitle.get(c.scene) ? ` · ${sceneTitle.get(c.scene)}` : ''}</span>
              {c.who.length ? <span>{c.who.join(', ')}</span> : null}
              <span className={'tag' + (c.writer_to_confirm ? '' : ' fixed')}>{c.writer_to_confirm ? 'Needs your eye' : 'Fixed for the read'}</span>
            </div>
            <div>
              <span className="sr">Script says: </span><div className="was">{c.script}</div>
              <span className="sr">Read as: </span><div className="now">→ {c.read_as}</div>
            </div>
            {c.why ? <div className="why">{c.why}</div> : null}
            {c.writer_to_confirm ? <ConfirmControls fix={c} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
