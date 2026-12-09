'use client';
// Agent Universe, the Intellectual Mesh: the enterprise as one mind inside a translucent Genovus egg. Departments are
// constellations, Helix is the core, productions are stars placed between the departments that work them, and a
// synapse fires only when the ledger records a handoff (live) or when history is replayed (labelled). Double-tap any
// constellation or star for its drawer: real KPIs, its work, its recent evidence, and actions (open the room, ask
// Helix, draft an order for the operator to authorize, replay, copy a report). Everything here is readable by Helix
// (data-helix-item / data-helix-facts), so he sees what the person sees.
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { helixAsk } from '@/components/HelixDrawer';
import { internalOn, presentShows, type FieldGroup } from '@/lib/present-sets';
import { DEPARTMENTS, computeBrain, deptById, deptFacts, orderDept, type Brain, type DeptId, type DeptStat, type Handoff, type ProjectNode } from '@/lib/brain';
import type { MissionState, MOrder } from '@/lib/mission';

type SceneApi = { update: (v: unknown) => void; pulse: (a: string, b: string, delay?: number) => void; replay: (l: Handoff[], step?: (h: Handoff, i: number) => void, end?: () => void) => void; select: (id: string | null) => void; stopReplay: () => void; dispose: () => void };
export type Open = { kind: 'dept'; id: DeptId } | { kind: 'project'; id: string } | { kind: 'helix' } | null;

const et = (iso?: string | null) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' ET' : '—');
const ago = (iso?: string | null, now = Date.now()) => {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};
const STATE_WORD = { active: 'Working now', recent: 'Worked today', dormant: 'Quiet' } as const;
const STATE_LAMP = { active: 'building', recent: 'integrated', dormant: 'planned' } as const;
const orderLamp = (s: string) => (s === 'running' ? 'building' : s === 'completed' ? 'operational' : s === 'failed' ? 'blocked' : s === 'stale' ? 'stale' : 'planned');

function Lamp({ state, label }: { state: string; label: string }) {
  return <span className="fg-lamp sm" data-s={state}><i aria-hidden />{label}</span>;
}

export function EnterpriseBrain({ m, present, now, roomHref }: { m: MissionState | null; present: boolean; now: number; roomHref: (room: string) => string | undefined }) {
  const stage = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const api = useRef<SceneApi | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [replaying, setReplaying] = useState<{ at: string; title: string; label: string } | null>(null);
  const brain = useMemo<Brain | null>(() => (m ? computeBrain(m, now) : null), [m, now]);
  const lastSeq = useRef<number | null>(null);
  const lastTap = useRef<{ id: string; t: number }>({ id: '', t: 0 });

  // Mount the scene once the stage exists (three.js loads on demand, so the rest of Enterprise never pays for it).
  // The stage is only rendered after the mission snapshot arrives, so on a cold load this effect must wait for it:
  // keyed on hasStage, it mounts when the stage appears (it used to run once with no stage and never retry).
  const hasStage = !!brain;
  useEffect(() => {
    if (!hasStage) return;
    let alive = true;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    import('@/lib/brain/brain-scene.js').then(({ mountBrain }) => {
      if (!alive || !stage.current) return;
      try {
        api.current = mountBrain(stage.current, { labels: labels.current, reduced, onOpen: (id: string) => openNode(id), onSelect: (id: string | null) => setSel(id) }) as SceneApi;
        setReady(true);
      } catch { setFailed(true); }
    }).catch(() => setFailed(true));
    return () => { alive = false; api.current?.dispose(); api.current = null; setReady(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasStage]);

  const openNode = useCallback((id: string) => {
    if (id === 'helix') setOpen({ kind: 'helix' });
    else if (deptById(id)) setOpen({ kind: 'dept', id: id as DeptId });
    else setOpen({ kind: 'project', id });
    setSel(id);
  }, []);

  // Helix and the dock can open a drawer by name: "open engineering", "show Raven's Eye".
  useEffect(() => {
    const on = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (id) openNode(id); };
    window.addEventListener('genovus:brain-open', on);
    const pending = sessionStorage.getItem('brain.open'); if (pending) { sessionStorage.removeItem('brain.open'); openNode(pending); }
    return () => window.removeEventListener('genovus:brain-open', on);
  }, [openNode]);
  // ?open=<department|production|helix>: how Helix (text, voice, Ctrl+K) opens a drawer from anywhere
  const params = useSearchParams();
  const want = params.get('open');
  useEffect(() => { if (want) openNode(want); }, [want, openNode]);

  // Push the current world into the scene; fire pulses for handoffs that arrived since the last snapshot (live only).
  useEffect(() => {
    if (!ready || !brain || !m) return;
    const recentCut = now - 20 * 60_000;
    api.current?.update({
      depts: brain.stats.map((s) => ({ id: s.dept.id, color: s.dept.color, state: s.state, agents: present ? (s.state === 'dormant' ? 0 : 1) : s.agents.length })),
      links: brain.links.map((l) => ({ ...l, recent: Date.parse(l.lastAt) > recentCut })),
      projects: brain.projects.map((p) => ({ id: p.p.slug, color: p.p.accent ?? '#ffffff', weights: p.weights, open: p.open })),
      size: brain.size,
    });
    const top = Math.max(0, ...brain.handoffs.map((h) => h.seq));
    if (lastSeq.current == null) {
      // first paint: the handoffs of the last 20 minutes, in order, so a live enterprise is visibly alive. These already
      // happened, so they are labelled as recent history (GEN-BRAIN-012 B03), never shown as if live.
      const recent = brain.handoffs.filter((h) => Date.parse(h.at) > recentCut && !(m.feed.find((f) => f.seq === h.seq)?.replay)).slice(-12);
      recent.forEach((h, i) => api.current?.pulse(h.from, h.to, i * 0.5));
      if (recent.length) {
        setReplaying({ at: recent[recent.length - 1].at, title: `${recent.length} handoff${recent.length === 1 ? '' : 's'} from the last 20 minutes, already recorded`, label: 'recent' });
        setTimeout(() => setReplaying((r) => (r?.label === 'recent' ? null : r)), recent.length * 500 + 2500);
      }
    } else if (top > lastSeq.current) {
      brain.handoffs.filter((h) => h.seq > lastSeq.current!).slice(-12).forEach((h, i) => api.current?.pulse(h.from, h.to, i * 0.4));
    }
    lastSeq.current = top;
  }, [ready, brain, m, now, present]);

  useEffect(() => { api.current?.select(sel); }, [sel, ready]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); setSel(null); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);

  const replay = (filter?: DeptId | string) => {
    if (!brain) return;
    const since = now - 24 * 3600_000;
    const list = brain.handoffs.filter((h) => Date.parse(h.at) > since && (!filter || h.from === filter || h.to === filter || h.project === filter)).slice(-60);
    const label = filter ? (deptById(filter)?.name ?? brain.projects.find((p) => p.p.slug === filter)?.p.title ?? '') : 'the enterprise';
    if (!list.length) { setReplaying({ at: '', title: `No handoffs recorded for ${label} in the last 24 hours.`, label }); setTimeout(() => setReplaying(null), 3500); return; }
    api.current?.replay(list, (h) => setReplaying({ at: h.at, title: `${deptById(h.from)!.name} → ${deptById(h.to)!.name}${present ? '' : ` · ${h.title}`}`, label }), () => setReplaying(null));
    setReplaying({ at: list[0].at, title: 'Starting…', label });
  };

  const tap = (id: string) => { const t = Date.now(); if (lastTap.current.id === id && t - lastTap.current.t < 320) { lastTap.current = { id: '', t: 0 }; openNode(id); } else { lastTap.current = { id, t }; setSel(id); } };

  if (!m || !brain) return <div className="fg-state">Loading the enterprise mind…</div>;
  const active = brain.stats.filter((s) => s.state === 'active').length;
  const agentCount = new Set(brain.stats.flatMap((s) => s.agents)).size;
  const h24 = brain.handoffs.filter((h) => now - Date.parse(h.at) < 86_400_000).length;

  return (
    <div className="br">
      <section className="br-stage" aria-label="Agent Universe: the enterprise as one mind">
        <div ref={stage} className="br-canvas" />
        {failed ? <div className="fg-state">This screen could not start 3D. The departments are listed below with the same data.</div> : null}
        <div ref={labels} className="br-labels">
          <button type="button" data-node="helix" className="br-tag core" onClick={() => tap('helix')} onKeyDown={(e) => e.key === 'Enter' && openNode('helix')}>
            <b>HELIX</b><span>orchestration core</span>
          </button>
          {brain.stats.map((s) => (
            <button key={s.dept.id} type="button" data-node={s.dept.id} className={`br-tag ${s.state} ${sel === s.dept.id ? 'on' : ''}`} style={{ ['--c' as string]: s.dept.color }}
              onClick={() => tap(s.dept.id)} onKeyDown={(e) => e.key === 'Enter' && openNode(s.dept.id)}
              aria-label={`${s.dept.name}: ${STATE_WORD[s.state]}. Press Enter for details.`}>
              <b>{s.dept.name}</b><span>{STATE_WORD[s.state]}{s.running.length ? ` · ${s.running.length} running` : ''}</span>
            </button>
          ))}
          {brain.projects.map((p) => (
            <button key={p.p.slug} type="button" data-node={p.p.slug} className={`br-tag star ${sel === p.p.slug ? 'on' : ''}`} style={{ ['--c' as string]: p.p.accent ?? '#fff' }}
              onClick={() => tap(p.p.slug)} onKeyDown={(e) => e.key === 'Enter' && openNode(p.p.slug)} aria-label={`${p.p.title}: production. Press Enter for details.`}>
              <span>{p.p.title}</span>
            </button>
          ))}
        </div>
        <div className="br-hud tl">
          <span className="fg-label">The Intellectual Mesh</span>
          <b>{active} of {DEPARTMENTS.length} departments working now</b>
          {presentShows(m, present, 'handoffs') ? <span title="A handoff is inferred when consecutive recorded events on the same production come from different departments within 6 hours.">{h24} inferred handoffs in 24 h · {brain.handoffs.length} in the record</span> : null}
        </div>
        <div className="br-hud tr">
          {replaying ? (
            <div className="br-replay" role="status" aria-live="polite"><span className="fg-label">Replay · history · {replaying.label}</span><b>{replaying.at ? et(replaying.at) : ''}</b><span>{replaying.title}</span>
              <button type="button" className="fg-btn sm" onClick={() => { api.current?.stopReplay(); setReplaying(null); }}>Stop</button></div>
          ) : <button type="button" className="fg-btn sm" onClick={() => replay()}>Replay the last 24 h</button>}
        </div>
        <div className="br-hud bl"><span>Drag to turn · scroll to zoom · <b>double-tap</b> any constellation or star for its details</span></div>
        <div className="br-hud br"><span className="fg-label">World</span><b>{DEPARTMENTS.length} departments · {brain.projects.length} productions · {present ? m.capacity.workers.length : Math.max(agentCount, m.capacity.workers.length)} {present ? 'workers' : 'agent identities'}</b><span>the egg grows as the world does</span></div>
        {open ? <Drawer open={open} brain={brain} m={m} present={present} now={now} close={() => { setOpen(null); setSel(null); }} replay={replay} roomHref={roomHref} openNode={openNode} /> : null}
      </section>

      <div className="br-strip" aria-label="Departments">
        {brain.stats.map((s) => (
          <button key={s.dept.id} type="button" className={`br-card ${s.state}`} style={{ ['--c' as string]: s.dept.color }} onClick={() => openNode(s.dept.id)}
            data-helix-item={`${s.dept.name} department`} data-helix-facts={deptFacts(s, now)}>
            <span className="br-dot" aria-hidden /><b>{s.dept.name}</b>
            <span className="num">{s.d1}<em> / 24 h</em></span>
            <span>{s.running.length ? `${s.running.length} running` : STATE_WORD[s.state]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return <div className="br-kpi"><span className="fg-label">{label}</span><b className="num">{value}</b>{hint ? <em>{hint}</em> : null}</div>;
}

function OrderRow({ o, now, present }: { o: MOrder; now: number; present: boolean }) {
  const a = o.attempts[o.attempts.length - 1];
  return (
    <li className="br-order">
      <Lamp state={orderLamp(o.state)} label={o.state} />
      <div><b>{present ? (o.title ?? 'Production order') : `${o.order}${o.title ? ` · ${o.title}` : ''}`}</b>
        <span>{a ? `${present ? '' : `${a.worker ?? 'worker'} · `}claimed ${et(a.claimed_at)} · heartbeat ${ago(a.last_beat, now)}${!present && a.note ? ` · ${a.note}` : ''}` : `queued ${ago(o.queued_at, now)}`}</span></div>
    </li>
  );
}

function Drawer({ open, brain, m, present, now, close, replay, roomHref, openNode }: { open: NonNullable<Open>; brain: Brain; m: MissionState; present: boolean; now: number; close: () => void; replay: (f?: string) => void; roomHref: (r: string) => string | undefined; openNode: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { ref.current?.focus(); setCopied(false); }, [open]);
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked */ } };

  const sh = (g: FieldGroup) => presentShows(m, present, g);   // presentation: only the field groups the active set shows
  let body: React.ReactNode = null, title = '', color = '#F58C36', facts = '', kicker = '';
  if (open.kind === 'helix') {
    title = 'Helix'; kicker = 'Orchestration core';
    facts = `Helix sees every department, production, order and blueprint part in this snapshot; he opens rooms, explains and drafts orders for the operator to authorize.`;
    body = (
      <>
        <p className="br-lede">Helix is connected to the whole mesh: the live departments, {brain.projects.length} productions, {m.orders.length} orders and the Engineering Chamber. Ask him anything here, by typing or by voice.</p>
        <div className="br-kpis"><Kpi label="Departments" value={DEPARTMENTS.length} /><Kpi label="Working now" value={brain.stats.filter((s) => s.state === 'active').length} /><Kpi label="Orders open" value={m.orders.filter((o) => o.state !== 'completed' && o.state !== 'cancelled').length} />{sh('handoffs') ? <Kpi label="Handoffs 24 h" value={brain.handoffs.filter((h) => now - Date.parse(h.at) < 86_400_000).length} /> : null}</div>
        <div className="br-actions">
          <button type="button" className="fg-btn primary" onClick={() => helixAsk({ question: 'Brief me on the whole enterprise: what is moving, what is stuck, and the one thing I should do next.', context: 'Agent Universe (the enterprise brain)' })}>Brief me</button>
          {!present ? <button type="button" className="fg-btn" onClick={() => window.dispatchEvent(new CustomEvent('genovus:helix-dock', { detail: { state: 'open' } }))}>Talk to Helix</button> : null}
        </div>
      </>
    );
  } else if (open.kind === 'dept') {
    const s = brain.stats.find((x) => x.dept.id === open.id) as DeptStat;
    const d = s.dept; title = d.name; color = d.color; kicker = d.who; facts = deptFacts(s, now);
    const href = roomHref(d.room);
    const report = [`# ${d.name} · ${new Date(now).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET`, `${d.owns}`, '', `- State: ${STATE_WORD[s.state]}`, `- Events: ${s.d1} in 24 h, ${s.d7} in 7 days, ${s.total} in the window (${s.verified} verified)`, `- Orders: ${s.running.length} running, ${s.queued.length} queued, ${s.completed} completed, ${s.failed} failed`, `- Last: ${s.lastTitle ?? 'none'} (${ago(s.lastAt, now)})`, `- Receives from: ${s.inFrom.map(([k, n]) => `${deptById(k)!.name} ${n}`).join(', ') || 'none'}`, `- Hands to: ${s.outTo.map(([k, n]) => `${deptById(k)!.name} ${n}`).join(', ') || 'none'}`, '', '## Recent', ...s.recent.map((e) => `- ${et(e.at)} ${present ? e.text ?? e.kind : e.title ?? e.kind} [${e.level}]`)].join('\n');
    body = (
      <>
        <p className="br-lede">{d.owns}</p>
        <div className="br-kpis">
          <Kpi label="Events 24 h" value={s.d1} hint={`${s.d7} in 7 days`} />
          <Kpi label="Running" value={s.running.length} hint={`${s.queued.length} queued`} />
          <Kpi label="Success" value={s.successRate == null ? '—' : `${Math.round(s.successRate * 100)}%`} hint={`${s.completed} done · ${s.failed} failed`} />
          <Kpi label="Verified" value={s.verified} hint="evidence records" />
          {s.gpuMinutes != null ? <Kpi label="GPU time" value={`${Math.round(s.gpuMinutes)} min`} hint="measured, all productions" /> : <Kpi label="Last activity" value={ago(s.lastAt, now)} />}
          {sh('handoffs') ? <Kpi label="Handoffs" value={`${s.inFrom.reduce((a, [, n]) => a + n, 0)} in · ${s.outTo.reduce((a, [, n]) => a + n, 0)} out`} /> : null}
        </div>
        {!present && s.agents.length ? <div className="br-sec"><span className="fg-label">Who works here ({s.agents.length})</span><div className="br-chips">{s.agents.map((a) => <span key={a}>{a}</span>)}</div></div> : null}
        <div className="br-sec"><span className="fg-label">Work</span>
          {[...s.running, ...s.queued].length || s.completed + s.failed ? (
            <ul className="br-list">{m.orders.filter((o) => orderDept(o) === d.id).slice(0, 6).map((o) => <OrderRow key={o.order} o={o} now={now} present={present} />)}</ul>
          ) : <p>No orders in this department right now.</p>}
        </div>
        {sh('handoffs') ? <div className="br-sec"><span className="fg-label">Connected to</span>
          <div className="br-chips">{[...new Map([...s.inFrom, ...s.outTo].map(([k]) => [k, k])).keys()].map((k) => <button key={k} type="button" style={{ ['--c' as string]: deptById(k)!.color }} onClick={() => openNode(k)}>{deptById(k)!.name}</button>)}{!s.inFrom.length && !s.outTo.length ? <span>No recorded handoffs yet.</span> : null}</div>
        </div> : null}
        <div className="br-sec"><span className="fg-label">Recent evidence</span>
          <ul className="br-ev">{s.recent.map((e) => <li key={e.id ?? `${e.at}${e.kind}`}><span className="fg-lvl" data-l={e.level}>{e.level}</span><span>{present ? e.text ?? e.kind : e.title ?? e.kind}</span><em>{ago(e.at, now)}</em></li>)}</ul>
        </div>
        <div className="br-actions">
          {href ? (href.startsWith('http') ? <a className="fg-btn primary" href={href} target="_blank" rel="noreferrer">Open {d.roomLabel} ↗</a> : <Link className="fg-btn primary" href={href}>Open {d.roomLabel}</Link>) : null}
          <button type="button" className="fg-btn" onClick={() => helixAsk({ question: d.ask, context: `Agent Universe · ${d.name} department: ${facts}`.slice(0, 590) })}>Ask Helix</button>
          {!present ? <button type="button" className="fg-btn" onClick={() => helixAsk({ question: `Draft the next order for ${d.name}: what it should take on, done-when, and a budget. Draft only; I will authorize it.`, context: `Agent Universe · ${d.name}: ${facts}`.slice(0, 590) })}>Draft an order</button> : null}
          <button type="button" className="fg-btn" onClick={() => replay(d.id)}>Replay</button>
          {!present ? <button type="button" className="fg-btn ghost" onClick={() => copy(report)}>{copied ? 'Copied' : 'Copy report'}</button> : null}
        </div>
      </>
    );
  } else {
    const pn = brain.projects.find((x) => x.p.slug === open.id) as ProjectNode | undefined;
    if (!pn) return null;
    const p = pn.p; title = p.title; color = p.accent ?? '#ffffff'; kicker = `${p.client} · ${p.kind}`;
    const done = p.milestones.filter((x) => x.status === 'evidence').length;
    facts = `stage ${p.stage ?? 'n/a'}; ${sh('milestones') ? `${done}/${p.milestones.length} milestones with evidence; ` : ''}${p.versions != null ? `${p.versions} versions; ` : ''}last verified ${ago(p.last_verified_at, now)}; ${pn.open} open orders`;
    const tot = pn.weights.reduce((a, [, w]) => a + w, 0) || 1;
    body = (
      <>
        <div className="br-kpis">
          <Kpi label="Stage" value={p.stage ?? '—'} />
          {sh('milestones') ? <Kpi label="Milestones" value={`${done} of ${p.milestones.length || '—'}`} hint="with evidence" /> : null}
          {p.versions != null ? <Kpi label="Versions" value={p.versions} /> : null}
          <Kpi label="Last verified" value={ago(p.last_verified_at, now)} />
          {internalOn(m, present, 'costs') && p.gpu_minutes != null ? <Kpi label="GPU time" value={`${Math.round(p.gpu_minutes)} min`} hint={p.gpu_usd != null ? `$${p.gpu_usd.toFixed(2)} measured` : undefined} /> : null}
          <Kpi label="Open orders" value={pn.open} />
        </div>
        {sh('handoffs') ? <div className="br-sec"><span className="fg-label">Departments that worked it</span>
          {pn.weights.map(([k, w]) => <button key={k} type="button" className="br-bar" style={{ ['--c' as string]: deptById(k)!.color }} onClick={() => openNode(k)}><span>{deptById(k)!.name}</span><i style={{ width: `${Math.round((w / tot) * 100)}%` }} /><em className="num">{w}</em></button>)}
        </div> : null}
        {sh('milestones') ? <div className="br-sec"><span className="fg-label">Milestones</span>
          <ul className="br-list">{p.milestones.map((x) => <li key={x.label} className="br-order"><Lamp state={x.status === 'evidence' ? 'operational' : x.status === 'active' ? 'building' : x.status === 'attention' ? 'blocked' : 'planned'} label={x.status} /><div><b>{x.label}</b><span>{x.evidence_count} evidence · {ago(x.last_at, now)}</span></div></li>)}</ul>
        </div> : null}
        <div className="br-sec"><span className="fg-label">Orders</span><ul className="br-list">{m.orders.filter((o) => o.project === p.slug).slice(0, 6).map((o) => <OrderRow key={o.order} o={o} now={now} present={present} />)}</ul></div>
        <div className="br-actions">
          <Link className="fg-btn primary" href="/console/mission">Open in Mission Control</Link>
          <button type="button" className="fg-btn" onClick={() => helixAsk({ question: `Where is ${p.title} right now, what is next, and what is at risk?`, context: `Agent Universe · production ${p.title}: ${facts}`.slice(0, 590) })}>Ask Helix</button>
          {!present ? <button type="button" className="fg-btn" onClick={() => helixAsk({ question: `Draft the next order for ${p.title}: department, what, done-when, budget. Draft only; I will authorize it.`, context: `Agent Universe · ${p.title}: ${facts}`.slice(0, 590) })}>Draft an order</button> : null}
          <button type="button" className="fg-btn" onClick={() => replay(p.slug)}>Replay</button>
        </div>
      </>
    );
  }
  return (
    <aside ref={ref} tabIndex={-1} className="br-drawer" style={{ ['--c' as string]: color }} aria-label={`${title} details`} data-helix-item={title} data-helix-facts={facts}>
      <header><div><span className="fg-label">{kicker}</span><h2>{title}</h2></div><button type="button" className="fg-btn sm ghost" onClick={close} aria-label="Close details">✕</button></header>
      {body}
    </aside>
  );
}

/** Used by the dock: resolve "engineering", "raven" etc. to a node id the Brain can open. */
export function brainNodeFor(q: string, m: MissionState | null): string | null {
  const s = q.trim().toLowerCase();
  if (!s) return null;
  if (s === 'helix' || s === 'core') return 'helix';
  const d = DEPARTMENTS.find((x) => x.id === s || x.name.toLowerCase() === s || x.name.toLowerCase().startsWith(s));
  if (d) return d.id;
  const p = m?.projects.find((x) => x.slug === s || x.title.toLowerCase().includes(s));
  return p?.slug ?? null;
}
