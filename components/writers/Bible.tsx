'use client';
// The Character Bible, an asset in the writer's room (operator 2026-12-13): built on demand, no staff approval, edited
// by the writer, used to deepen the script. It only SUGGESTS: there is never an "apply to script" action; a suggestion
// can become a note to the studio. Every sentence shows the scenes it stands on; a scene chip plays the table read
// from that scene. Rebuilding keeps every field the writer edited and every answer they gave.
// All text renders as text (never HTML). Live build steps poll every 3 s; the elapsed clock ticks each second.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RoomManifest } from '@/lib/writers';
import { BIBLE_CAP_MSG, BIBLE_Q_PER_CHARACTER, BIBLE_Q_SCRIPT, visibleQuestions, BUILD_STEPS, measuredLine, undoTarget, type BibleCharacter, type BibleView, type Claim, type Question } from '@/lib/writers-bible';
import { useRoom } from './RoomState';

type Ok = { ok: true } | { ok: false; error: string };
/** a reviewer (the room was shared with them) reads the bible; only the writer edits, answers and rebuilds */
const ReadOnly = createContext(false);
const prose = (list: Claim[] | undefined) => (list ?? []).map((c) => c.text).join(' ');
const scenesOf = (list: Claim[] | undefined) => [...new Set((list ?? []).flatMap((c) => c.ev.map((e) => e.scene)))].sort((a, b) => a - b);

export function seekScene(scene: number) {
  window.dispatchEvent(new CustomEvent('wr:seek', { detail: { scene, play: true } }));
}

function SceneChips({ scenes, title }: { scenes: number[]; title?: (n: number) => string | undefined }) {
  if (!scenes.length) return null;
  return (
    <span className="wr-bib-chips">
      {scenes.slice(0, 6).map((n) => (
        <button key={n} type="button" className="wr-bib-chip" onClick={() => seekScene(n)} aria-label={`Play scene ${n}${title?.(n) ? `: ${title(n)}` : ''}`}>Sc {n}</button>
      ))}
    </span>
  );
}

function Claims({ list, title }: { list: Claim[]; title: (n: number) => string | undefined }) {
  if (!list.length) return null;
  return (
    <>
      {list.map((c, k) => (
        <span key={k} className={`wr-bib-claim ${c.kind}`}>
          {c.text}{c.kind === 'our_reading' ? <em className="wr-bib-reading"> our reading</em> : null}{' '}
          <SceneChips scenes={c.ev.map((e) => e.scene)} title={title} />{' '}
        </span>
      ))}
    </>
  );
}

/** One editable field: shows its content, "Edit" opens a 16 px textarea with Save / Cancel. */
function Field({ label, field, charId, text, children, edited, onSave, hint }: {
  label: string; field: string; charId: string; text: string; children: ReactNode; edited?: boolean;
  onSave: (characterId: string, field: string, value: string) => Promise<Ok>; hint?: string;
}) {
  const uid = useId();
  const ro = useContext(ReadOnly);
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState(text);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setBusy(true); setErr(null);
    const r = await onSave(charId, field, val);
    setBusy(false);
    if (r.ok) setOpen(false); else setErr(r.error);
  }
  return (
    <div className="wr-bib-field">
      <dt>
        <span>{label}{edited ? <span className="wr-bib-yours"> · your words</span> : null}</span>
        {!open && !ro ? <button type="button" className="wr-bib-edit" onClick={() => { setVal(text); setOpen(true); }} aria-label={`Edit ${label}`}>Edit</button> : null}
      </dt>
      <dd>
        {open ? (
          <div className="wr-bib-editor">
            <label htmlFor={`${uid}-e`} className="sr-only">{label}</label>
            <textarea id={`${uid}-e`} value={val} rows={4} maxLength={2000} onChange={(e) => setVal(e.target.value)} />
            {hint ? <small className="wr-muted">{hint}</small> : null}
            <div className="wr-bib-row">
              <button type="button" className="wr-btn primary small" onClick={save} disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : 'Save'}</button>
              <button type="button" className="wr-btn ghost small" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            </div>
            {err ? <p className="wr-err" role="alert">{err}</p> : null}
          </div>
        ) : children}
      </dd>
    </div>
  );
}

function Answer({ q, charId, onAnswer }: { q: Question; charId: string | null; onAnswer: (c: string | null, id: string, a: string) => Promise<Ok> }) {
  const uid = useId();
  const ro = useContext(ReadOnly);
  const [val, setVal] = useState(q.answer ?? '');
  const [open, setOpen] = useState(!q.answer);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (!val.trim()) return;
    setBusy(true); setErr(null);
    const r = await onAnswer(charId, q.id, val);
    setBusy(false);
    if (r.ok) setOpen(false); else setErr(r.error);
  }
  return (
    <li className="wr-bib-q">
      <p>{q.text}</p>
      {ro ? (q.answer ? <p className="wr-bib-ans"><b>The writer's answer:</b> {q.answer}</p> : null) : open ? (
        <div className="wr-bib-editor">
          <label htmlFor={`${uid}-a`} className="sr-only">Your answer</label>
          <textarea id={`${uid}-a`} value={val} rows={2} maxLength={1000} placeholder="Your answer" onChange={(e) => setVal(e.target.value)} />
          <div className="wr-bib-row">
            <button type="button" className="wr-btn small primary" onClick={save} disabled={busy || !val.trim()} aria-busy={busy}>{busy ? 'Saving…' : 'Save answer'}</button>
            {q.answer ? <button type="button" className="wr-btn ghost small" onClick={() => setOpen(false)}>Cancel</button> : null}
          </div>
          {err ? <p className="wr-err" role="alert">{err}</p> : null}
        </div>
      ) : (
        <p className="wr-bib-ans"><b>Your answer:</b> {q.answer} <button type="button" className="wr-bib-edit" onClick={() => setOpen(true)}>Change</button></p>
      )}
    </li>
  );
}

function Suggest({ s, name, title }: { s: { id: string; scene?: number; text: string }; name: string; title: (n: number) => string | undefined }) {
  const { send } = useRoom();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | string>('idle');
  async function note() {
    setState('busy');
    const r = await send({ action: 'note', text: `Character Bible, ${name}: ${s.text}`.slice(0, 1000), ...(s.scene !== undefined ? { scene: s.scene } : {}) });
    setState(r.ok ? 'done' : r.error);
  }
  return (
    <li className="wr-bib-sug">
      <p>{s.text} {s.scene !== undefined ? <SceneChips scenes={[s.scene]} title={title} /> : null}</p>
      {state === 'done' ? <span className="wr-done-note" role="status">✓ Added to your notes</span> : (
        <button type="button" className="wr-btn ghost small" onClick={note} disabled={state === 'busy'} aria-busy={state === 'busy'}>{state === 'busy' ? 'Adding…' : 'Add as a note'}</button>
      )}
      {state !== 'idle' && state !== 'busy' && state !== 'done' ? <span className="wr-err" role="alert">{state}</span> : null}
    </li>
  );
}

function CharacterCard({ c, title, onSave, onAnswer }: {
  c: BibleCharacter; title: (n: number) => string | undefined;
  onSave: (characterId: string, field: string, value: string) => Promise<Ok>; onAnswer: (c: string | null, id: string, a: string) => Promise<Ok>;
}) {
  const ed = c.edited_by_writer ?? {};
  const top = c.summary.length ? c.summary : c.arc[0]?.state ?? [];
  const words = measuredLine(c.speech.measured);
  const rels = Object.entries(c.relationships);
  const qs = visibleQuestions(c.questions, BIBLE_Q_PER_CHARACTER);
  const open = qs.filter((q) => !q.answer).length;
  const first = top[0]?.text ?? '';
  const teaser = first.length > 150 ? `${first.slice(0, 147).replace(/\s+\S*$/, '')}…` : first;
  const F = (label: string, field: string, text: string, node: ReactNode, hint?: string) => (
    <Field label={label} field={field} charId={c.id} text={text} edited={!!ed[field]} onSave={onSave} hint={hint}>{node}</Field>
  );
  return (
    <details className="wr-bib-card" id={`wr-bib-card-${c.id}`}>
      <summary className="wr-bib-sum">
        <span className="wr-bib-sumrow">
          <h3 id={`wr-bib-${c.id}`}>{c.name}</h3>
          {c.role ? <span className="wr-tag">{c.role === 'main' ? 'Lead' : c.role === 'supporting' ? 'Supporting' : 'Featured'}</span> : null}
          {open ? <span className="wr-bib-badge">{open} {open === 1 ? 'question' : 'questions'} for you</span> : null}
          <span className="wr-bib-chev" aria-hidden="true" />
        </span>
        {teaser ? <span className="wr-bib-teaser">{teaser}</span> : null}
      </summary>
      <dl className="wr-bib-dl">
        {F('Who they are', 'summary', prose(c.summary), top.length ? <p><Claims list={top} title={title} /></p> : <p className="wr-muted">Not written yet.</p>)}
      </dl>
      {words ? <p className="wr-bib-words"><span className="wr-eyebrow">Their words</span> {words}</p> : null}
      <details className="wr-profile">
        <summary>How they speak</summary>
        <dl className="wr-bib-dl">
          {F('Register', 'speech.register', prose(c.speech.register), <p><Claims list={c.speech.register} title={title} /></p>)}
          {F('Rhythm', 'speech.rhythm', prose(c.speech.rhythm), <p><Claims list={c.speech.rhythm} title={title} /></p>)}
          {F('Tells', 'speech.tells', prose(c.speech.tells), <p><Claims list={c.speech.tells} title={title} /></p>)}
          {c.speech.measured && Object.keys(c.speech.measured.how_they_address).length ? (
            <div className="wr-bib-field"><dt><span>How they address people</span></dt>
              <dd className="wr-tags">{Object.entries(c.speech.measured.how_they_address).map(([who, t]) => <span key={who} className="wr-tag">{who}: “{t}”</span>)}</dd></div>
          ) : null}
          {F('Palette', 'palette', c.palette.join(', '), c.palette.length ? <span className="wr-tags">{c.palette.map((p) => <span key={p} className="wr-tag">{p}</span>)}</span> : <p className="wr-muted">None yet.</p>, 'Words separated by commas.')}
        </dl>
      </details>
      {c.arc.length || c.turning_points.length ? (
        <details className="wr-profile">
          <summary>Arc and turning points</summary>
          {c.turning_points.length ? (
            <ol className="wr-bib-turns">
              {c.turning_points.map((t, k) => (
                <li key={k}>
                  <SceneChips scenes={[t.scene]} title={title} />
                  <span><b>Wants</b> {t.want} <b>Against</b> {t.obstacle} <b>Chooses</b> {t.choice} <b>So</b> {t.consequence}</span>
                </li>
              ))}
            </ol>
          ) : null}
          <dl className="wr-bib-dl">
            {c.arc.map((p, k) => F(`Scenes ${p.scenes}`, `arc.${k}`, prose(p.state), <p><Claims list={p.state} title={title} /></p>))}
          </dl>
        </details>
      ) : null}
      {rels.length ? (
        <details className="wr-profile">
          <summary>Toward the others</summary>
          <dl className="wr-bib-dl">
            {rels.map(([who, r]) => F(`Toward ${who}${r.turns_at ? ` · turns at Sc ${r.turns_at}` : ''}`, `rel.${who}`, prose(r.text), <p><Claims list={r.text} title={title} /></p>))}
          </dl>
        </details>
      ) : null}
      {c.knows_hides.length || ed.knows_hides ? (
        <details className="wr-profile">
          <summary>What they know and hide</summary>
          <dl className="wr-bib-dl">
            {F('Knows and hides', 'knows_hides', c.knows_hides.map((k) => k.text).join('\n'), (
              <ul className="wr-bib-list">
                {c.knows_hides.map((k, i) => (
                  <li key={i}>
                    {k.by_writer ? null : <span className="wr-bib-kind">{k.kind === 'false_belief' ? 'Believes wrongly' : k.kind === 'knows' ? 'Knows' : 'Hides'}</span>} {k.text}{' '}
                    {k.from_scene ? <span className="wr-muted">from Sc {k.from_scene}{k.revealed_scene ? `, revealed Sc ${k.revealed_scene}` : ', never revealed'}</span> : null}{' '}
                    <SceneChips scenes={k.ev.map((e) => e.scene)} title={title} />
                  </li>
                ))}
              </ul>
            ), 'One per line.')}
          </dl>
        </details>
      ) : null}
      {qs.length ? (
        <div className="wr-bib-block">
          <h4>Questions only you can answer</h4>
          <ul className="wr-bib-list">{qs.map((q) => <Answer key={q.id} q={q} charId={c.id} onAnswer={onAnswer} />)}</ul>
        </div>
      ) : null}
      {c.suggestions.length ? (
        <div className="wr-bib-block">
          <h4>Ways to deepen {c.name}</h4>
          <ul className="wr-bib-list">{c.suggestions.map((s) => <Suggest key={s.id} s={s} name={c.name} title={title} />)}</ul>
        </div>
      ) : null}
      {c.evidence.length ? (
        <p className="wr-bib-ev"><span className="wr-muted">From your pages:</span> {c.evidence.slice(0, 6).map((e, k) => (
          <button key={k} type="button" className="wr-bib-quote" onClick={() => seekScene(e.scene)} aria-label={`Play scene ${e.scene}`}>
            <span className="mono">Sc {e.scene}</span> “{e.quote}”
          </button>
        ))}</p>
      ) : null}
    </details>
  );
}

function Building({ b }: { b: NonNullable<BibleView['build']> }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const secs = Math.max(0, Math.round((now - Date.parse(b.startedAt)) / 1000));
  return (
    <div className="wr-bib-building" role="status" aria-live="polite">
      <ol className="wr-bib-steps">
        {BUILD_STEPS.map((label, k) => {
          const st = k < b.progress.done ? 'done' : k === b.progress.done ? 'current' : 'todo';
          return (
            <li key={label} className={st}>
              <span className="dot" aria-hidden="true">{st === 'done' ? '✓' : ''}</span>
              <span>{label}{k === 3 && b.pages && st !== 'todo' ? <span className="wr-muted"> · {b.pages.done} of {b.pages.total} groups</span> : null}</span>
              <span className="sr-only">{st === 'done' ? ' (done)' : st === 'current' ? ' (working)' : ''}</span>
            </li>
          );
        })}
      </ol>
      <p className="wr-muted mono" style={{ margin: 0, fontSize: 13 }}>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')} elapsed · usually 5 to 10 minutes. You can keep listening; it appears here when it is ready.</p>
    </div>
  );
}

function asText(v: BibleView, m: RoomManifest): string {
  const b = v.bible!;
  const out: string[] = [`${m.title}: Character Bible (version ${b.version})`, ''];
  if (b.story.length) out.push(prose(b.story), '');
  for (const ch of m.characters) {
    const c = b.characters[ch.id];
    if (!c) continue;
    out.push(c.name.toUpperCase());
    const line = (k: string, t: string) => { if (t) out.push(`${k}: ${t}`); };
    line('Who they are', prose(c.summary));
    line('Their words', measuredLine(c.speech.measured) ?? '');
    line('Register', prose(c.speech.register)); line('Rhythm', prose(c.speech.rhythm)); line('Tells', prose(c.speech.tells));
    for (const p of c.arc) line(`Scenes ${p.scenes}`, prose(p.state));
    for (const [w, r] of Object.entries(c.relationships)) line(`Toward ${w}`, prose(r.text));
    for (const k of c.knows_hides) line('Knows and hides', k.text);
    if (c.palette.length) line('Palette', c.palette.join(', '));
    for (const q of c.questions) line('Question', `${q.text}${q.answer ? ` Answer: ${q.answer}` : ''}`);
    for (const s of c.suggestions) line(`Could deepen${s.scene ? ` (Sc ${s.scene})` : ''}`, s.text);
    out.push('');
  }
  return out.join('\n');
}

export type ScriptFile = { name: string; bytes: number | null; viewable: boolean; canDownload: boolean } | null;

const fileSize = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} bytes`);

/** The original script inside the drawer: read it right here, open it in its own window, or download it. */
function ScriptReader({ roomId, f }: { roomId: string; f: NonNullable<ScriptFile> }) {
  const [reading, setReading] = useState(false);
  const base = `/api/writers/source?r=${encodeURIComponent(roomId)}`;
  return (
    <div className="wr-bib-script">
      <div className="wr-bib-script-row">
        <div className="wr-files-what">
          <span className="wr-eyebrow">Your script</span>
          <b>{f.name}</b>
          <span className="wr-muted">{f.bytes ? `${fileSize(f.bytes)} · ` : ''}exactly as you sent it</span>
        </div>
        {f.canDownload ? (
          <div className="wr-bib-row">
            {f.viewable ? <button type="button" className="wr-btn primary small" aria-expanded={reading} aria-controls="wr-bib-script-view" onClick={() => setReading(!reading)}>{reading ? 'Close the script' : 'Read here'}</button> : null}
            {f.viewable ? <a className="wr-btn ghost small" href={`${base}&view=1`} target="_blank" rel="noopener">Open in a new window</a> : null}
            <a className="wr-btn ghost small" href={base} download>Download</a>
          </div>
        ) : <p className="wr-muted" style={{ margin: 0 }}>The writer has turned downloads off for this room.</p>}
      </div>
      {reading && f.canDownload && f.viewable ? (
        <iframe id="wr-bib-script-view" className="wr-bib-script-view" src={`${base}&view=1`} title={`${f.name}, the original script`} />
      ) : null}
    </div>
  );
}

export function Bible({ m, initial, readOnly = false, script = null }: { m: RoomManifest; initial: BibleView | null; readOnly?: boolean; script?: ScriptFile }) {
  const [v, setV] = useState<BibleView | null>(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [copied, setCopied] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const live = useRef(true);
  const drawerKey = `wr-bible-open:${m.roomId}`;
  useEffect(() => {
    try { if (localStorage.getItem(drawerKey) === '1') setDrawer(true); } catch { /* private mode */ }
    const fromLink = () => { if (location.hash === '#wr-bible') setDrawer(true); };
    fromLink();
    window.addEventListener('hashchange', fromLink);
    const openIt = () => setDrawer(true);
    window.addEventListener('wr:open-bible', openIt);
    return () => { window.removeEventListener('hashchange', fromLink); window.removeEventListener('wr:open-bible', openIt); };
  }, [drawerKey]);
  const toggle = (next: boolean) => { setDrawer(next); try { localStorage.setItem(drawerKey, next ? '1' : '0'); } catch { /* ignore */ } };
  const titles = useMemo(() => new Map(m.scenes.map((s) => [s.n, s.title])), [m.scenes]);
  const title = useCallback((n: number) => titles.get(n), [titles]);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch(`/api/writers/bible?r=${encodeURIComponent(m.roomId)}`, { cache: 'no-store' });
      if (r.ok && live.current) setV(await r.json() as BibleView);
    } catch { /* keep what we have */ }
  }, [m.roomId]);

  useEffect(() => { live.current = true; refresh(); return () => { live.current = false; }; }, [refresh]);
  const building = v?.build?.state === 'building';
  useEffect(() => { if (building) setDrawer(true); }, [building]);
  useEffect(() => {
    if (!building) return;
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [building, refresh]);

  const post = useCallback(async (body: Record<string, unknown>): Promise<Ok> => {
    try {
      const r = await fetch('/api/writers/bible', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roomId: m.roomId, ...body }) });
      const j = await r.json().catch(() => null) as (BibleView & { error?: string }) | null;
      if (!r.ok) return { ok: false, error: j?.error || (r.status === 401 ? 'Your session has ended. Sign in again to save this.' : `We couldn't save that (error ${r.status}). Please try again.`) };
      if (j) setV(j);
      return { ok: true };
    } catch {
      return { ok: false, error: "We couldn't reach the studio. Check your connection and try again." };
    }
  }, [m.roomId]);

  async function build() {
    setBusy(true); setErr(null);
    const r = await post({ action: 'build_bible' });
    setBusy(false);
    if (!r.ok) setErr(r.error);
  }
  const onSave = async (characterId: string, field: string, value: string) => {
    const r = await post({ action: 'edit_bible', characterId, field, value });
    if (r.ok) setChanged(true);
    return r;
  };
  const onAnswer = async (characterId: string | null, questionId: string, answer: string) => {
    const r = await post({ action: 'answer_question', ...(characterId ? { characterId } : {}), questionId, answer });
    if (r.ok) setChanged(true);
    return r;
  };
  const back = v ? undoTarget(v.versions, v.current) : null;
  async function undo() {
    if (back === null) return;
    setBusy(true); setErr(null);
    const r = await post({ action: 'restore_bible', version: back });
    setBusy(false);
    if (r.ok) setChanged(true); else setErr(r.error);
  }
  function print() {
    setDrawer(true);
    setTimeout(printNow, 50);
  }
  function printNow() {
    const root = document.getElementById('wr-bible');
    root?.querySelectorAll('details').forEach((d) => { d.open = true; });
    document.body.classList.add('wr-printing-bible');
    window.print();
    setTimeout(() => document.body.classList.remove('wr-printing-bible'), 500);
  }
  // "Your files" asks for the printable bible from elsewhere in the room
  const printRef = useRef(print);
  printRef.current = print;
  useEffect(() => {
    const on = () => printRef.current();
    window.addEventListener('wr:print-bible', on);
    return () => window.removeEventListener('wr:print-bible', on);
  }, []);
  async function copy() {
    if (!v?.bible) return;
    try { await navigator.clipboard.writeText(asText(v, m)); setCopied(true); setTimeout(() => setCopied(false), 2500); }
    catch { setErr("Couldn't copy here. Use Print instead."); }
  }

  const available = Boolean(m.read.script?.path);
  const b = v?.bible ?? null;
  const build_ = v?.build ?? null;
  const failed = build_?.state === 'failed';
  const last = v?.versions[v.versions.length - 1];
  const chars = b ? m.characters.map((c) => b.characters[c.id]).filter((c): c is BibleCharacter => !!c) : [];
  const scriptQs = b ? visibleQuestions(b.open_questions, BIBLE_Q_SCRIPT) : [];
  const qOpen = b ? chars.reduce((a, c) => a + visibleQuestions(c.questions, BIBLE_Q_PER_CHARACTER).filter((q) => !q.answer).length, 0) + scriptQs.filter((q) => !q.answer).length : 0;

  return (
    <ReadOnly.Provider value={readOnly}>
    <section className="wr-card wr-bible" aria-labelledby="wr-bible-h" id="wr-bible">
      <button type="button" className="wr-bib-drawer" aria-expanded={drawer} aria-controls="wr-bible-body" onClick={() => toggle(!drawer)}>
        <span className="wr-bib-drawer-t">
          <span className="wr-eyebrow">{script ? 'Your script and its people' : 'Your asset'}</span>
          <h2 id="wr-bible-h">{script ? 'Script & Character Bible' : 'Character Bible'}</h2>
          <span className="wr-bib-drawer-sub">{b
            ? `${chars.length} ${chars.length === 1 ? 'character' : 'characters'}${qOpen ? ` · ${qOpen} ${qOpen === 1 ? 'question' : 'questions'} for you` : ''} · Version ${b.version}${last ? ` · ${last.kind === 'build' ? 'built from your pages' : last.kind === 'seed' ? 'prepared by the studio' : last.kind === 'restore' ? 'restored' : 'with your changes'}` : ''}`
            : building ? 'Building now…' : 'Not built yet'}</span>
        </span>
        <span className="wr-bib-drawer-cta">{drawer ? 'Close' : b ? 'Open' : 'Start'}<span className="wr-bib-chev" aria-hidden="true" /></span>
      </button>
      <div id="wr-bible-body" className="wr-bib-body" hidden={!drawer}>
      {script ? <ScriptReader roomId={m.roomId} f={script} /> : null}
      {script ? <h3 className="wr-bib-subhead">Character Bible</h3> : null}

      {!b && !building ? (
        <div className="wr-bib-empty">
          <p className="wr-soft">Who each character is, how they talk, what they want and hide, and where your script could go deeper, every line of it drawn from your own pages. Yours to edit. Your script is never changed.</p>
          {readOnly ? <p className="wr-muted" style={{ margin: 0 }}>The writer has not built it yet.</p> : available ? (
            <button type="button" className="wr-btn primary" onClick={build} disabled={busy || v?.buildsLeft === 0} aria-busy={busy}>{busy ? 'Starting…' : 'Build my Character Bible'}</button>
          ) : <p className="wr-muted" style={{ margin: 0 }}>Available once your read-along script is ready in this room.</p>}
          {!readOnly && available && v?.buildsLeft === 0 ? <p className="wr-muted" role="status" style={{ margin: 0 }}>{BIBLE_CAP_MSG}</p> : null}
        </div>
      ) : null}

      {building && build_ ? <Building b={build_} /> : null}
      {failed && build_?.error ? <p className="wr-alert" role="alert">{build_.error}</p> : null}
      {build_?.state === 'done' && build_.note ? <p className="wr-muted" role="status" style={{ margin: 0 }}>{build_.note}</p> : null}
      {err ? <p className="wr-err" role="alert">{err}</p> : null}

      {b ? (
        <>
          <div className="wr-bib-tools">
            {readOnly ? null : back !== null ? <button type="button" className="wr-btn ghost small" onClick={undo} disabled={busy || building}>Undo last change</button> : null}
            {readOnly ? null : <button type="button" className="wr-btn ghost small" onClick={build} disabled={busy || building || v?.buildsLeft === 0}
              title="A fresh reading of your script. Everything you edited or answered is kept.">{building ? 'Rebuilding…' : 'Rebuild'}</button>}
            <button type="button" className="wr-btn ghost small" onClick={copy}>{copied ? '✓ Copied' : 'Copy as text'}</button>
            <button type="button" className="wr-btn ghost small" onClick={print}>Print or save as PDF</button>
            {!readOnly && v?.buildsLeft === 0 ? <span className="wr-muted" style={{ fontSize: 13 }}>Rebuild opens again tomorrow.</span> : null}
          </div>
          {changed ? <p className="wr-bib-quiet" role="status">Your next performance version will follow these changes.</p> : null}
          {b.story.length ? <p className="wr-bib-story"><Claims list={b.story} title={title} /></p> : null}
          <div className="wr-bib-grid">
            {chars.map((c) => <CharacterCard key={c.id} c={c} title={title} onSave={onSave} onAnswer={onAnswer} />)}
          </div>
          {scriptQs.length ? (
            <div className="wr-bib-block">
              <h4>Questions about the whole script</h4>
              <ul className="wr-bib-list">{scriptQs.map((q) => <Answer key={q.id} q={q} charId={null} onAnswer={onAnswer} />)}</ul>
            </div>
          ) : null}
          <p className="wr-muted" style={{ margin: 0, fontSize: 13 }}>Suggestions only: nothing here changes your script. Each line cites the scenes it comes from; tap a scene to hear it.</p>
        </>
      ) : null}
      </div>
    </section>
    </ReadOnly.Provider>
  );
}
