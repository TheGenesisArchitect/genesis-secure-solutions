'use client';
// Share the room with a team for review (operator 2026-12-13). The writer (or staff) adds people by email, optionally
// with a first name; each gets a branded invite with one "Open the room" button and lands in this room signed in.
// Reviewers listen, read along, see Meet the Cast and the Character Bible, and leave notes. They cannot edit the
// bible, build it, make the room's choices or share further. "People with access" lists them with Remove.
import { useEffect, useId, useState, type FormEvent } from 'react';

type Person = { email: string; name: string; role: 'reviewer'; at: string };
type View = { downloads: boolean; people: Person[]; cap: number };
type Row = { email: string; name: string };
const FROM_KEY = 'wr-share-from';

export function Share({ roomId, title, initial, defaultFrom }: { roomId: string; title: string; initial: View; defaultFrom: string }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>(initial);
  const [rows, setRows] = useState<Row[]>([{ email: '', name: '' }]);
  const [from, setFrom] = useState(defaultFrom);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    try { const f = localStorage.getItem(FROM_KEY); if (f && !defaultFrom) setFrom(f); } catch { /* private mode */ }
  }, [defaultFrom]);

  async function post(body: Record<string, unknown>) {
    const r = await fetch('/api/writers/share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roomId, ...body }) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as (View & { error?: string; added?: string[]; skipped?: { email: string; why: string }[]; unsent?: string[] }) | null;
    if (!r || !r.ok || !j) return { ok: false as const, error: j?.error ?? 'Could not reach the room. Try again.' };
    setView({ downloads: j.downloads, people: j.people, cap: j.cap });
    return { ok: true as const, j };
  }

  async function invite(e: FormEvent) {
    e.preventDefault();
    const people = rows.map((r) => ({ email: r.email.trim(), name: r.name.trim() })).filter((r) => r.email);
    if (!people.length || busy) return;
    setBusy(true); setMsg(null);
    try { if (from.trim()) localStorage.setItem(FROM_KEY, from.trim()); } catch { /* private mode */ }
    const r = await post({ action: 'invite', people, from: from.trim() });
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    const added = r.j.added ?? [], unsent = r.j.unsent ?? [], skipped = r.j.skipped ?? [];
    const parts: string[] = [];
    if (added.length) parts.push(`Invitation${added.length > 1 ? 's' : ''} sent to ${added.filter((x) => !unsent.includes(x)).join(', ') || 'no one'}.`);
    if (unsent.length) parts.push(`${unsent.join(', ')} can open the room, but the email did not send; they can sign in at genovus.io/writers/join with that address.`);
    const already = skipped.filter((s) => s.why === 'already').map((s) => s.email);
    const owns = skipped.filter((s) => s.why === 'has_room').map((s) => s.email);
    if (already.length) parts.push(`${already.join(', ')} already ${already.length > 1 ? 'have' : 'has'} access.`);
    if (owns.length) parts.push(`${owns.join(', ')} already ${owns.length > 1 ? 'own' : 'owns'} this room.`);
    setMsg({ ok: unsent.length === 0, text: parts.join(' ') });
    setRows([{ email: '', name: '' }]);
  }

  async function remove(email: string) {
    setBusy(true); setMsg(null);
    const r = await post({ action: 'revoke', email });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: `${email} no longer has access.` } : { ok: false, text: r.error });
  }

  async function toggleDownloads(on: boolean) {
    setBusy(true); setMsg(null);
    const r = await post({ action: 'downloads', on });
    setBusy(false);
    if (!r.ok) setMsg({ ok: false, text: r.error });
  }

  const room = view.cap - view.people.length;
  return (
    <section className="wr-card wr-share" aria-labelledby={`${uid}-h`} id="wr-share">
      <div className="wr-head">
        <div>
          <p className="wr-eyebrow">Your team</p>
          <h2 id={`${uid}-h`}>Share for review</h2>
        </div>
        <button type="button" className="wr-btn primary small" aria-expanded={open} aria-controls={`${uid}-p`} onClick={() => setOpen((o) => !o)}>
          {open ? 'Close' : 'Share'}
        </button>
      </div>
      <p className="wr-soft" style={{ margin: 0 }}>
        {view.people.length ? `${view.people.length} ${view.people.length === 1 ? 'person' : 'people'} can review ${title}.` : `Invite your team to listen to ${title}, read along and leave you notes.`}
      </p>

      {open ? (
        <div id={`${uid}-p`} className="wr-share-panel">
          <form onSubmit={invite} className="wr-share-form">
            {rows.map((r, k) => (
              <div key={k} className="wr-share-row">
                <label className="wr-field">
                  <span>Email</span>
                  <input type="email" inputMode="email" autoComplete="off" required={k === 0} value={r.email} maxLength={200}
                    onChange={(e) => setRows(rows.map((x, j) => (j === k ? { ...x, email: e.target.value } : x)))} placeholder="name@company.com" />
                </label>
                <label className="wr-field">
                  <span>First name (optional)</span>
                  <input type="text" autoComplete="off" value={r.name} maxLength={40}
                    onChange={(e) => setRows(rows.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)))} />
                </label>
              </div>
            ))}
            {rows.length < Math.min(10, room) ? (
              <button type="button" className="wr-btn ghost small" onClick={() => setRows([...rows, { email: '', name: '' }])} style={{ alignSelf: 'flex-start' }}>+ Add another person</button>
            ) : null}
            <div className="wr-share-role">
              <span className="wr-role-chip">Reviewer</span>
              <span className="wr-muted">Listens, reads along, sees Meet the Cast and the Character Bible, and leaves you notes. Cannot edit, rebuild or share further.</span>
            </div>
            <label className="wr-field">
              <span>Your first name, as the invite shows it</span>
              <input type="text" value={from} maxLength={40} onChange={(e) => setFrom(e.target.value)} placeholder="So they know it is from you" />
            </label>
            <button type="submit" className="wr-btn primary" disabled={busy || room <= 0} aria-busy={busy} style={{ alignSelf: 'flex-start' }}>
              {busy ? 'Sending…' : 'Send invitations'}
            </button>
            {room <= 0 ? <p className="wr-muted" style={{ margin: 0 }}>This room has its {view.cap} reviewers. Remove someone to add another.</p> : null}
          </form>

          <label className="wr-share-switch">
            <input type="checkbox" checked={view.downloads} disabled={busy} onChange={(e) => toggleDownloads(e.target.checked)} />
            <span>Reviewers can download files (your original script)</span>
          </label>

          <div>
            <h3 className="wr-share-h">People with access</h3>
            {view.people.length ? (
              <ul className="wr-share-people">
                {view.people.map((p) => (
                  <li key={p.email}>
                    <span className="who"><b>{p.name}</b> <span className="wr-muted">{p.email}</span></span>
                    <span className="wr-role-chip">Reviewer</span>
                    <button type="button" className="wr-btn ghost small" onClick={() => remove(p.email)} disabled={busy} aria-label={`Remove ${p.email}`}>Remove</button>
                  </li>
                ))}
              </ul>
            ) : <p className="wr-muted" style={{ margin: 0 }}>Only you, so far.</p>}
          </div>
        </div>
      ) : null}
      {msg ? <p className={msg.ok ? 'wr-done-note' : 'wr-err'} role="status" aria-live="polite" style={{ margin: 0 }}>{msg.text}</p> : null}
    </section>
  );
}
