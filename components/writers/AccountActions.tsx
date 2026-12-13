'use client';
// Staff controls in /console/writers: move a writer account to its real email, release a built room to a project, and
// (living rooms) publish / discard / roll back revisions of a released room.
// Both call the staff-only POST /api/writers/accounts (same-origin JSON); errors are shown as the server words them.
import { useState } from 'react';
import { useRouter } from 'next/navigation';

async function call(body: Record<string, string>): Promise<string | null> {
  try {
    const res = await fetch('/api/writers/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    return j.error ?? `Failed (error ${res.status}).`;
  } catch { return 'Could not reach the server.'; }
}

export function MoveAccount({ accountId, emails }: { accountId: string; emails: string[] }) {
  const router = useRouter();
  const [from, setFrom] = useState(emails[0] ?? '');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm(`Move this account from ${from} to ${to}? Every project stays; ${from} loses access.`)) return;
    setBusy(true); setMsg(null);
    const err = await call({ action: 'move', accountId, from, to });
    setBusy(false);
    setMsg(err ? { ok: false, t: err } : { ok: true, t: `Moved to ${to}.` });
    if (!err) { setTo(''); router.refresh(); }
  }
  return (
    <form onSubmit={go} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
      <label className="field" style={{ minWidth: 200 }}>
        <span>From (stand-in)</span>
        <select className="input" value={from} onChange={(e) => setFrom(e.target.value)}>{emails.map((x) => <option key={x}>{x}</option>)}</select>
      </label>
      <label className="field" style={{ minWidth: 220 }}>
        <span>To (writer&rsquo;s real email)</span>
        <input className="input" type="email" required value={to} onChange={(e) => setTo(e.target.value)} />
      </label>
      <button className="btn small" type="submit" disabled={busy || !to}>{busy ? 'Moving…' : 'Move account'}</button>
      {msg ? <span role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : ''} style={{ color: msg.ok ? undefined : 'var(--bad, #e5484d)', fontSize: 13 }}>{msg.t}</span> : null}
    </form>
  );
}

export function ReleaseProject({ accountId, projectId, roomId }: { accountId: string; projectId: string; roomId: string | null }) {
  const router = useRouter();
  const [room, setRoom] = useState(roomId ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const x = await call({ action: 'release', accountId, projectId, roomId: room.trim() });
    setBusy(false);
    if (x) setErr(x); else router.refresh();
  }
  return (
    <form onSubmit={go} className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <label className="sr-only" htmlFor={`room-${projectId}`}>Room id</label>
      <input id={`room-${projectId}`} className="input" style={{ width: 170, fontFamily: 'var(--mono)', fontSize: 12 }} placeholder="room id" value={room} onChange={(e) => setRoom(e.target.value)} required />
      <button className="btn small primary" type="submit" disabled={busy || !room.trim()}>{busy ? 'Releasing…' : 'Release to writer'}</button>
      {err ? <span role="alert" style={{ color: 'var(--bad, #e5484d)', fontSize: 12 }}>{err}</span> : null}
    </form>
  );
}

/** One-click staff decision on a Reviewer Agent recommendation (calibration mode). */
export function ReviewDecision({ accountId, projectId }: { accountId: string; projectId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<'approve' | 'hold' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function go(action: 'approve' | 'hold') {
    setBusy(action); setErr(null);
    const x = await call({ action, accountId, projectId });
    setBusy(null);
    if (x) setErr(x); else router.refresh();
  }
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <button type="button" className="btn small primary" disabled={!!busy} onClick={() => go('approve')}>{busy === 'approve' ? 'Approving…' : 'Approve'}</button>
      <button type="button" className="btn small" disabled={!!busy} onClick={() => go('hold')}>{busy === 'hold' ? 'Holding…' : 'Hold'}</button>
      {err ? <span role="alert" style={{ color: 'var(--bad, #e5484d)', fontSize: 12 }}>{err}</span> : null}
    </div>
  );
}

/** Living rooms (staff): a released room's staged revision (Preview / Publish / Discard) and Roll back. The writer keeps
 *  hearing the live version until Publish; old versions' media are never deleted. */
export function RevisionActions({ accountId, projectId, roomId, live, staged, rollbackTo }: {
  accountId: string; projectId: string; roomId: string; live: string; staged: { version: string; summary: string } | null; rollbackTo: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function go(action: 'publish_revision' | 'discard_revision' | 'rollback_revision', ask: string) {
    if (!window.confirm(ask)) return;
    setBusy(action); setErr(null);
    const x = await call({ action, accountId, projectId });
    setBusy(null);
    if (x) setErr(x); else router.refresh();
  }
  if (!staged && !rollbackTo) return null;
  return (
    <div style={{ display: 'grid', gap: 6, fontSize: 12 }}>
      {staged ? (
        <>
          <span><b>Revision {staged.version} ready</b>{staged.summary ? <span className="muted"> · {staged.summary}</span> : null}</span>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <a className="btn small" href={`/writers/${roomId}?rev=next`} target="_blank" rel="noreferrer">Preview</a>
            <button type="button" className="btn small primary" disabled={!!busy} onClick={() => go('publish_revision', `Publish ${staged.version}? The writer's room switches from ${live} to ${staged.version} and shows a small Updated note.`)}>{busy === 'publish_revision' ? 'Publishing…' : 'Publish revision'}</button>
            <button type="button" className="btn small" disabled={!!busy} onClick={() => go('discard_revision', `Discard staged ${staged.version}? The writer keeps ${live}.`)}>{busy === 'discard_revision' ? 'Discarding…' : 'Discard'}</button>
          </div>
        </>
      ) : null}
      {rollbackTo ? (
        <div><button type="button" className="btn small" disabled={!!busy} onClick={() => go('rollback_revision', `Roll the writer's room back from ${live} to ${rollbackTo}?`)}>{busy === 'rollback_revision' ? 'Rolling back…' : `Roll back to ${rollbackTo}`}</button></div>
      ) : null}
      {err ? <span role="alert" style={{ color: 'var(--bad, #e5484d)' }}>{err}</span> : null}
    </div>
  );
}
