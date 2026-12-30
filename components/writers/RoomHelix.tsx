'use client';
// Helix in one room, then the room's next steps (manifest.copilot cards) and "Notes to the studio". A card with a known
// action asks the studio for it and says so once recorded. A note appears only once the server has stored it, whether
// it was typed here or saved from one of Helix's suggestions.
import { useId, useState, type FormEvent } from 'react';
import type { RoomManifest } from '@/lib/writers';
import { formatET } from '@/lib/writers-handlers';
import { useRoom } from './RoomState';
import { isRequestItem, type RequestItem } from './shared';
import type { Role } from '@/lib/writers-share';
import { SUGGEST, SUGGEST_EDIT } from '@/lib/writers-helix';
import { Helix } from './Helix';

const ASK: Record<RequestItem, string> = {
  request_bible: 'Request my Character Bible',
  request_teaser: 'Request a teaser',
  foley_all: 'Room sound for every scene',
  listening_room: 'Open a listening room',
};

function Card({ c }: { c: RoomManifest['copilot'][number] }) {
  const { state, send } = useRoom();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // The Character Bible is self-serve now (built on demand in the room), so its card opens it instead of asking us.
  if (c.action === 'request_bible') {
    return (
      <article className="wr-tip">
        <h3>Your Character Bible</h3>
        <p>Built from your pages in a few minutes, whenever you like: who each character is, how they talk, what they want and hide, and where the script could go deeper. Yours to edit; your script never changes.</p>
        <a href="#wr-bible" className="wr-btn primary small" style={{ alignSelf: 'flex-start' }}
          onClick={(e) => { const el = document.getElementById('wr-bible'); if (el) { e.preventDefault(); window.dispatchEvent(new Event('wr:open-bible')); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }}>
          Open your Character Bible
        </a>
      </article>
    );
  }
  const item = isRequestItem(c.action) ? c.action : null;
  const requested = item ? !!state.requests[item] : false;

  async function ask() {
    if (!item) return;
    setBusy(true); setErr(null);
    const r = await send({ action: 'request', item });
    setBusy(false);
    if (!r.ok) setErr(r.error);
  }

  return (
    <article className="wr-tip">
      <h3>{c.title}</h3>
      <p>{c.body}</p>
      {item ? (
        requested ? (
          <p className="wr-done-note" role="status">✓ Requested, the studio is on it</p>
        ) : (
          <button type="button" className="wr-btn primary small" onClick={ask} disabled={busy} aria-busy={busy} style={{ alignSelf: 'flex-start' }}>
            {busy ? 'Sending…' : ASK[item]}
          </button>
        )
      ) : null}
      {err ? <p className="wr-err" role="alert">{err}</p> : null}
    </article>
  );
}

const NOTE_MAX = 1000;
const when = (at: string) => { const t = Date.parse(at); return Number.isFinite(t) ? formatET(t) : null; };

function Notes({ m, role }: { m: RoomManifest; role: Role }) {
  const { state, send } = useRoom();
  const reviewer = role === 'reviewer';
  const [who, setWho] = useState('');
  const uid = useId();
  const [text, setText] = useState('');
  const [scene, setScene] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const titles = new Map(m.scenes.map((x) => [x.n, x.title]));
  const people = [...new Set(state.notes.map((n) => n.by).filter((x): x is string => !!x))];
  // the writer (and staff) can narrow the list to one person once more than one person has left notes
  const filterable = !reviewer && people.length > 1;
  const notes = [...state.notes].reverse().filter((n) => !filterable || !who || n.by === who);
  const empty = !text.trim();

  async function save(e: FormEvent) {
    e.preventDefault();
    if (empty || busy) return;
    setBusy(true); setStatus(null);
    const r = await send({ action: 'note', text, ...(scene ? { scene: Number(scene) } : {}) });
    setBusy(false);
    if (r.ok) { setText(''); setScene(''); setStatus({ ok: true, msg: reviewer ? 'Saved. The writer will see your note.' : 'Saved. The studio will see your note.' }); }
    else setStatus({ ok: false, msg: r.error });
  }

  return (
    <div className="wr-notes">
      <h3 id={`${uid}-h`}>{reviewer ? 'Notes to the writer' : 'Notes to the studio'}</h3>
      <form onSubmit={save} aria-labelledby={`${uid}-h`}>
        <label className="wr-note-label" htmlFor={`${uid}-t`}>Your note</label>
        <textarea
          id={`${uid}-t`}
          data-wr-note=""
          value={text}
          maxLength={NOTE_MAX}
          rows={4}
          onChange={(e) => setText(e.target.value)}
          aria-describedby={`${uid}-c`}
          placeholder={m.edit ? 'Anything else on your mind about the book' : 'A thought on a voice, a line or a scene'}
        />
        <small id={`${uid}-c`} className="wr-count">{text.length.toLocaleString('en-US')} / {NOTE_MAX.toLocaleString('en-US')}</small>
        {m.scenes.length ? (
          <label className="wr-field" htmlFor={`${uid}-s`}>
            <span>About a scene (optional)</span>
            <select id={`${uid}-s`} value={scene} onChange={(e) => setScene(e.target.value)}>
              <option value="">No particular scene</option>
              {m.scenes.map((x) => <option key={x.n} value={String(x.n)}>Scene {x.n}{x.title ? `: ${x.title}` : ''}</option>)}
            </select>
          </label>
        ) : null}
        <button type="submit" className="wr-btn primary" disabled={empty || busy} aria-busy={busy}>{busy ? 'Saving…' : 'Save note'}</button>
        <p className={status && !status.ok ? 'wr-err' : 'wr-done-note'} aria-live="polite" role="status">{status?.msg ?? ''}</p>
      </form>
      {filterable ? (
        <div className="wr-note-filter" role="group" aria-label="Show notes from">
          <button type="button" className={`wr-bib-chip${who ? '' : ' on'}`} aria-pressed={!who} onClick={() => setWho('')}>Everyone</button>
          {people.map((p) => <button key={p} type="button" className={`wr-bib-chip${who === p ? ' on' : ''}`} aria-pressed={who === p} onClick={() => setWho(p)}>{p}</button>)}
        </div>
      ) : null}
      {notes.length ? (
        <ol className="wr-note-list" aria-label="Saved notes, newest first">
          {notes.map((n) => (
            <li key={n.id}>
              <p>{n.text}</p>
              <span className="meta">
                {n.by ? <b className="wr-note-who">{n.by} · </b> : null}
                {n.scene !== undefined ? <>Scene {n.scene}{titles.get(n.scene) ? `: ${titles.get(n.scene)}` : ''} · </> : null}
                {when(n.at) ?? ''}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

export function RoomHelix({ m, role = 'owner', line }: { m: RoomManifest; role?: Role; line: string }) {
  const { send } = useRoom();
  return (
    <>
      <Helix surface="room" roomId={m.roomId} line={line} suggest={m.edit ? SUGGEST_EDIT : SUGGEST.room}
        saveNote={(n) => send({ action: 'note', text: n.text, ...(n.scene !== null ? { scene: n.scene } : {}) })} />
      <section className="wr-card wr-copilot" aria-label={role === 'reviewer' ? 'Notes' : 'Next steps and notes'}>
        {role === 'reviewer' ? null : m.copilot.map((c) => <Card key={c.id} c={c} />)}
        <Notes m={m} role={role} />
      </section>
    </>
  );
}
