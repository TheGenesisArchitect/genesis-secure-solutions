'use client';
// Project Grid (GEN-PROJECT-GRID-016 P0-B): the Client Studio cockpit over a SYNTHETIC, client-neutral registry
// (lib/grid-fixture.ts). Tree left, working canvas middle, Inspector right, activity/decision rail below. "View as"
// projects the tree through each role's visibility (G03/G04): billing sees invoices without raw assets, a reviewer sees
// only review versions, staff-only nodes disappear for both. Helix stays the one existing dock: nothing here adds another.
// No DB, Blob, uploads or payments; every invoice is a watermarked draft in integer cents.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  GRID_ACCOUNTS, GRID_LABEL, GRANT_VIEW, ROLE_COPY, bytes, capacityPlan, freshness, invoiceTotals, projectView, usd, utc,
  type GridProject, type GridRole, type ViewNode,
} from '@/lib/grid-fixture';

const ROLES: GridRole[] = ['staff', 'reviewer', 'billing'];
const STAGES: GridProject['stage'][] = ['intake', 'development', 'production', 'review', 'delivery'];
const ROLE_RULE: Record<GridRole, string> = {
  staff: 'Everything in the project, including staff-only workbench, sources, receipts and the staff cost ledger.',
  reviewer: 'Only the Collaboration Sandbox: approved review versions, time-pinned feedback and approvals. No sources, money or internal notes.',
  billing: 'Only commission terms, milestones and invoices. No raw assets, review media, internal notes or the staff cost ledger.',
};

const TREE_MIN = 200, TREE_MAX = 420;
const clampW = (w: number) => Math.min(TREE_MAX, Math.max(TREE_MIN, Math.round(w)));
type Row = { n: ViewNode; level: number; parent: string | null; pos: number; size: number };

function rootFor(p: GridProject, role: GridRole): ViewNode {
  const kids = projectView(p.tree, role);
  const total = { files: 0, versions: 0, bytes: 0, fresh: '' };
  for (const c of kids) { total.files += c.total.files; total.versions += c.total.versions; total.bytes += c.total.bytes; if (c.total.fresh > total.fresh) total.fresh = c.total.fresh; }
  return { id: p.slug, label: p.name, visibility: 'explicit project grants', visibleTo: ROLES, files: 0, versions: 0, bytes: 0, fresh: total.fresh,
    permission: 'Project members only (explicit, revocable grants)', view: 'project', children: kids, total };
}
function rows(nodes: ViewNode[], open: Set<string>, level = 1, parent: string | null = null, out: Row[] = []): Row[] {
  nodes.forEach((n, i) => { out.push({ n, level, parent, pos: i + 1, size: nodes.length }); if (n.children && open.has(n.id)) rows(n.children, open, level + 1, n.id, out); });
  return out;
}
function pathTo(n: ViewNode, id: string): ViewNode[] | null {
  if (n.id === id) return [n];
  for (const c of n.children ?? []) { const p = pathTo(c, id); if (p) return [n, ...p]; }
  return null;
}
const countAll = (ns: { children?: unknown[] }[]): number => ns.reduce((s, n) => s + 1 + countAll((n.children ?? []) as { children?: unknown[] }[]), 0);

function Lock({ locked }: { locked: boolean }) {
  return locked ? (
    <span className="pg-lock" title="Staff only · locked to clients">
      <svg viewBox="0 0 12 14" width="10" height="12" aria-hidden><rect x="1" y="6" width="10" height="7" rx="1.5" fill="currentColor" /><path d="M3.5 6V4a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      <span className="fg-sr">locked, staff only</span>
    </span>
  ) : <span className="pg-shared" title="Shared with granted project roles"><span className="fg-sr">shared with granted roles</span></span>;
}

export function ProjectGrid({ present }: { present: boolean }) {
  const [acctId, setAcct] = useState(GRID_ACCOUNTS[0].id);
  const acct = GRID_ACCOUNTS.find((a) => a.id === acctId) ?? GRID_ACCOUNTS[0];
  const [projId, setProj] = useState(acct.projects[0].id);
  const p = acct.projects.find((x) => x.id === projId) ?? acct.projects[0];
  const [role, setRole] = useState<GridRole>('staff');
  const root = useMemo(() => rootFor(p, role), [p, role]);
  const [open, setOpen] = useState<Set<string>>(() => new Set([p.slug]));
  const [sel, setSel] = useState<string>(p.slug);
  const [focusId, setFocusId] = useState<string>(p.slug);
  const [ver, setVer] = useState(0);
  const items = useRef(new Map<string, HTMLLIElement>());
  const kbd = useRef(false);
  const [treeW, setTreeW] = useState(250);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const staffView = role === 'staff';
  const showInternal = staffView && !present;

  // A new project or role starts from the project root: a node hidden from the new role never stays selected.
  const reset = (slug: string) => { setOpen(new Set([slug])); setSel(slug); setFocusId(slug); setVer(0); };
  const pickAccount = (id: string) => { const a = GRID_ACCOUNTS.find((x) => x.id === id)!; setAcct(id); setProj(a.projects[0].id); reset(a.projects[0].slug); };
  const pickProject = (id: string) => { const x = acct.projects.find((q) => q.id === id)!; setProj(id); reset(x.slug); };
  const pickRole = (r: GridRole) => { setRole(r); reset(p.slug); };

  const list = useMemo(() => rows([root], open), [root, open]);
  const allRows = useMemo(() => rows([root], new Set(countIds(root))), [root]);
  const node = (pathTo(root, sel) ?? [root]).slice(-1)[0];
  const parentOf = pathTo(root, sel)?.slice(-2, -1)[0];
  const hidden = countAll(p.tree) - countAll(root.children ?? []);

  useEffect(() => { if (kbd.current) { items.current.get(focusId)?.focus(); kbd.current = false; } }, [focusId]);

  const select = (id: string) => {
    const path = pathTo(root, id);
    if (!path) return;
    setOpen((o) => { const s = new Set(o); path.slice(0, -1).forEach((x) => s.add(x.id)); return s; });
    setSel(id); setFocusId(id); setVer(0);
  };
  const toggle = (id: string, to?: boolean) => setOpen((o) => { const s = new Set(o); if (to ?? !s.has(id)) s.add(id); else s.delete(id); return s; });

  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[role=treeitem]')?.dataset.id ?? focusId;
    const i = list.findIndex((r) => r.n.id === id);
    if (i < 0) return;
    const r = list[i];
    const move = (j: number) => { const t = list[Math.max(0, Math.min(list.length - 1, j))]; kbd.current = true; setFocusId(t.n.id); };
    switch (e.key) {
      case 'ArrowDown': move(i + 1); break;
      case 'ArrowUp': move(i - 1); break;
      case 'Home': move(0); break;
      case 'End': move(list.length - 1); break;
      case 'ArrowRight':
        if (r.n.children) { if (!open.has(r.n.id)) toggle(r.n.id, true); else move(i + 1); }
        break;
      case 'ArrowLeft':
        if (r.n.children && open.has(r.n.id)) toggle(r.n.id, false);
        else if (r.parent) { kbd.current = true; setFocusId(r.parent); }
        break;
      case 'Enter': case ' ': setSel(r.n.id); setVer(0); break;
      default: return;
    }
    e.preventDefault();
  };

  const renderItems = (ns: ViewNode[], level: number) => ns.map((n, i) => {
    const kids = n.children;
    const isOpen = !!kids && open.has(n.id);
    const locked = n.visibleTo.length === 1;
    return (
      <li key={n.id} role="treeitem" data-id={n.id} aria-level={level} aria-setsize={ns.length} aria-posinset={i + 1}
        aria-expanded={kids ? isOpen : undefined} aria-selected={sel === n.id} tabIndex={focusId === n.id ? 0 : -1}
        ref={(el) => { if (el) items.current.set(n.id, el); else items.current.delete(n.id); }}
        onClick={(e) => { e.stopPropagation(); select(n.id); if (kids && !isOpen) toggle(n.id, true); }}
        onFocus={(e) => { if (e.target === e.currentTarget && focusId !== n.id) setFocusId(n.id); }}
        className="pg-item">
        <div className="pg-row" style={{ paddingLeft: 6 + (level - 1) * 14 }}>
          <span className="pg-caret" aria-hidden onClick={(e) => { if (kids) { e.stopPropagation(); toggle(n.id); } }}>{kids ? (isOpen ? '▾' : '▸') : '·'}</span>
          <span className="pg-name">{n.label}</span>
          <Lock locked={locked} />
          <span className="pg-meta num">{n.total.files}f · {n.total.versions}v · {bytes(n.total.bytes)} · {freshness(n.total.fresh)}</span>
        </div>
        {kids && isOpen ? <ul role="group" className="pg-group">{renderItems(kids, level + 1)}</ul> : null}
      </li>
    );
  });

  const grantsFor = (n: ViewNode) => p.team.filter((g) => n.visibleTo.includes(GRANT_VIEW[g.role]));
  const acts = p.activity.filter((a) => a.visibleTo.includes(role));

  return (
    <div className="pg" data-role={role} data-present={present ? '1' : '0'}>
      <div role="note" className="fg-well fg-pad pg-banner">
        <span className="fg-label pg-warn">{GRID_LABEL}</span>
        <p>Invented accounts, projects, people-roles, counts and amounts. Read-only: no uploads, no access grants, no payments. Nothing is issued or sent.</p>
      </div>

      {/* "View as": a slim strip above the cockpit */}
      <div className="fg-well pg-asbar">
        <span className="fg-label" id="pg-as">View as</span>
        <div className="pg-roles" role="group" aria-labelledby="pg-as">
          {ROLES.map((r) => <button key={r} type="button" className={`fg-btn sm ${role === r ? 'on' : ''}`} data-role={r} aria-pressed={role === r} onClick={() => pickRole(r)}>{ROLE_COPY[r]}</button>)}
        </div>
        <p className="pg-small" aria-live="polite">{ROLE_RULE[role]} {hidden > 0 ? `${hidden} node${hidden === 1 ? '' : 's'} hidden for this role.` : 'Nothing hidden.'}</p>
      </div>

      <div className="pg-cockpit" style={{ ['--pg-tree' as string]: `${treeW}px` }}>
        {/* Left: client vault (account + project switcher) and the tree (select on mobile); resizable */}
        <nav className="pg-left fg-instrument" aria-label="Client vault and project tree">
          <header><span className="fg-label">Client vault</span><span className="fg-label">{acct.type}</span></header>
          <div className="fg-well">
            <div className="pg-ctl fg-pad">
              <label className="fg-label" htmlFor="pg-acct">Account</label>
              <select id="pg-acct" className="pg-select" value={acct.id} onChange={(e) => pickAccount(e.target.value)}>
                {GRID_ACCOUNTS.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <p className="pg-small">{acct.note}</p>
              <div className="pg-cards" role="group" aria-label="Projects in this account">
                {acct.projects.map((x) => (
                  <button key={x.id} type="button" className="pg-card" data-project={x.id} aria-pressed={x.id === p.id} onClick={() => pickProject(x.id)}>
                    <b>{x.name}</b><span>{x.kind}</span><span className="fg-label">stage · {x.stage}</span>
                  </button>
                ))}
              </div>
            </div>
            <span className="fg-label pg-treehead">Project tree · {ROLE_COPY[role]}</span>
            <ul role="tree" aria-label={`${p.name} project tree`} className="pg-tree" onKeyDown={onKey}>{renderItems([root], 1)}</ul>
            <div className="pg-treeselect">
              <label className="fg-label" htmlFor="pg-node">Node</label>
              <select id="pg-node" className="pg-select" value={sel} onChange={(e) => select(e.target.value)}>
                {allRows.map((r) => <option key={r.n.id} value={r.n.id}>{`${'— '.repeat(r.level - 1)}${r.n.label}${r.n.visibleTo.length === 1 ? ' (staff only)' : ''}`}</option>)}
              </select>
            </div>
          </div>
          <div role="separator" tabIndex={0} className="pg-resize" aria-label="Resize project tree" aria-orientation="vertical"
            aria-valuenow={treeW} aria-valuemin={TREE_MIN} aria-valuemax={TREE_MAX}
            onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0; if (d) { e.preventDefault(); setTreeW((w) => clampW(w + d)); } }}
            onPointerDown={(e) => { drag.current = { x: e.clientX, w: treeW }; e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerMove={(e) => { if (drag.current) setTreeW(clampW(drag.current.w + e.clientX - drag.current.x)); }}
            onPointerUp={(e) => { drag.current = null; if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }} />
        </nav>

        {/* Middle: working canvas */}
        <section className="pg-canvas fg-instrument" aria-labelledby="pg-canvas-h" data-helix-item={`${p.name} · ${node.label}`}
          data-helix-facts={`Project Grid synthetic fixture · ${node.total.files} files, ${node.total.versions} versions, ${bytes(node.total.bytes)} · ${node.permission} · viewed as ${ROLE_COPY[role]}`}>
          <header><span className="fg-label" id="pg-canvas-h">{parentOf ? `${parentOf.label} / ` : ''}{node.label}</span><span className="fg-label">{node.view === 'list' ? 'contents' : node.view}</span></header>
          <div className="fg-well fg-pad pg-body">
            <Canvas p={p} n={node} role={role} showInternal={showInternal} ver={ver} setVer={setVer} select={select} />
          </div>
        </section>

        {/* Right: Inspector */}
        <aside className="pg-insp fg-instrument" aria-label="Inspector">
          <header><span className="fg-label">Inspector</span></header>
          <div className="fg-well fg-pad pg-kv">
            <h2 className="pg-h">{node.label}</h2>
            <dl>
              <dt>Node id</dt><dd className="num">{node.id}</dd>
              <dt>Counts</dt><dd className="num">{node.total.files} files · {node.total.versions} versions</dd>
              <dt>Storage</dt><dd className="num">{bytes(node.total.bytes)}</dd>
              <dt>Fresh</dt><dd className="num">{utc(node.total.fresh)} ({freshness(node.total.fresh)})</dd>
              <dt>Visibility</dt><dd>{node.visibility}</dd>
              <dt>Permission</dt><dd><Lock locked={node.visibleTo.length === 1} /> {node.permission}</dd>
              <dt>Who can see it</dt>
              <dd>{staffView
                ? <ul className="pg-who">{grantsFor(node).map((g) => <li key={g.who}><b>{g.who}</b> · {g.role} · {g.scope}</li>)}</ul>
                : node.visibleTo.map((v) => ROLE_COPY[v]).join(', ')}</dd>
              {staffView && !present ? (<>
                <dt>Legacy locator</dt>
                <dd className="num">{node.legacy ? `<project root>/${node.legacy}` : node.virtual ? 'virtual node (DB view, no folder)' : node.view === 'project' ? `aliases: ${p.identity.aliases.join(', ')}` : 'no legacy folder'}</dd>
              </>) : null}
              {node.view === 'project' && staffView ? (<>
                <dt>Identity</dt>
                <dd className="num">tenant {p.identity.tenant_id.slice(-6)} · project {p.identity.project_id.slice(-6)} · template v{p.identity.template_version} · {p.identity.membership_policy}</dd>
              </>) : null}
            </dl>
            <p className="pg-small">Helix: use the one dock. It reads this selection from the screen.</p>
          </div>
        </aside>

        {/* Bottom: activity / decision rail */}
        <section className="pg-rail fg-instrument" aria-labelledby="pg-rail-h">
          <header><span className="fg-label" id="pg-rail-h">Activity & decisions · {ROLE_COPY[role]}</span><span className="fg-label">{acts.length} shown</span></header>
          <div className="fg-well">
            {acts.length ? (
              <ol className="pg-acts">
                {acts.map((a, i) => (
                  <li key={i} data-decision={a.decision ? '1' : '0'}>
                    <button type="button" className="pg-act" onClick={() => select(pathTo(root, a.node) ? a.node : a.node.split('.').slice(0, 2).join('.'))}>
                      <span className="num">{utc(a.at)}</span>
                      <span>{a.decision ? <b className="pg-dec">Decision</b> : null} {a.what}</span>
                      <span className="pg-small">{a.who}</span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : <p className="fg-pad">No activity visible to this role.</p>}
          </div>
        </section>
      </div>
    </div>
  );
}

function countIds(n: ViewNode): string[] { return [n.id, ...(n.children ?? []).flatMap(countIds)]; }

function Canvas({ p, n, role, showInternal, ver, setVer, select }: { p: GridProject; n: ViewNode; role: GridRole; showInternal: boolean; ver: number; setVer: (i: number) => void; select: (id: string) => void }) {
  if (n.view === 'review') {
    const v = p.reviews[Math.min(ver, p.reviews.length - 1)];
    const notes = v.notes.filter((x) => !x.internal || showInternal);
    return (
      <div className="pg-review">
        <div className="pg-versions" role="group" aria-label="Review versions">
          {p.reviews.map((r, i) => (
            <button key={r.id} type="button" className="pg-ver" aria-pressed={r.id === v.id} onClick={() => setVer(i)}>
              <b>{r.label}</b><span className="num">{r.version} · {r.duration}</span><span className="fg-label" data-status={r.status}>{r.status}</span>
            </button>
          ))}
        </div>
        <h3 className="pg-h">Time-pinned notes · {v.label} {v.version}</h3>
        <p className="pg-small">Notes anchor to this immutable version. Posted {utc(v.posted)}.</p>
        {notes.length ? (
          <ol className="pg-notes">
            {notes.map((x) => (
              <li key={x.id}><span className="num pg-tc">{x.tc}</span><div><p>{x.text}</p><span className="pg-small">{x.by} · {utc(x.at)}{x.internal ? ' · internal, staff only' : ''}</span></div></li>
            ))}
          </ol>
        ) : <p>No notes on this version yet.</p>}
      </div>
    );
  }
  if (n.view === 'invoice') {
    const inv = p.invoice, t = invoiceTotals(inv);
    return (
      <div className="pg-invoice" aria-label={`Invoice ${inv.number}, draft, not issued`}>
        <div className="pg-watermark" aria-hidden>DRAFT · not issued</div>
        <div className="pg-invhead">
          <div><span className="fg-label">Invoice</span><b className="num">{inv.number}</b></div>
          <div><span className="fg-label">Status</span><b className="pg-draft">{inv.watermark}</b></div>
          <div><span className="fg-label">Bill to</span><b>{inv.bill_to}</b></div>
          <div><span className="fg-label">Period</span><b className="num">{inv.period}</b></div>
        </div>
        <div className="pg-scroll">
          <table className="fg-table pg-invtable">
            <thead><tr><th>Line</th><th>Qty</th><th>Unit</th><th>Amount</th></tr></thead>
            <tbody>
              {inv.lines.map((l) => <tr key={l.label}><td>{l.label}</td><td className="num">{l.qty}</td><td className="num">{usd(l.unit_cents)}</td><td className="num">{usd(l.qty * l.unit_cents)}</td></tr>)}
            </tbody>
            <tfoot>
              <tr><td colSpan={3}>Subtotal</td><td className="num" data-cents={t.subtotal}>{usd(t.subtotal)}</td></tr>
              <tr><td colSpan={3}>Tax (not assessed on a draft)</td><td className="num">{usd(inv.tax_cents)}</td></tr>
              <tr><td colSpan={3}>Deposit applied</td><td className="num">{usd(-inv.deposit_applied_cents)}</td></tr>
              <tr className="pg-due"><td colSpan={3}>Balance if issued</td><td className="num" data-cents={t.due}>{usd(t.due)}</td></tr>
            </tfoot>
          </table>
        </div>
        <p className="pg-small">Integer cents ({inv.currency}). Draft only: not approved, not issued, no payment link, nothing sent.</p>
        {showInternal ? (
          <div className="pg-internal" data-internal="cost">
            <span className="fg-label">Internal cost · staff ledger (estimate)</span>
            <p className="num">Direct {usd(inv.internal.direct_cost_cents)} · contingency {usd(inv.internal.contingency_cents)} · margin {usd(t.margin)}</p>
            <p className="pg-small">{inv.internal.note}</p>
          </div>
        ) : null}
      </div>
    );
  }
  if (n.view === 'milestones') {
    return (
      <div className="pg-scroll">
        <table className="fg-table">
          <thead><tr><th>Milestone</th><th>Due</th><th>Status</th><th>Amount</th></tr></thead>
          <tbody>{p.milestones.map((m) => <tr key={m.id}><td>{m.label}</td><td className="num">{m.due}</td><td>{m.status}</td><td className="num">{m.amount_cents ? usd(m.amount_cents) : 'internal'}</td></tr>)}</tbody>
        </table>
      </div>
    );
  }
  if (n.view === 'resources') {
    const e = p.envelope, c = capacityPlan(e);
    const unset = (v: unknown) => (v === null || (Array.isArray(v) && !v.length) ? 'not set · no authority' : String(v));
    const rowsE: [string, string][] = [
      ['Mode', e.mode], ['Max projects target', String(e.max_projects_target)], ['Local subagent limit (reported)', String(e.local_subagent_limit_reported)],
      ['Max cloud workers', unset(e.max_cloud_workers)], ['Project spend cap', unset(e.project_spend_cap)], ['Enterprise spend cap', unset(e.enterprise_spend_cap)],
      ['Max volume', unset(e.max_volume_gb)], ['Allowed regions', unset(e.allowed_regions)], ['Expiry', unset(e.expiry)],
      ['Warn / plan / headroom', `${Math.round(e.warn_fraction * 100)}% / ${Math.round(e.plan_fraction * 100)}% / ${Math.round(e.headroom_fraction * 100)}%`],
      ['Warm workers (default)', String(e.default_warm_workers)], ['Destructive actions', e.destructive_actions],
    ];
    return (
      <div>
        <p className="pg-small">Resource envelope · <b>plan_only</b>. No volume, pod, lease, reservation or provider rate exists for this fixture. Proposals are arithmetic, not provisioning.</p>
        <dl className="pg-env">{rowsE.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="num">{v}</dd></div>)}</dl>
        <h3 className="pg-h">Capacity proposal (dry run)</h3>
        <dl className="pg-env">
          <div><dt>Demand (stored + reserved + peak + forecast)</dt><dd className="num">{bytes(c.demand)}</dd></div>
          <div><dt>Proposed capacity (demand / 0.80, 10 GB steps)</dt><dd className="num">{bytes(c.proposed)}</dd></div>
          <div><dt>Warn at / propose at</dt><dd className="num">{bytes(c.warnAt)} / {bytes(c.planAt)}</dd></div>
          <div><dt>Model cache (counted separately)</dt><dd className="num">{bytes(c.modelCache)}</dd></div>
        </dl>
      </div>
    );
  }
  if (n.view === 'project') {
    const at = STAGES.indexOf(p.stage);
    return (
      <div>
        <ol className="pg-stages" aria-label="Stage">
          {STAGES.map((s, i) => <li key={s} data-s={i < at ? 'done' : i === at ? 'now' : 'next'} aria-current={i === at ? 'step' : undefined}>{s}</li>)}
        </ol>
        <p className="pg-small">{p.kind}{role !== 'billing' ? ` · ${p.reviews.length} review version${p.reviews.length === 1 ? '' : 's'}` : ''}{role !== 'reviewer' ? ` · ${p.milestones.filter((m) => m.status === 'done').length}/${p.milestones.length} milestones done · invoice ${p.invoice.number} is a draft` : ''}</p>
        <Children n={n} select={select} />
      </div>
    );
  }
  return <Children n={n} select={select} />;
}

function Children({ n, select }: { n: ViewNode; select: (id: string) => void }) {
  if (!n.children?.length) {
    return (
      <div className="pg-leaf">
        <p><b className="num">{n.total.files}</b> files · <b className="num">{n.total.versions}</b> versions · <b className="num">{bytes(n.total.bytes)}</b> · updated {freshness(n.total.fresh)}</p>
        <p className="pg-small">Synthetic counts. No files are attached to the fixture; in production this lists authorized assets by link, never duplicated media.</p>
      </div>
    );
  }
  return (
    <div className="pg-scroll">
      <table className="fg-table pg-kids">
        <thead><tr><th>Node</th><th>Files / versions</th><th>Storage</th><th>Fresh</th></tr></thead>
        <tbody>
          {n.children.map((c) => (
            <tr key={c.id}>
              <td><button type="button" className="pg-link" onClick={() => select(c.id)}>{c.label}</button> <Lock locked={c.visibleTo.length === 1} /><span>{c.permission}</span></td>
              <td className="num">{c.total.files} / {c.total.versions}</td><td className="num">{bytes(c.total.bytes)}</td><td className="num">{freshness(c.total.fresh)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
