'use client';
// Helix Notes, in the Enterprise console: every idea, action item, question and risk Helix captured, each one with a
// move. Plan it (the build agent drafts a plan), Send to an agent (a Mission Control work order, behind a Yes card;
// it stays a draft until the operator approves it), Ask Helix, Start, Done, Dismiss. A note that became an order shows
// that order's live state, and the operator can approve or decline it right here. Staff only; not shown while presenting.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { helixAsk } from '@/components/HelixDrawer';
import { GROUP_LABEL, KIND_LABEL, LANES, SOURCE, STALE_DAYS, ageDays, groupNotes, notesHeadline, orderFromNote, orderLine, type Group, type NoteRow, type OrderState } from '@/lib/helix-notes-room';

type Snap = { notes: NoteRow[]; orders: OrderState[]; projects: { slug: string; title: string }[]; snapshot_at: string | null };
type Card = { summary: string; token: string; tool: string } | null;
type Undo = { token: string; until: number; text: string } | null;
// a card's message and Undo live in the room, not the card: a Yes moves the note to another column (a new card)
type Flash = { msg?: { ok: boolean; text: string } | null; undo?: Undo };
const ORDER: Group[] = ['move', 'agent', 'progress', 'done'];
const age = (iso: string) => { const d = ageDays(iso); return d === 0 ? 'today' : d === 1 ? '1 day' : `${d} days`; };

export function HelixNotesRoom({ present }: { present: boolean }) {
  const [s, setS] = useState<Snap | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [flash, setFlashAll] = useState<Record<string, Flash>>({});
  const [clear, setClear] = useState<'idle' | 'ask' | 'busy' | string>('idle');
  const clearOld = async () => {
    setClear('busy');
    const r = await fetch('/api/console/helix-notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'bulk_done', keep_days: 3 }) }).then((x) => x.json()).catch(() => ({ ok: false }));
    setClear(r.ok ? `Marked ${r.count} older notes done. Reopen any from Done.` : (r.error ?? 'That didn’t work.'));
    if (r.ok) await load();
  };
  const setFlash = useCallback((id: string, f: Flash) => setFlashAll((m) => ({ ...m, [id]: { ...m[id], ...f } })), []);
  const load = useCallback(async () => {
    const r = await fetch('/api/console/helix-notes', { cache: 'no-store' }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (!r?.ok || !j) { setErr(j?.error ?? 'Helix notes are unreachable right now.'); return; }
    setErr(null); setS(j);
  }, []);
  useEffect(() => { if (!present) void load(); }, [present, load]);
  // the build agent drafts after the response: look again shortly while any note is with it
  useEffect(() => {
    if (!s?.notes.some((n) => n.status === 'drafting' || n.status === 'handed_off')) return;
    const t = setTimeout(() => void load(), 6000);
    return () => clearTimeout(t);
  }, [s, load]);

  const orders = useMemo(() => new Map((s?.orders ?? []).map((o) => [o.order, o])), [s]);
  const groups = useMemo(() => groupNotes(s?.notes ?? [], orders), [s, orders]);

  if (present) return <div className="fg-state">Helix notes are staff only and are not shown while presenting.</div>;
  if (err) return <div className="fg-state">{err}</div>;
  if (!s) return <div className="fg-state">Reading Helix notes…</div>;

  return (
    <section className="fg-instrument cb hn" data-helix-item="Helix notes" data-helix-facts={`${notesHeadline(groups)}. Oldest needing a move: ${groups.move.slice(0, 3).map((n) => n.text).join(' | ')}`}>
      <header className="cb-head">
        <span className="fg-label">Helix notes</span>
        <b className="cb-headline">{groups.move.length ? `${groups.move.length} note${groups.move.length > 1 ? 's' : ''} to move` : 'Every note has a move'}</b>
        <span className="fg-label">{notesHeadline(groups)}</span>
        {clear === 'ask' ? <span className="cb-acts"><span className="fg-label">Mark every open note older than 3 days done?</span><button type="button" className="fg-btn sm cb-ask" onClick={() => void clearOld()}>Yes, mark them done</button><button type="button" className="fg-btn sm" onClick={() => setClear('idle')}>No</button></span>
          : clear === 'idle' ? <button type="button" className="fg-btn sm" onClick={() => setClear('ask')}>Keep the last 3 days, mark older done…</button>
          : <span className="fg-label" role="status">{clear === 'busy' ? 'Marking…' : clear}</span>}
      </header>
      {ORDER.map((g) => {
        const list = groups[g];
        if (!list.length || (g === 'done' && !showDone)) return null;
        return (
          <div key={g} className="hn-group">
            <h2 className="fg-label hn-gh">{GROUP_LABEL[g].title} · {list.length} <span>{GROUP_LABEL[g].sub}</span></h2>
            <ol className="cb-list">{list.map((n) => <NoteCard key={n.id} n={n} live={n.work?.order ? orders.get(n.work.order.id) : undefined} projects={s.projects} reload={load} flash={flash[n.id] ?? {}} setFlash={(f) => setFlash(n.id, f)} />)}</ol>
          </div>
        );
      })}
      {groups.done.length ? <button type="button" className="fg-btn sm cb-more" onClick={() => setShowDone((v) => !v)}>{showDone ? 'Hide done' : `Show ${groups.done.length} done or dismissed`}</button> : null}
      {!s.notes.length ? <div className="fg-state">No notes yet. When Helix can&rsquo;t answer something, or you say &ldquo;make a note&rdquo;, it lands here with a move.</div> : null}
    </section>
  );
}

function NoteCard({ n, live, projects, reload, flash, setFlash }: { n: NoteRow; live?: OrderState; projects: Snap['projects']; reload: () => Promise<void>; flash: Flash; setFlash: (f: Flash) => void }) {
  const w = n.work;
  const plan = w?.title && !w.error ? w : null;
  const draft = orderFromNote(n);
  const [busy, setBusy] = useState(false);
  const msg = flash.msg ?? null, undo = flash.undo ?? null;
  const setMsg = (m: Flash['msg']) => setFlash({ msg: m });
  const setUndo = (u: Undo) => setFlash({ undo: u });
  const [sending, setSending] = useState(false);
  const [project, setProject] = useState(projects.some((p) => p.slug === 'enterprise') ? 'enterprise' : projects[0]?.slug ?? '');
  const [lane, setLane] = useState<string>(draft.lane);
  const [card, setCard] = useState<Card>(null);
  const src = n.chapter ? SOURCE[n.chapter] : undefined;
  // "untouched" only while nobody has moved it (not started, not sent to an agent)
  const old = ageDays(n.created_at) >= STALE_DAYS && ['new', 'drafted', 'failed'].includes(n.status) && !w?.order;

  const post = async (body: Record<string, unknown>) => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/console/helix-notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: n.id, ...body }) });
      return (await r.json().catch(() => ({ ok: false, error: 'No answer.' }))) as Record<string, unknown> & { ok: boolean; error?: string };
    } finally { setBusy(false); }
  };
  const act = async (body: Record<string, unknown>, ok: string) => {
    const r = await post(body);
    setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: r.error ?? 'That didn’t work.' });
    if (r.ok) await reload();
  };
  const propose = async (tool: string) => {
    const r = await post({ action: 'propose', tool, project, lane });
    if (r.ok && r.token) { setCard({ summary: String(r.summary), token: String(r.token), tool }); setSending(false); }
    else setMsg({ ok: false, text: r.error ?? 'Couldn’t put that together.' });
  };
  const yes = async () => {
    if (!card) return;
    const r = await post({ action: 'confirm', token: card.token });
    setCard(null);
    setMsg(r.ok ? { ok: true, text: String(r.done ?? 'Recorded.') } : { ok: false, text: r.error ?? 'Nothing was recorded.' });
    if (r.ok && r.undo) setUndo({ token: String(r.undo), until: Date.parse(String(r.undo_until)) || Date.now() + 600_000, text: card.tool === 'mc_draft_order' ? 'Undo the order' : 'Undo' });
    if (r.ok) await reload();
  };
  const doUndo = async () => {
    if (!undo) return;
    const r = await post({ action: 'undo', token: undo.token });
    setUndo(null);
    setMsg(r.ok ? { ok: true, text: String(r.done ?? 'Undone.') } : { ok: false, text: r.error ?? 'Couldn’t undo.' });
    if (r.ok) await reload();
  };
  const ask = () => helixAsk({ question: `About this Helix note (${KIND_LABEL[n.kind] ?? 'note'}, ${age(n.created_at)} old): “${n.text}”. What is it about, what would answering or doing it take, and who in the enterprise should own it?${plan ? ` The build agent's plan: ${plan.title}.` : ''}`, context: 'Helix notes room' });
  const isDraft = live?.state === 'draft';

  return (
    <li className="cb-card hn-card" data-kind={n.kind === 'risk' ? 'blocked' : n.kind === 'question' ? 'call' : old ? 'you' : 'eng'}>
      <div className="cb-meta">
        <span className="cb-kind">{KIND_LABEL[n.kind] ?? 'Note'}</span>
        <span>{src?.label ?? (n.chapter || 'Helix')}{n.tenant ? ` · ${n.tenant}` : ''}</span>
        <span className={old ? 'hn-old' : undefined}>{age(n.created_at)}{old ? ' · untouched' : ''}</span>
      </div>
      <b className="cb-title">{plan ? plan.title : n.text}</b>
      {plan ? <span className="cb-why">“{n.text}”</span> : null}
      {n.status === 'drafting' || n.status === 'handed_off' ? <span className="cb-why">The build agent is drafting a plan…</span> : null}
      {n.status === 'failed' ? <span className="cb-why hn-bad">The build agent couldn’t plan this one{w?.error ? `: ${w.error}` : ''}.</span> : null}
      {plan ? (
        <details className="hn-plan">
          <summary>Plan · {plan.area} · effort {plan.effort}</summary>
          {plan.summary ? <p>{plan.summary}</p> : null}
          {plan.steps?.length ? <ol>{plan.steps.map((x) => <li key={x}>{x}</li>)}</ol> : null}
          {plan.acceptance?.length ? <p><b>Done when:</b> {plan.acceptance.join('; ')}</p> : null}
          {plan.risks?.length ? <p><b>Open questions:</b> {plan.risks.join('; ')}</p> : null}
        </details>
      ) : null}
      {w?.order ? <blockquote className="cb-hl"><span className="fg-label">Mission Control · sent by {w.order.by}</span>{orderLine(w.order, live)}</blockquote> : null}

      {card ? (
        <div className="hn-yes" role="group" aria-label="Confirm">
          <span>{card.summary}</span>
          <span className="cb-acts"><button type="button" className="fg-btn sm cb-ask" disabled={busy} onClick={() => void yes()}>Yes, record it</button><button type="button" className="fg-btn sm" disabled={busy} onClick={() => setCard(null)}>No</button></span>
        </div>
      ) : sending ? (
        <div className="hn-yes" role="group" aria-label="Send to an agent">
          <span>Mission Control gets a draft work order: “{draft.title}”. Nothing runs until the operator approves it.</span>
          <span className="cb-acts">
            <label className="fg-label">Project <select value={project} onChange={(e) => setProject(e.target.value)}>{projects.map((p) => <option key={p.slug} value={p.slug}>{p.title}</option>)}</select></label>
            <label className="fg-label">Lane <select value={lane} onChange={(e) => setLane(e.target.value)}>{LANES.map((l) => <option key={l} value={l}>{l === 'rnd' ? 'R&D' : l}</option>)}</select></label>
            <button type="button" className="fg-btn sm cb-ask" disabled={busy || !project} onClick={() => void propose('mc_draft_order')}>Draft the order</button>
            <button type="button" className="fg-btn sm" onClick={() => setSending(false)}>Cancel</button>
          </span>
        </div>
      ) : (
        <div className="cb-acts">
          {src && src.href !== '/console/enterprise/notes' ? <a className="fg-btn sm" href={src.href}>Open {src.label}</a> : null}
          <button type="button" className="fg-btn sm cb-ask" onClick={ask}>Ask Helix</button>
          {!w?.order && !['done', 'dismissed'].includes(n.status) ? <button type="button" className="fg-btn sm" disabled={busy || !projects.length} title={projects.length ? 'Helix drafts a work order in Mission Control; nothing runs until you approve it' : 'Mission Control isn’t reachable right now'} onClick={() => setSending(true)}>Send to an agent</button> : null}
          {['new', 'failed'].includes(n.status) && !plan ? <button type="button" className="fg-btn sm" disabled={busy} onClick={() => void act({ action: 'plan' }, 'With the build agent: the plan appears here in a few seconds.')}>{n.status === 'failed' ? 'Plan it again' : 'Plan it'}</button> : null}
          {isDraft ? <button type="button" className="fg-btn sm cb-ask" disabled={busy} onClick={() => void propose('mc_approve_order')}>Approve order</button> : null}
          {isDraft ? <button type="button" className="fg-btn sm" disabled={busy} onClick={() => void propose('mc_decline_order')}>Decline order</button> : null}
          {['new', 'drafted', 'failed'].includes(n.status) ? <button type="button" className="fg-btn sm" disabled={busy} onClick={() => void act({ action: 'status', status: 'in_progress' }, 'Started: it’s in progress.')}>Start</button> : null}
          {['in_progress', 'accepted'].includes(n.status) ? <button type="button" className="fg-btn sm" disabled={busy} onClick={() => void act({ action: 'status', status: 'done' }, 'Marked done.')}>Done</button> : null}
          {!['done', 'dismissed'].includes(n.status) ? <button type="button" className="fg-btn sm" disabled={busy} onClick={() => void act({ action: 'status', status: 'dismissed' }, 'Dismissed. Reopen it from Done if you need it.')}>Dismiss</button>
            : <button type="button" className="fg-btn sm" disabled={busy} onClick={() => void act({ action: 'status', status: 'new' }, 'Reopened.')}>Reopen</button>}
          {undo && undo.until > Date.now() ? <button type="button" className="fg-btn sm" disabled={busy} onClick={() => void doUndo()}>{undo.text}</button> : null}
        </div>
      )}
      {msg ? <span className={msg.ok ? 'hn-msg' : 'hn-msg hn-bad'} role="status">{msg.text}</span> : null}
    </li>
  );
}
