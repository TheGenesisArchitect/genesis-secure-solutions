'use client';
// Sound Suite · Laboratory (GEN-SONIC-LAB-019 v1.1, mastery-first). STAFF ONLY: EnterpriseWorld mounts it only when the
// viewer is known staff and the console is NOT presenting; the API also withholds everything for ?view=present.
//   - reference cards (left): technique to study, listening prompts (pending until a human listens), credits with their
//     source, and the OFFICIAL external link opened in a new tab. No commercial media is hosted, embedded or excerpted.
//   - our original drills (right): role-labelled files, durations, cue map, recipe + provenance, status. A PENDING drill
//     is labelled PENDING and has nothing playable.
//   - one audible element at a time (starting one pauses the others), no autoplay, Space toggles the focused player.
//   - blind sets: neutral letters, a declared competency sheet (criteria 0-10, target 8; NOT CSI: no weights, no index),
//     drafts in this browser, submit once (staff admin), then the key is revealed.
import { useCallback, useEffect, useRef, useState } from 'react';
import { DEVICES, type Device, type LabBlind, type LabFile, type LabSubmission, type LabView } from '@/lib/sound-lab';

const API = '/api/console/soundlab';
const MEDIA = '/api/console/soundlab/media';
type Doc = LabView & { reveal?: Record<string, { key: unknown; mapping: Record<string, string> | null }> };
type BlindV = LabBlind & { submitted: LabSubmission | null };
type DraftLetter = { scores: Record<string, number>; notes: Record<string, string>; timecoded_notes: { at: string; note: string }[]; listened_on: Partial<Record<Device, boolean>> };
const empty = (): DraftLetter => ({ scores: {}, notes: {}, timecoded_notes: [], listened_on: {} });
const clock = (s: number | null | undefined) => (s != null && Number.isFinite(s) ? `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` : '—');
const media = (p: string) => `${MEDIA}?f=${encodeURIComponent(p)}`;
const CAT: Record<string, string> = { motif: 'Motif', instrument: 'Instrument', sound_design: 'Sound design', orchestration: 'Orchestration', picture: 'Picture' };

/** One player per file; the lab keeps a single audible element by pausing every other <audio>/<video> in the room. */
function Player({ f }: { f: LabFile }) {
  const ref = useRef<HTMLMediaElement | null>(null);
  const onPlay = () => document.querySelectorAll<HTMLMediaElement>('.lab-room audio, .lab-room video').forEach((m) => { if (m !== ref.current && !m.paused) m.pause(); });
  const onKey = (e: React.KeyboardEvent) => { if (e.key === ' ' && ref.current) { e.preventDefault(); if (ref.current.paused) ref.current.play().catch(() => {}); else ref.current.pause(); } };
  const common = { preload: 'none' as const, controls: true, onPlay, onKeyDown: onKey, src: media(f.path), 'aria-label': f.label };
  return (
    <figure className="lab-file">
      <figcaption><b>{f.label}</b> <span>{f.role} · {clock(f.duration_s)}{f.lufs != null ? ` · ${f.lufs} LUFS` : ''}</span></figcaption>
      {f.type.startsWith('video/') ? <video ref={(e) => { ref.current = e; }} playsInline {...common} /> : <audio ref={(e) => { ref.current = e; }} {...common} />}
      {f.sha256 ? <code className="lab-hash" title={f.sha256}>sha256 {f.sha256.slice(0, 12)}…</code> : null}
    </figure>
  );
}

export function SoundLab() {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch(API, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 404 ? 'no laboratory media yet' : r.status === 401 ? 'signed out' : `HTTP ${r.status}`);
      setDoc(await r.json()); setErr(null);
    } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const dkey = (set: string) => `lab.draft.${set}`;
  const [drafts, setDrafts] = useState<Record<string, Record<string, DraftLetter>>>({});
  useEffect(() => {
    const out: Record<string, Record<string, DraftLetter>> = {};
    for (const b of doc?.blind ?? []) { try { out[b.set_id] = JSON.parse(localStorage.getItem(dkey(b.set_id)) || '{}'); } catch { out[b.set_id] = {}; } }
    setDrafts(out);
  }, [doc?.blind?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const patch = (set: string, L: string, f: (x: DraftLetter) => DraftLetter) => setDrafts((all) => {
    const d = { ...(all[set] ?? {}) };
    d[L] = f({ ...empty(), ...(d[L] ?? {}) });
    localStorage.setItem(dkey(set), JSON.stringify(d));
    return { ...all, [set]: d };
  });
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const submit = async (b: BlindV) => {
    setBusy(true); setMsg(null);
    try {
      const d = drafts[b.set_id] ?? {};
      const letters = Object.fromEntries(b.letters.map((L) => [L, { ...empty(), ...(d[L] ?? {}) }]));
      const r = await fetch(`${API}?set=${encodeURIComponent(b.set_id)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ letters }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg(j.error ?? `HTTP ${r.status}`); return; }
      setDoc(j); setConfirm(null); localStorage.removeItem(dkey(b.set_id)); setMsg('Scores submitted (write-once). The key is revealed below.');
    } finally { setBusy(false); }
  };

  if (err && !doc) return <section className="lab-room fg-well fg-pad" aria-label="Laboratory"><span className="fg-label">Laboratory</span><p>{err === 'no laboratory media yet' ? 'No laboratory media published yet (genovus-sound-lab + scripts/upload-sound-lab.mjs).' : err}</p></section>;
  if (!doc) return <section className="lab-room fg-well fg-pad" aria-label="Laboratory"><span className="fg-label">Laboratory</span><p>Loading the Laboratory…</p></section>;

  const paired = new Set(doc.references.flatMap((r) => r.paired_drills));
  const unpaired = doc.drills.filter((d) => !paired.has(d.id));
  const drillCard = (id: string) => {
    const d = doc.drills.find((x) => x.id === id);
    if (!d) return <div key={id} className="lab-drill" data-status="pending"><span className="lab-badge" data-s="pending">PENDING</span> <b>{id}</b> <span className="sw-small">not built yet</span></div>;
    return (
      <article key={d.id} className="lab-drill" data-status={d.status}>
        <div className="sw-row"><span className="lab-badge" data-s={d.status}>{d.status === 'pending' ? 'PENDING' : 'Ready for blind review'}</span><span className="fg-label">{CAT[d.category] ?? d.category} · {d.version}</span></div>
        <h3>{d.title}</h3>
        <p className="lab-brief">{d.brief}</p>
        {d.status === 'pending' ? <p className="sw-small">Nothing to play on this card: it is not complete (see the brief above for what exists and what is held).</p> : d.files.map((f) => <Player key={f.path} f={f} />)}
        {d.cue_map.length ? <details><summary>Cue map ({d.cue_map.length})</summary><ol className="lab-cues">{d.cue_map.map((c, i) => <li key={i}><code>{clock(c.at_s)}</code> {c.event}</li>)}</ol></details> : null}
        <details><summary>Competency criteria (0–10, target 8 · human scores only)</summary><ul className="lab-crit">{d.criteria.map((c) => <li key={c.id}><b>{c.label}</b> <span>{c.question}</span></li>)}</ul></details>
        <p className="sw-small">Scores: {d.scores == null ? 'none yet (human blind review)' : '—'} · Recipe <code>{d.recipe_path}</code> · {d.provenance}</p>
      </article>
    );
  };

  return (
    <section className="lab-room" aria-label="Laboratory">
      <div className="sl-needs" data-n={doc.blind.filter((b) => !b.submitted).length}>
        <span className="fg-label">Laboratory · {doc.order} · private research (staff only, never presented)</span>
        <p className="sw-small">{doc.note} Generated {new Date(doc.generated_at).toLocaleString()}.</p>
      </div>

      {doc.references.map((r) => (
        <div key={r.id} className="lab-pair">
          <aside className="lab-ref" aria-label={`Reference: ${r.title}`}>
            <span className="fg-label">Reference · listen only · {r.year ?? ''}</span>
            <h3>{r.title}</h3>
            {r.title_check ? <p className="lab-warn">{r.title_check}</p> : null}
            <p className="sw-small">{r.rights}</p>
            {r.official_links.map((l) => (
              <p key={l.url}><a className="fg-btn sm" href={l.url} target="_blank" rel="noopener noreferrer">Open official source ↗</a> <span className="sw-small">{l.label}{l.verified ? '' : ' · link not yet verified'}</span></p>
            ))}
            <span className="fg-label">Techniques to study</span>
            <ul className="lab-crit">{r.techniques.map((t) => <li key={t.id}><b>{t.name}</b> <span>{t.what_to_listen_for}</span></li>)}</ul>
            <span className="fg-label">Listening prompts</span>
            <ul className="lab-crit">{r.prompts.map((p) => <li key={p.id}><span className="lab-badge" data-s="pending">{p.at ?? '—:—'} · {p.status}</span> <span>{p.prompt}</span></li>)}</ul>
            {r.credits.length ? <details><summary>Credits (with source)</summary><ul className="lab-crit">{r.credits.map((c, i) => <li key={i}><b>{c.role}</b> <span>{c.name} · {c.source_url ? <a href={c.source_url} target="_blank" rel="noopener noreferrer">{c.source_label} ↗</a> : c.source_label}</span></li>)}</ul></details> : null}
          </aside>
          <div className="lab-ours"><span className="fg-label">Genovus original · paired by technique (not by copying)</span>{r.paired_drills.map(drillCard)}</div>
        </div>
      ))}
      {unpaired.length ? <div className="lab-ours"><span className="fg-label">More drills</span>{unpaired.map((d) => drillCard(d.id))}</div> : null}

      {(doc.blind as BlindV[]).map((b) => {
        const d = drafts[b.set_id] ?? {};
        const done = b.submitted;
        const rv = doc.reveal?.[b.set_id];
        const complete = b.letters.every((L) => b.criteria.every((c) => typeof d[L]?.scores?.[c.id] === 'number'));
        return (
          <div key={b.set_id} className="sl-blind" data-done={done ? '1' : '0'}>
            <div className="sw-row"><span className="fg-label">Blind set · {b.title} · {done ? 'scored' : 'awaiting your score'}</span>
              <span className="sw-small">Matched to {b.level_match.target_I_LUFS ?? '—'} LUFS (spread {b.level_match.spread_LU ?? '—'} LU, tolerance ±{b.level_match.tolerance_LU ?? '—'} LU). Competency sheet: each criterion 0–10, target 8. Not CSI.</span></div>
            <p className="sw-small">{b.instructions}</p>
            <div className="lab-letters">{b.letters.map((L) => <Player key={L} f={{ role: 'blind letter', label: `Blind ${L}`, path: b.files[L], type: 'audio/mp4', sha256: null, bytes: null, duration_s: null, lufs: null }} />)}</div>
            {done ? (
              <div className="sl-reveal">
                <table className="sl-sheet"><thead><tr><th>Letter</th><th>Was</th>{b.criteria.map((c) => <th key={c.id}>{c.label}</th>)}</tr></thead>
                  <tbody>{b.letters.map((L) => { const x = done.letters[L]; return (
                    <tr key={L}><th>{L}</th><td><b>{rv?.mapping?.[L] ?? (rv ? 'see key below' : 'key not uploaded')}</b></td>
                      {b.criteria.map((c) => <td key={c.id} className="num" data-low={x.scores[c.id] < c.target ? '1' : '0'} title={x.notes?.[c.id] ?? ''}>{x.scores[c.id]}</td>)}</tr>
                  ); })}</tbody></table>
                <p className="sw-small">Submitted {new Date(done.submitted_at).toLocaleString()} by {done.reviewer.name} · final (write-once).{msg ? ` ${msg}` : ''}</p>
                {rv ? <details open={!rv.mapping}><summary>Key as written</summary><pre className="sl-raw">{JSON.stringify(rv.key, null, 1)}</pre></details> : null}
              </div>
            ) : (<>
              <div className="sl-form">
                {b.letters.map((L) => {
                  const x = { ...empty(), ...(d[L] ?? {}) };
                  return (
                    <fieldset key={L} className="sl-letterform"><legend><b className="sl-letter" aria-hidden>{L}</b> <span>competency sheet</span></legend>
                      {b.criteria.map((c) => (
                        <div key={c.id} className="sl-crit">
                          <label htmlFor={`lab-${b.set_id}-${L}-${c.id}`} title={c.question}>{c.label} <i>target {c.target}</i></label>
                          <input id={`lab-${b.set_id}-${L}-${c.id}`} type="number" inputMode="numeric" min={0} max={10} step={1} placeholder="0–10" value={x.scores[c.id] ?? ''}
                            onChange={(e) => { const raw = e.target.value; const n = raw === '' ? undefined : Math.max(0, Math.min(10, Math.round(Number(raw)))); patch(b.set_id, L, (y) => { const s = { ...y.scores }; if (n == null || !Number.isFinite(n)) delete s[c.id]; else s[c.id] = n; return { ...y, scores: s }; }); }} />
                          <input type="text" aria-label={`${L} ${c.label} note`} placeholder="note" maxLength={600} value={x.notes[c.id] ?? ''} onChange={(e) => patch(b.set_id, L, (y) => ({ ...y, notes: { ...y.notes, [c.id]: e.target.value } }))} />
                        </div>
                      ))}
                      <div className="sl-devices">{DEVICES.map((dv) => <label key={dv}><input type="checkbox" checked={Boolean(x.listened_on[dv])} onChange={(e) => patch(b.set_id, L, (y) => ({ ...y, listened_on: { ...y.listened_on, [dv]: e.target.checked } }))} /> {dv}</label>)}</div>
                      <div className="sl-tc">
                        <button type="button" className="fg-btn sm" onClick={() => patch(b.set_id, L, (y) => ({ ...y, timecoded_notes: [...y.timecoded_notes, { at: '', note: '' }] }))}>+ timecoded note</button>
                        {x.timecoded_notes.map((n, i) => (
                          <div key={i} className="sl-tcrow"><input type="text" aria-label={`${L} note time`} placeholder="0:12" value={n.at} maxLength={12} onChange={(e) => patch(b.set_id, L, (y) => ({ ...y, timecoded_notes: y.timecoded_notes.map((m, j) => (j === i ? { ...m, at: e.target.value } : m)) }))} />
                            <input type="text" aria-label={`${L} note`} value={n.note} maxLength={400} onChange={(e) => patch(b.set_id, L, (y) => ({ ...y, timecoded_notes: y.timecoded_notes.map((m, j) => (j === i ? { ...m, note: e.target.value } : m)) }))} />
                            <button type="button" className="fg-btn sm ghost" aria-label="Remove note" onClick={() => patch(b.set_id, L, (y) => ({ ...y, timecoded_notes: y.timecoded_notes.filter((_, j) => j !== i) }))}>×</button></div>
                        ))}
                      </div>
                    </fieldset>
                  );
                })}
              </div>
              <div className="sw-row sl-submit">
                <span className="sw-small">Draft saved in this browser. Nothing is pre-filled and nothing is sent until you submit.</span>
                {!doc.can_submit ? <span className="sw-small">Submitting is for a staff admin.</span>
                  : confirm === b.set_id ? (<>
                    <b>Submit final scores for {b.letters.join('/')}? They can’t be changed after the key is revealed.</b>
                    <button type="button" className="fg-btn" disabled={busy} onClick={() => submit(b)}>{busy ? 'Submitting…' : 'Yes, submit and reveal'}</button>
                    <button type="button" className="fg-btn ghost" onClick={() => setConfirm(null)}>Cancel</button></>)
                    : <button type="button" className="fg-btn" disabled={!complete} title={complete ? '' : 'Rate every criterion for every letter first'} onClick={() => setConfirm(b.set_id)}>Submit scores</button>}
                {msg ? <em className="sl-err">{msg}</em> : null}
              </div>
            </>)}
          </div>
        );
      })}
    </section>
  );
}
