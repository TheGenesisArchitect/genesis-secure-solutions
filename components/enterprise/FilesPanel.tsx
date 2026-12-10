'use client';
// FILES panel: one asset's file hierarchy from the registry's file index (studio PC + Drive), latest first, with search,
// client-ready / delivered badges, copy path, open in Drive, copy share link, reveal hash. "Upload to Drive folder" is
// admin only and never uploads from the browser: it asks the server for a plain summary (Helix ⇄ Mission Control
// mc_drive_upload), shows a Yes card that names the folder and who can see it, and on Yes queues an inbox request the
// studio PC executes (sharing is never changed). Queued / uploaded / failed status comes from the ledger. Staff only;
// hidden in presentation mode (the caller renders nothing there).
import { useMemo, useState } from 'react';
import { filesView, filterRows, fmtBytes, type FileRoot, type FileRow } from '@/lib/asset-files';
import type { RegProduction } from '@/lib/production-registry';

type Card = { summary: string; token: string } | null;
const ET = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET' : '—');
const copy = (t: string) => void navigator.clipboard?.writeText(t);

export function FilesPanel({ slug, reg, assetId, role }: { slug: string; reg: RegProduction; assetId: string; role: string | null }) {
  const fv = useMemo(() => filesView(reg, assetId, { role }), [reg, assetId, role]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [hash, setHash] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  const [, setPick] = useState<{ root: number; rel: string } | null>(null);
  const [card, setCard] = useState<Card>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!fv) return null;

  const mc = async (tool: string, args: Record<string, unknown>) => {
    const r = await fetch('/api/helix/mc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool, args }) });
    return (await r.json().catch(() => ({ ok: false, error: 'No answer.' }))) as { ok: boolean; error?: string; summary?: string; token?: string; done?: string; choices?: string[] };
  };
  const ask = async (root: number, rel: string) => {
    setPick({ root, rel }); setMsg(null); setCard(null); setBusy(true);
    const t = target || fv.targets[0]?.drive_id || '';
    const r = await mc('mc_drive_upload', { project: slug, asset: assetId, folder: t, file: rel });
    setBusy(false);
    if (r.ok && r.token && r.summary) setCard({ summary: r.summary, token: r.token });
    else setMsg(r.error ?? 'Could not plan that upload.');
  };
  const yes = async () => {
    if (!card) return;
    setBusy(true);
    const r = await mc('mc_confirm', { token: card.token });
    setBusy(false); setCard(null);
    setMsg(r.ok ? `${r.done ?? 'Queued.'} Status shows here after the studio PC's next pass.` : r.error ?? 'Not recorded.');
  };

  const roots = fv.roots;
  return (
    <section className="ws-files" aria-label={`Files · ${fv.title}`} data-helix-item={`Files · ${fv.title}`}
      data-helix-facts={roots.map((r) => `${r.label}: ${r.files} files, ${fmtBytes(r.bytes)}`).join('; ')}>
      <header className="wf-head">
        <div>
          <span className="fg-label">Files · {fv.title}</span>
          <p className="ws-soft">{fv.empty ? 'No file index on record for this asset yet.' : `${roots.reduce((s, r) => s + r.files, 0)} files across ${roots.length} location${roots.length === 1 ? '' : 's'} · latest first`}</p>
        </div>
        {!fv.empty ? <input className="wf-search" type="search" placeholder="Search name, version, sha256…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search files" /> : null}
      </header>

      {roots.map((r) => <Root key={r.i} r={r} q={q} open={open[r.i] ?? true} toggle={() => setOpen((o) => ({ ...o, [r.i]: !(o[r.i] ?? true) }))}
        hash={hash} setHash={setHash} canUpload={fv.can_upload && r.kind === 'local' && !r.missing} onUpload={(rel) => void ask(r.i, rel)} />)}

      {fv.can_upload ? (
        <div className="wf-upload">
          <label><span className="fg-label">Upload to Drive folder</span>
            <select value={target || fv.targets[0]?.drive_id} onChange={(e) => setTarget(e.target.value)}>
              {fv.targets.map((t) => <option key={t.drive_id} value={t.drive_id}>{t.label}{t.externality === 'SHARED_EXTERNALLY' ? ' · shared outside Genovus' : ''}</option>)}
            </select>
          </label>
          <button type="button" className="ws-copy wf-up" disabled={busy} onClick={() => void ask(roots.find((x) => x.kind === 'local' && !x.missing)!.i, '')}>Queue the whole package…</button>
          <span className="ws-soft">The studio PC copies it into Drive for Desktop. Nothing uploads from this browser; sharing never changes.</span>
        </div>
      ) : null}

      {card ? (
        <div className="wf-yes" role="alertdialog" aria-label="Confirm Drive upload">
          <p>{card.summary}</p>
          <div><button type="button" className="wf-yesbtn" disabled={busy} onClick={() => void yes()}>Yes, queue it</button><button type="button" className="ws-copy" onClick={() => { setCard(null); setPick(null); }}>No</button></div>
        </div>
      ) : null}
      {msg ? <p className="wf-msg" role="status">{msg}</p> : null}

      {fv.uploads.length ? (
        <div className="wf-ledger" aria-label="Drive uploads">
          <span className="fg-label">Drive uploads · from the ledger</span>
          <ul>{fv.uploads.map((u) => (
            <li key={u.request} data-status={u.status}><b>{u.status === 'uploaded' ? 'Uploaded' : u.status === 'failed' ? 'Failed' : u.status === 'cancelled' ? 'Withdrawn' : 'Queued'}</b>
              {' '}{u.source || 'whole package'} → {u.target_label ?? u.target} · {ET(u.done_at ?? u.at)}{u.by ? ` · by ${u.by}` : ''}{u.reason ? ` · ${u.reason}` : ''}{u.files ? ` · ${u.files} files` : ''}</li>
          ))}</ul>
        </div>
      ) : null}
    </section>
  );
}

function Root({ r, q, open, toggle, hash, setHash, canUpload, onUpload }: { r: FileRoot; q: string; open: boolean; toggle: () => void; hash: string | null; setHash: (k: string | null) => void; canUpload: boolean; onUpload: (rel: string) => void }) {
  const rows = filterRows(r.rows, q);
  const where = r.kind === 'local' ? r.path : r.href;
  return (
    <div className="wf-root" data-kind={r.kind}>
      <div className="wf-roothead">
        <button type="button" className="wf-twist" aria-expanded={open} onClick={toggle}>{open ? '▾' : '▸'}</button>
        <span className="wf-rootlabel"><i aria-hidden>{r.kind === 'local' ? '▣' : '◫'}</i>{r.kind === 'local' ? 'Studio PC' : 'Drive'} · {r.label}</span>
        <span className="ws-soft">{r.missing ? 'not found on the studio PC' : `${r.files} files · ${fmtBytes(r.bytes)}`}{r.truncated ? ' · list capped' : ''}</span>
        {r.externality === 'SHARED_EXTERNALLY' ? <em className="wf-shared" title="This Drive folder is shared outside Genovus">shared{r.shared_with ? ` · ${r.shared_with}` : ' outside'}</em> : null}
        <span className="wf-acts">
          {r.kind === 'local' && where ? <button type="button" className="ws-copy" onClick={() => copy(where)}>Copy path</button> : null}
          {r.href ? <a className="ws-copy" href={r.href} target="_blank" rel="noreferrer">Open in Drive ↗</a> : null}
          {r.href ? <button type="button" className="ws-copy" onClick={() => copy(r.href!)}>Copy share link</button> : null}
        </span>
      </div>
      {r.source || r.captured_at ? <p className="wf-src ws-soft">{r.source}{r.captured_at ? ` · captured ${ET(r.captured_at)}` : ''}</p> : null}
      {open ? (
        <ul role="tree" className="wf-tree">
          {rows.map((x) => <Row key={x.key} x={x} root={r} hash={hash} setHash={setHash} canUpload={canUpload} onUpload={onUpload} />)}
          {!rows.length ? <li className="ws-soft">{q ? 'No file matches.' : 'Empty.'}</li> : null}
        </ul>
      ) : null}
    </div>
  );
}

function Row({ x, root, hash, setHash, canUpload, onUpload }: { x: FileRow; root: FileRoot; hash: string | null; setHash: (k: string | null) => void; canUpload: boolean; onUpload: (rel: string) => void }) {
  const full = root.kind === 'local' && root.path ? `${root.path}/${x.rel}` : null;
  return (
    <li role="treeitem" aria-selected={false} className="wf-row">
      <span className="wf-name" title={x.rel}>{x.dir ? <span className="wf-dir">{x.dir}/</span> : null}{x.name}</span>
      <span className="wf-badges">{x.badges.map((b) => <em key={b} className={`wf-b wf-b-${b}`}>{b}</em>)}{x.version ? <em className="wf-b">{x.version}</em> : null}</span>
      <span className="wf-meta">{fmtBytes(x.size)} · {ET(x.modified)}</span>
      <span className="wf-acts">
        {full ? <button type="button" className="ws-copy" onClick={() => copy(full)}>Copy path</button> : null}
        {x.href ? <a className="ws-copy" href={x.href} target="_blank" rel="noreferrer">Open in Drive ↗</a> : null}
        {x.href ? <button type="button" className="ws-copy" onClick={() => copy(x.href!)}>Copy share link</button> : null}
        {root.kind === 'local' ? <button type="button" className="ws-copy" aria-expanded={hash === x.key} onClick={() => setHash(hash === x.key ? null : x.key)}>Reveal hash</button> : null}
        {canUpload && !x.folder ? <button type="button" className="ws-copy wf-up" onClick={() => onUpload(x.rel)}>Upload…</button> : null}
      </span>
      {hash === x.key ? <code className="wf-hash">{x.sha256 ? `sha256 ${x.sha256}` : `sha256 not recorded (${x.hash ?? 'pending'})`}</code> : null}
    </li>
  );
}
