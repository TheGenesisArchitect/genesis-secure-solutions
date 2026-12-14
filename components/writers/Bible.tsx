'use client';
// The Character Bible, an asset in the writer's room (operator 2026-12-13): built on demand, no staff approval, edited
// by the writer, used to deepen the script. It only SUGGESTS: there is never an "apply to script" action; a suggestion
// can become a note to the studio. Every sentence shows the lines it stands on; a scene reference plays the table read
// from that scene. Rebuilding keeps every field the writer edited and every answer they gave.
// It reads as an EDITION, not a dashboard (operator 2026-12-13: "this is also how it should look and feel in the
// writer's room"): the same typography as the printed edition (app/writers/bible-edition.css) on a paper panel set into
// the dark room like an open book: the story as an essay, a character index, a chapter per character that unfolds,
// footnote-style citations. Grouping, pull quotes, footnotes and speech facts come from lib/writers-bible-print.ts, so
// the room and the print never drift. All text renders as text (never HTML). Live build steps poll every 3 s.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RoomManifest } from '@/lib/writers';
import { BIBLE_CAP_MSG, BIBLE_Q_PER_CHARACTER, BIBLE_Q_SCRIPT, visibleQuestions, BUILD_STEPS, measuredLine, undoTarget, type BibleCharacter, type BibleView, type Claim, type Question } from '@/lib/writers-bible';
import { TIER_GROUP, TIER_LABEL, footnoter, pullQuote, sceneRef, speechFacts, tidySceneRefs, tierOf, type Tier } from '@/lib/writers-bible-print';
import { useRoom } from './RoomState';

type Ok = { ok: true } | { ok: false; error: string };
/** a reviewer (the room was shared with them) reads the bible; only the writer edits, answers and rebuilds */
const ReadOnly = createContext(false);
const prose = (list: Claim[] | undefined) => (list ?? []).map((c) => c.text).join(' ');

export function seekScene(scene: number) {
  window.dispatchEvent(new CustomEvent('wr:seek', { detail: { scene, play: true } }));
}

/** A quiet superscript scene reference that plays the table read from there (a ref, not a pill). */
function SceneRef({ scenes, title }: { scenes: number[]; title?: (n: number) => string | undefined }) {
  const ns = [...new Set(scenes)].sort((a, b) => a - b).slice(0, 6);
  if (!ns.length) return null;
  return (
    <sup className="wr-ed-refs">
      {ns.map((n, k) => (
        <button key={n} type="button" className="wr-ed-ref" onClick={() => seekScene(n)} aria-label={`Play scene ${n}${title?.(n) ? `: ${title(n)}` : ''}`}>
          {k === 0 ? sceneRef([n]) : n}
        </button>
      ))}
    </sup>
  );
}

type Notes = ReturnType<typeof footnoter>;
/** Claims as running prose: our readings carry a dagger, each sentence a footnote number to the lines it stands on.
 *  A plain function (not a component) so the numbers are assigned in reading order while the chapter renders. */
function claimsOf(list: Claim[], notes: Notes, anchor: string): ReactNode {
  return list.map((c, k) => {
    const n = c.kind === 'writer' ? undefined : notes.add(c.ev);
    return (
      <span key={k} className={`bp-claim${c.kind === 'writer' ? ' bp-yours' : ''}`}>
        {tidySceneRefs(c.text)}
        {c.kind === 'our_reading' ? <span className="bp-dag" title="Our reading">†</span> : null}
        {n ? <sup className="bp-fn"><a href={`#${anchor}-n${n}`} aria-label={`Note ${n}: the lines this stands on`}>{n}</a></sup> : null}{' '}
      </span>
    );
  });
}

/** One editable section: a small-caps label with a quiet "Edit" link; the editor is a 16 px serif textarea. */
function Field({ label, field, charId, text, children, edited, onSave, hint, h = 'label' }: {
  label: string; field: string; charId: string; text: string; children: ReactNode; edited?: boolean;
  onSave: (characterId: string, field: string, value: string) => Promise<Ok>; hint?: string; h?: 'sec' | 'label';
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
  const H = h === 'sec' ? 'h5' : 'h6';
  return (
    <div className={`wr-ed-field${h === 'sec' ? ' wr-ed-sec' : ''}`}>
      <div className="wr-ed-fh">
        <H className={h === 'sec' ? 'bp-h3' : 'bp-eyebrow'}>{label}{edited ? <span className="bp-tag">in your words</span> : null}</H>
        {!open && !ro ? <button type="button" className="wr-ed-link" onClick={() => { setVal(text); setOpen(true); }} aria-label={`Edit ${label}`}>Edit</button> : null}
      </div>
      {open ? (
        <div className="wr-ed-editor">
          <label htmlFor={`${uid}-e`} className="sr-only">{label}</label>
          <textarea id={`${uid}-e`} value={val} rows={4} maxLength={2000} onChange={(e) => setVal(e.target.value)} />
          {hint ? <small className="bp-muted">{hint}</small> : null}
          <div className="wr-ed-actions">
            <button type="button" className="wr-ed-btn" onClick={save} disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" className="wr-ed-link" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
          </div>
          {err ? <p className="wr-err" role="alert">{err}</p> : null}
        </div>
      ) : children}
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
    <li>
      <p className="bp-q">{tidySceneRefs(q.text)}</p>
      {ro ? (q.answer ? <p className="bp-ans"><span className="bp-ans-l">The writer's answer</span> {q.answer}</p> : null) : open ? (
        <div className="wr-ed-editor wr-ed-answer">
          <label htmlFor={`${uid}-a`} className="sr-only">Your answer</label>
          <textarea id={`${uid}-a`} value={val} rows={2} maxLength={1000} placeholder="Your answer" onChange={(e) => setVal(e.target.value)} />
          <div className="wr-ed-actions">
            <button type="button" className="wr-ed-btn" onClick={save} disabled={busy || !val.trim()} aria-busy={busy}>{busy ? 'Saving…' : 'Save answer'}</button>
            {q.answer ? <button type="button" className="wr-ed-link" onClick={() => setOpen(false)}>Cancel</button> : null}
          </div>
          {err ? <p className="wr-err" role="alert">{err}</p> : null}
        </div>
      ) : (
        <p className="bp-ans"><span className="bp-ans-l">Your answer</span> {q.answer} <button type="button" className="wr-ed-link" onClick={() => setOpen(true)}>Change</button></p>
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
    <li>
      {tidySceneRefs(s.text)}{s.scene !== undefined ? <> <SceneRef scenes={[s.scene]} title={title} /></> : null}{' '}
      {state === 'done' ? <span className="wr-ed-done" role="status">Added to your notes</span> : (
        <button type="button" className="wr-ed-link" onClick={note} disabled={state === 'busy'} aria-busy={state === 'busy'}>{state === 'busy' ? 'Adding…' : 'Add as a note'}</button>
      )}
      {state !== 'idle' && state !== 'busy' && state !== 'done' ? <span className="wr-err" role="alert"> {state}</span> : null}
    </li>
  );
}

const KNOW: Record<string, string> = { hides: 'Keeps hidden', knows: 'Knows', false_belief: 'Believes, wrongly' };
const nn = (n: number) => String(n).padStart(2, '0');

/** One character as a chapter: folded, the name, role, their line and the questions waiting; open, the full page. */
function Chapter({ c, no, tier, title, onSave, onAnswer }: {
  c: BibleCharacter; no: number; tier: Tier; title: (n: number) => string | undefined;
  onSave: (characterId: string, field: string, value: string) => Promise<Ok>; onAnswer: (c: string | null, id: string, a: string) => Promise<Ok>;
}) {
  const ed = c.edited_by_writer ?? {};
  const a = `wr-bib-c${no}`;
  const notes = footnoter();
  const pull = pullQuote(c.evidence, c.name);
  const ms = c.speech.measured;
  const facts = speechFacts(ms);
  const rels = Object.entries(c.relationships);
  const qs = visibleQuestions(c.questions, BIBLE_Q_PER_CHARACTER);
  const open = qs.filter((q) => !q.answer).length;
  const F = (label: string, field: string, text: string, node: ReactNode, o: { hint?: string; h?: 'sec' | 'label' } = {}) => (
    <Field label={label} field={field} charId={c.id} text={text} edited={!!ed[field]} onSave={onSave} hint={o.hint} h={o.h}>{node}</Field>
  );
  // rendered in reading order so the footnote numbers run 1, 2, 3 down the page
  const who = F('Who they are', 'summary', prose(c.summary), c.summary.length ? <p className="bp-lede">{claimsOf(c.summary, notes, a)}</p> : <p className="bp-muted">Not written yet. {c.arc.length ? 'The arc below shows where we meet them.' : ''}</p>, { h: 'sec' });
  const speech = (['register', 'rhythm', 'tells'] as const).map((k) => (
    <div className="bp-pair" key={k}>{F(k[0].toUpperCase() + k.slice(1), `speech.${k}`, prose(c.speech[k]), c.speech[k].length ? <p>{claimsOf(c.speech[k], notes, a)}</p> : <p className="bp-muted">Nothing yet.</p>)}</div>
  ));
  const arc = c.arc.map((p, k) => (
    <li key={k}><span className="bp-when">{p.from === p.to ? `Sc ${p.from}` : `Sc ${p.from}–${p.to}`}</span>
      <div>{F(`Scenes ${p.scenes}`, `arc.${k}`, prose(p.state), <p>{claimsOf(p.state, notes, a)}</p>)}</div></li>
  ));
  const toward = rels.map(([w, r]) => (
    <div className="bp-rel-row" key={w}><dt>{w}</dt><dd>{F(`Toward ${w}`, `rel.${w}`, prose(r.text), <p>{claimsOf(r.text, notes, a)}{r.turns_at ? <span className="bp-turnsat">Turns at Sc {r.turns_at}.</span> : null}</p>)}</dd></div>
  ));
  const knows = c.knows_hides.map((k, i) => {
    const n = k.by_writer ? undefined : notes.add(k.ev);
    return (
      <li key={i}>
        {k.by_writer ? null : <span className="bp-eyebrow">{KNOW[k.kind] ?? 'Keeps hidden'}{k.from_scene ? ` · from Sc ${k.from_scene}` : ''}{k.revealed_scene ? `, revealed Sc ${k.revealed_scene}` : ''}</span>}
        <span className={`bp-claim${k.by_writer ? ' bp-yours' : ''}`}>{tidySceneRefs(k.text)}{n ? <sup className="bp-fn"><a href={`#${a}-n${n}`}>{n}</a></sup> : null}</span>
      </li>
    );
  });
  return (
    <details className="wr-ed-ch" id={a}>
      <summary className="wr-ed-sum">
        <span className="bp-eyebrow bp-accent">No. {nn(no)} · {TIER_LABEL[tier]}{open ? <span className="wr-ed-qs"> · {open} {open === 1 ? 'question' : 'questions'} for you</span> : null}</span>
        <span className="wr-ed-sumrow"><h4 className="bp-name" id={`wr-bib-${c.id}`}>{c.name}</h4><span className="wr-ed-chev" aria-hidden="true" /></span>
        {pull ? <span className="wr-ed-pull">‘{pull.quote.replace(/^['"‘’“”]+|['"‘’“”]+$/g, '')}’ <span className="wr-ed-pull-sc">Sc {pull.scene}</span></span> : null}
      </summary>
      <div className="wr-ed-chbody">
        <div className="bp-ch-top">
          <div className="bp-ch-main">{who}</div>
          <aside className="bp-side" aria-label={`${c.name}: their words`}>
            {ms && (ms.signature_words.length || ms.phrases.length) ? (
              <div className="bp-side-sec"><h6 className="bp-eyebrow">Their words</h6>
                <p className="bp-words">{ms.signature_words.slice(0, 6).map((w) => <span key={w}>{w}{' '}</span>)}</p>
                {ms.phrases.length ? <p className="bp-phrases">{ms.phrases.slice(0, 3).map((p) => <span key={p}>“{p}”<br /></span>)}</p> : null}
              </div>
            ) : null}
            {facts.length ? <div className="bp-side-sec"><h6 className="bp-eyebrow">By the numbers</h6><ul className="bp-facts">{facts.map((f) => <li key={f}>{f}</li>)}</ul></div> : null}
            {ms && Object.keys(ms.how_they_address).length ? (
              <div className="bp-side-sec"><h6 className="bp-eyebrow">What they call people</h6><ul className="bp-facts">{Object.entries(ms.how_they_address).slice(0, 4).map(([to, t]) => <li key={to}>{to}: <i>{t}</i></li>)}</ul></div>
            ) : null}
            <div className="bp-side-sec">{F('Palette', 'palette', c.palette.join(', '), c.palette.length
              ? <p className="bp-palette">{c.palette.map((p, k) => <span key={p}>{k ? <i aria-hidden="true"> · </i> : null}{tidySceneRefs(p)}</span>)}</p>
              : <p className="bp-muted">None yet.</p>, { hint: 'Words separated by commas.' })}</div>
          </aside>
        </div>
        <section className="bp-sec"><h5 className="bp-h3">How they speak</h5>{speech}</section>
        {c.arc.length || c.turning_points.length ? (
          <section className="bp-sec"><h5 className="bp-h3">{c.turning_points.length ? 'Arc & turning points' : 'Arc'}</h5>
            {c.turning_points.length ? (
              <ol className="bp-turns">{c.turning_points.map((t, k) => (
                <li key={k}><span className="bp-when"><SceneRef scenes={[t.scene]} title={title} /></span>
                  <div><dl className="bp-wacs"><dt>Wants</dt><dd>{t.want}</dd><dt>Against</dt><dd>{t.obstacle}</dd><dt>Chooses</dt><dd>{t.choice}</dd><dt>So</dt><dd>{t.consequence}</dd></dl>{t.quote ? <p className="bp-tq">‘{t.quote}’</p> : null}</div></li>
              ))}</ol>
            ) : null}
            {arc.length ? <ol className="bp-timeline">{arc}</ol> : null}
          </section>
        ) : null}
        {rels.length ? <section className="bp-sec"><h5 className="bp-h3">Toward the others</h5><dl className="bp-rel">{toward}</dl></section> : null}
        {c.knows_hides.length || ed.knows_hides ? (
          <section className="bp-sec">{F('What they know and hide', 'knows_hides', c.knows_hides.map((k) => k.text).join('\n'), <ul className="bp-knows">{knows}</ul>, { hint: 'One per line.', h: 'sec' })}</section>
        ) : null}
        {qs.length ? <section className="bp-sec"><h5 className="bp-h3">Questions only you can answer</h5><ol className="bp-qs">{qs.map((q) => <Answer key={q.id} q={q} charId={c.id} onAnswer={onAnswer} />)}</ol></section> : null}
        {c.suggestions.length ? <section className="bp-sec"><h5 className="bp-h3">Ways to deepen {c.name}</h5><ol className="bp-deepen">{c.suggestions.map((s) => <Suggest key={s.id} s={s} name={c.name} title={title} />)}</ol></section> : null}
        {notes.notes.length ? (
          <footer className="bp-notes"><h6 className="bp-eyebrow">From the page</h6>
            <ol>{notes.notes.map((n) => (
              <li key={n.n} id={`${a}-n${n.n}`}><span className="bp-nn">{n.n}</span> {n.cites.map((x, k) => (
                <span key={k} className="bp-cite">{k ? <span className="bp-sep"> · </span> : null}
                  <button type="button" className="wr-ed-cite" onClick={() => seekScene(x.scene)} aria-label={`Play scene ${x.scene}`}><b>Sc {x.scene}</b></button> — ‘{x.quote}’</span>
              ))}</li>
            ))}</ol>
          </footer>
        ) : null}
      </div>
    </details>
  );
}

/** The character index at the top: each name opens its chapter and scrolls to it. */
function Index({ list }: { list: { c: BibleCharacter; no: number; tier: Tier }[] }) {
  const go = (no: number) => {
    const el = document.getElementById(`wr-bib-c${no}`) as HTMLDetailsElement | null;
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    el.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
  };
  const groups = (['lead', 'supporting', 'featured'] as const).map((t) => ({ t, items: list.filter((x) => x.tier === t) })).filter((g) => g.items.length);
  return (
    <nav className="wr-ed-index" aria-label="The characters">
      {groups.map((g) => (
        <div key={g.t}>
          <h4 className="bp-eyebrow bp-toc-group">{TIER_GROUP[g.t]}</h4>
          <ol className="bp-toc">{g.items.map(({ c, no }) => {
            const p = pullQuote(c.evidence, c.name);
            return (
              <li key={c.id} className="bp-toc-row">
                <button type="button" onClick={() => go(no)}>
                  <span className="bp-toc-no">{nn(no)}</span><span className="bp-toc-name">{c.name}</span>
                  {p ? <span className="bp-toc-quote">‘{p.quote.replace(/^['"‘’“”]+|['"‘’“”]+$/g, '')}’</span> : null}
                </button>
              </li>
            );
          })}</ol>
        </div>
      ))}
    </nav>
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
  // the printed edition is its own page (cover, contents, a chapter per character); ?print=1 opens the dialog there
  function print() {
    window.open(`/writers/${m.roomId}/bible?print=1`, '_blank', 'noopener');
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
    catch { setErr("Couldn't copy here. Use Download the Bible (PDF) instead."); }
  }

  const available = Boolean(m.read.script?.path);
  const b = v?.bible ?? null;
  const build_ = v?.build ?? null;
  const failed = build_?.state === 'failed';
  const last = v?.versions[v.versions.length - 1];
  const chars = b ? m.characters.map((c) => b.characters[c.id]).filter((c): c is BibleCharacter => !!c) : [];
  const scriptQs = b ? visibleQuestions(b.open_questions, BIBLE_Q_SCRIPT) : [];
  const qOpen = b ? chars.reduce((a, c) => a + visibleQuestions(c.questions, BIBLE_Q_PER_CHARACTER).filter((q) => !q.answer).length, 0) + scriptQs.filter((q) => !q.answer).length : 0;
  // the same grouping and numbering as the printed edition (leads, supporting, featured; numbered in that order)
  const tiers = tierOf(chars.map((c) => ({ id: c.id, role: c.role, lines: c.speech.measured?.stats.lines ?? m.characters.find((x) => x.id === c.id)?.lines ?? 0 })));
  const list = (['lead', 'supporting', 'featured'] as const).flatMap((t) => chars.filter((c) => tiers.get(c.id) === t)).map((c, k) => ({ c, no: k + 1, tier: tiers.get(c.id) ?? 'featured' as Tier }));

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
          <div className="wr-bib-tools" role="toolbar" aria-label="Character Bible">
            {readOnly ? null : back !== null ? <button type="button" className="wr-ed-tool" onClick={undo} disabled={busy || building}>Undo last change</button> : null}
            {readOnly ? null : <button type="button" className="wr-ed-tool" onClick={build} disabled={busy || building || v?.buildsLeft === 0}
              title="A fresh reading of your script. Everything you edited or answered is kept.">{building ? 'Rebuilding…' : 'Rebuild'}</button>}
            <button type="button" className="wr-ed-tool" onClick={copy}>{copied ? '✓ Copied' : 'Copy as text'}</button>
            <a className="wr-ed-tool" href={`/writers/${m.roomId}/bible`} target="_blank" rel="noopener">View the printed edition</a>
            <button type="button" className="wr-ed-tool primary" onClick={print}>Download the Bible (PDF)</button>
            {!readOnly && v?.buildsLeft === 0 ? <span className="wr-muted" style={{ fontSize: 13 }}>Rebuild opens again tomorrow.</span> : null}
          </div>
          {changed ? <p className="wr-bib-quiet" role="status">Your next performance version will follow these changes.</p> : null}
          <article className="bp-surface wr-edition" aria-label={`${m.title}: Character Bible`}>
            <header className="wr-ed-head">
              <p className="bp-eyebrow bp-accent">{m.title} · Character Bible · Version {b.version}</p>
              <h3 className="bp-h2">The Story</h3>
            </header>
            {b.story.length || m.summary ? (
              <div className="bp-essay wr-ed-essay">
                {b.story.length ? b.story.map((c, k) => (
                  <p key={k} className={k === 0 ? 'bp-first' : undefined}>{tidySceneRefs(c.text)}{c.kind === 'our_reading' ? <span className="bp-dag" title="Our reading">†</span> : null}<SceneRef scenes={c.ev.map((e) => e.scene)} title={title} /></p>
                )) : <p className="bp-first">{m.summary}</p>}
              </div>
            ) : null}
            {scriptQs.length ? (
              <aside className="bp-box">
                <h4 className="bp-eyebrow bp-accent">Questions for the whole script</h4>
                <ol className="bp-qs">{scriptQs.map((q) => <Answer key={q.id} q={q} charId={null} onAnswer={onAnswer} />)}</ol>
              </aside>
            ) : null}
            {list.length ? (
              <>
                <h3 className="bp-h2 wr-ed-people">The people</h3>
                <Index list={list} />
                <div className="wr-ed-chapters">
                  {list.map(({ c, no, tier }) => <Chapter key={c.id} c={c} no={no} tier={tier} title={title} onSave={onSave} onAnswer={onAnswer} />)}
                </div>
              </>
            ) : null}
            <p className="bp-legend"><span className="bp-dag">†</span> Our reading of the page, yours to overrule. Numbers lead to the lines each sentence stands on; a scene plays the table read from there. Suggestions only: nothing here changes your script.</p>
          </article>
        </>
      ) : null}
      </div>
    </section>
    </ReadOnly.Provider>
  );
}
