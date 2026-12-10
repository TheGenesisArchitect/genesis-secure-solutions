'use client';
// Staff door of the Client Workspace (room "Client Workspace"): per client account, what the client sees right now plus
// the staff overlay: every asset with its client-ready and client-scoring switches (hidden and internal work marked),
// the notes and requests inbox, last visit, a link to the asset workstation and the asset's Files panel. Data:
// /api/console/client-workspace (staff only). Presentation mode = the same UI over synthetic accounts, read-only.
import { useCallback, useEffect, useState } from 'react';
import type { StaffAccountSummary, StaffAccountView, StaffAssetRow, RequestStatus } from '@/lib/client-workspace';
import type { RegProduction } from '@/lib/production-registry';
import { FilesPanel } from '@/components/enterprise/FilesPanel';

type Detail = { source: string; replica: boolean; role?: string; view: StaffAccountView; files: Record<string, RegProduction> };
const ET = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET' : 'no visit yet');
const regId = (id: string) => { const [, kind, ...rest] = id.split(':'); return kind === 'take' ? 'soundtrack' : rest.join(':'); };
const STATUS: RequestStatus[] = ['draft', 'acknowledged', 'in_progress', 'done', 'declined'];

export function ClientWorkspace({ present }: { present: boolean }) {
  const [list, setList] = useState<{ accounts: StaffAccountSummary[]; source: string; replica: boolean } | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [files, setFiles] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ asset: StaffAssetRow; why: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const pq = present ? '&view=present' : '';

  const loadList = useCallback(() => fetch(`/api/console/client-workspace?x=1${pq}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((j) => { if (j.replica !== Boolean(pq)) return; setErr(null); setList(j); setSel((s) => (j.accounts?.some((a: StaffAccountSummary) => a.key === s) ? s : j.accounts?.[0]?.key ?? null)); }).catch(() => setErr('The Client Workspace could not be read just now.')), [pq]);
  const loadOne = useCallback((k: string) => fetch(`/api/console/client-workspace?account=${encodeURIComponent(k)}${pq}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((j: Detail) => { if (j.replica === Boolean(pq) && j.view?.account.key === k) { setD(j); setErr(null); } }).catch(() => setErr('That account could not be read just now.')), [pq]);
  useEffect(() => { setSel(null); setD(null); void loadList(); }, [loadList]);
  useEffect(() => { if (sel) void loadOne(sel); }, [sel, loadOne]);

  const post = async (body: Record<string, unknown>) => {
    if (!sel || present) return;
    setBusy(true); setErr(null);
    const r = await fetch('/api/console/client-workspace', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: sel, ...body }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.status === 409 && j.internal) return j;
    if (!r.ok) setErr(j.error ?? 'Not saved.');
    await Promise.all([loadOne(sel), loadList()]);
    return j;
  };
  const toggleReady = async (a: StaffAssetRow, confirm_internal = false) => {
    const j = await post({ action: 'flag', asset: a.id, client_ready: !a.visible, confirm_internal });
    if (j?.internal && !confirm_internal) setConfirm({ asset: a, why: j.error });
  };

  if (err && !list) return <p className="cw-empty">{err}</p>;
  if (!list) return <p className="cw-empty" aria-busy="true">Reading the client portfolios…</p>;
  const v = d?.view;
  const canFlag = !present && (d?.role === 'admin' || d?.role === 'account_lead');

  return (
    <section className="cw" aria-label="Client Workspace">
      <aside className="cw-accounts" aria-label="Client accounts">
        <span className="fg-label">Clients{list.replica ? ' · presentation replica (synthetic)' : ''}</span>
        {!list.accounts.length ? <p className="ws-soft">No client accounts on record yet (the asset + tool registry lists them).</p> : null}
        {list.accounts.map((a) => (
          <button key={a.key} type="button" className={`cw-acct ${sel === a.key ? 'on' : ''}`} aria-pressed={sel === a.key} onClick={() => { setSel(a.key); setFiles(null); }}>
            <b>{a.name}</b>
            <span>{a.productions} production{a.productions === 1 ? '' : 's'} · {a.visible} of {a.assets} shown to the client</span>
            <span className="cw-acctmeta">{a.unread ? <em className="cw-unread">{a.unread} unread</em> : null}{a.open_requests ? <em>{a.open_requests} open request{a.open_requests === 1 ? '' : 's'}</em> : null}<i>Last visit {ET(a.last_visit)}</i></span>
            {!a.tenant_slug && !a.fixture ? <span className="cw-warn">No client members yet: the account needs a platform tenant</span> : null}
          </button>
        ))}
      </aside>

      <div className="cw-main">
        {!v ? <p className="cw-empty" aria-busy={!err}>{err ?? 'Opening the account…'}</p> : (
          <>
            <header className="cw-head">
              <div>
                <span className="fg-label">Client Workspace · {v.account.name}{d?.replica ? ' · synthetic replica' : ''}</span>
                <h2>{v.client.productions.length ? `The client sees ${v.client.productions.reduce((s, p) => s + p.assets.length, 0)} item${v.client.productions.reduce((s, p) => s + p.assets.length, 0) === 1 ? '' : 's'} across ${v.client.productions.length} production${v.client.productions.length === 1 ? '' : 's'}` : 'Nothing is shown to this client yet'}</h2>
                <p className="ws-soft">Last visit {ET(v.last_visit?.at)}{v.last_visit?.who ? ` · ${v.last_visit.who.name}` : ''} · {v.unread} unread note{v.unread === 1 ? '' : 's'} · by default the client sees only versions marked client-ready or delivered</p>
              </div>
              <div className="cw-headacts">
                {!present ? <a className="fg-btn" href={`/creative-studio?as=${encodeURIComponent(v.account.key)}`} target="_blank" rel="noreferrer">See exactly what the client sees ↗</a> : null}
                {!present && v.unread ? <button type="button" className="fg-btn" disabled={busy} onClick={() => void post({ action: 'read' })}>Mark notes read</button> : null}
                {!present ? v.account.drive.map((x) => <a key={x.id} className="ws-copy" href={`https://drive.google.com/drive/folders/${encodeURIComponent(x.id)}`} target="_blank" rel="noreferrer">{x.label} ↗</a>) : null}
              </div>
            </header>
            {err ? <p className="wf-msg" role="alert">{err}</p> : null}
            {confirm ? (
              <div className="wf-yes" role="alertdialog" aria-label="Release internal work">
                <p>{confirm.why} Releasing “{confirm.asset.label}” makes it visible to {v.account.name} now.</p>
                <div><button type="button" className="wf-yesbtn" onClick={() => { const a = confirm.asset; setConfirm(null); void toggleReady(a, true); }}>Yes, release it</button><button type="button" className="ws-copy" onClick={() => setConfirm(null)}>No</button></div>
              </div>
            ) : null}

            {v.productions.map((p) => (
              <article key={p.slug} className="cw-prod" aria-label={p.title}>
                <header>
                  <div><h3>{p.title}</h3><p className="ws-soft">{[p.kind, p.stage].filter(Boolean).join(' · ')}{p.summary ? ` · ${p.summary}` : ''}</p></div>
                  <span className="cw-count"><b>{p.visible}</b> shown · <b>{p.hidden}</b> hidden</span>
                </header>
                {p.client_links.length ? <p className="cw-links">{p.client_links.map((l) => <a key={l.href + l.label} href={l.href} target="_blank" rel="noreferrer">{l.label} ↗</a>)}</p> : null}
                {!p.assets.length ? <p className="ws-soft">No asset record yet for this production.</p> : (
                  <table className="cw-table">
                    <thead><tr><th>Asset</th><th>Version</th><th>Client sees it</th><th>Client scoring</th><th>Notes</th><th /></tr></thead>
                    <tbody>{p.assets.map((a) => {
                      const reg = d?.files?.[p.slug];
                      const hasFiles = !!reg?.assets?.find((x) => x.id === regId(a.id))?.tree?.length;
                      const key = a.id;
                      return (
                        <tr key={key} data-visible={a.visible} data-int={a.internal || undefined}>
                          <td><b>{a.label}</b><span className="ws-soft"> {a.kind}{a.status ? ` · ${a.status}` : ''}</span>{a.internal ? <em className="cw-int" title={a.internal_why ?? ''}>internal · {a.internal_why}</em> : null}</td>
                          <td>{a.version ?? '—'}</td>
                          <td><button type="button" className={`cw-switch ${a.visible ? 'on' : ''}`} role="switch" aria-checked={a.visible} disabled={!canFlag || busy} onClick={() => void toggleReady(a)} aria-label={`${a.label}: client sees it`}>{a.visible ? 'Shown' : 'Hidden'}</button>
                            {a.flag ? <span className="ws-soft cw-by"> by {a.flag.by}</span> : <span className="ws-soft cw-by"> default</span>}</td>
                          <td>{a.media ? <button type="button" className={`cw-switch ${a.flag?.scoring ? 'on' : ''}`} role="switch" aria-checked={!!a.flag?.scoring} disabled={!canFlag || busy || !a.visible} onClick={() => void post({ action: 'flag', asset: a.id, scoring: !a.flag?.scoring })} aria-label={`${a.label}: client scoring`}>{a.flag?.scoring ? 'Scoring' : 'Off'}</button> : <span className="ws-soft">not playable</span>}
                            {a.scores.length ? <span className="ws-soft"> · {a.scores.length} score{a.scores.length === 1 ? '' : 's'}</span> : null}</td>
                          <td>{a.comments || '—'}</td>
                          <td className="cw-acts">
                            {!present ? <a className="ws-copy" href={`/console/enterprise/mission?ws=${encodeURIComponent(p.slug)}&asset=${encodeURIComponent(regId(a.id))}`}>Workstation</a> : null}
                            {hasFiles && !present ? <button type="button" className="ws-copy" aria-expanded={files === key} onClick={() => setFiles(files === key ? null : key)}>Files</button> : null}
                          </td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                )}
                {files && files.startsWith(`${p.slug}:`) && d?.files?.[p.slug] ? <FilesPanel slug={p.slug} reg={d.files[p.slug]} assetId={regId(files)} role={d.role ?? null} /> : null}
              </article>
            ))}

            <div className="cw-lower">
              <section className="cw-inbox" aria-label="Requests and notes from the client">
                <span className="fg-label">Inbox · notes, requests, references, scores</span>
                {!v.inbox.length ? <p className="ws-soft">Nothing from the client yet.</p> : (
                  <ul>{v.inbox.slice(0, 40).map((x) => {
                    const req = x.kind === 'request' ? v.requests.find((r) => r.id === x.id) : null;
                    return (
                      <li key={x.kind + x.id} data-unread={x.unread || undefined}>
                        <span className="cw-kind">{x.kind}</span>
                        <div><b>{x.text}</b><span className="ws-soft">{x.who} · {ET(x.at)}{x.production ? ` · ${x.production}` : ''}</span>
                          {req?.detail ? <p className="cw-detail">{req.detail}</p> : null}</div>
                        {req ? (
                          <select aria-label="Request status" value={req.status} disabled={present || busy} onChange={(e) => void post({ action: 'request', id: req.id, status: e.target.value })}>
                            {STATUS.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
                          </select>
                        ) : null}
                      </li>
                    );
                  })}</ul>
                )}
                <p className="ws-soft cw-note">Client requests are drafts: nothing runs until someone at Genovus takes it on.</p>
              </section>
              <section className="cw-visits" aria-label="Visits">
                <span className="fg-label">Visits</span>
                {!v.visits.length ? <p className="ws-soft">No client visit recorded yet.</p> : <ul>{v.visits.map((x, i) => <li key={i}>{x.who.name} · {ET(x.at)}{x.path ? <span className="ws-soft"> · {x.path}</span> : null}</li>)}</ul>}
              </section>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
