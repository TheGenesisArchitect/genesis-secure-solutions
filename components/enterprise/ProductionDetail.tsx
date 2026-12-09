'use client';
// One production's details (KPIs, milestones, orders, actions), shared by the Agent Universe drawer and the Mission
// Control catalog so both read the same snapshot fields the same way. Presentation mode hides cost, worker names,
// internal actions and links; callers pass the presentation projection, never the staff state with fields hidden.
import Link from 'next/link';
import { helixAsk } from '@/components/HelixDrawer';
import type { MissionState, MOrder, MProject } from '@/lib/mission';

export const et = (iso?: string | null) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' ET' : '—');
export const ago = (iso?: string | null, now = Date.now()) => {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};
export const orderLamp = (s: string) => (s === 'running' ? 'building' : s === 'completed' ? 'operational' : s === 'failed' ? 'blocked' : s === 'stale' ? 'stale' : 'planned');
const milestoneLamp = (s: string) => (s === 'evidence' ? 'operational' : s === 'active' ? 'building' : s === 'attention' ? 'blocked' : 'planned');

export function Lamp({ state, label }: { state: string; label: string }) {
  return <span className="fg-lamp sm" data-s={state}><i aria-hidden />{label}</span>;
}

export function Kpi({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return <div className="br-kpi"><span className="fg-label">{label}</span><b className="num">{value}</b>{hint ? <em>{hint}</em> : null}</div>;
}

export function OrderRow({ o, now, present }: { o: MOrder; now: number; present: boolean }) {
  const a = o.attempts[o.attempts.length - 1];
  return (
    <li className="br-order">
      <Lamp state={orderLamp(o.state)} label={o.state} />
      <div><b>{present ? (o.title ?? 'Production order') : `${o.order}${o.title ? ` · ${o.title}` : ''}`}</b>
        <span>{a ? `${present ? '' : `${a.worker ?? 'worker'} · `}claimed ${et(a.claimed_at)} · heartbeat ${ago(a.last_beat, now)}${!present && a.note ? ` · ${a.note}` : ''}` : `queued ${ago(o.queued_at, now)}`}</span></div>
    </li>
  );
}

export const openOrders = (m: MissionState, slug: string) => m.orders.filter((o) => o.project === slug && o.state !== 'completed' && o.state !== 'cancelled').length;

/** One line Helix reads from the screen (data-helix-facts) and the context sent with "Ask Helix". */
export function productionFacts(p: MProject, open: number, now: number) {
  const done = p.milestones.filter((x) => x.status === 'evidence').length;
  return `stage ${p.stage ?? 'n/a'}; ${done}/${p.milestones.length} milestones with evidence; ${p.versions} versions; last verified ${ago(p.last_verified_at, now)}; ${open} open orders`;
}

/** The production's overall lamp: working now, needs attention, fully evidenced, in progress or not started. */
export function productionLamp(p: MProject, m: MissionState): { state: string; label: string } {
  if (m.orders.some((o) => o.project === p.slug && o.state === 'running')) return { state: 'building', label: 'Working now' };
  if (p.milestones.some((x) => x.status === 'attention')) return { state: 'blocked', label: 'Attention' };
  if (p.milestones.length && p.milestones.every((x) => x.status === 'evidence')) return { state: 'operational', label: 'All evidenced' };
  if (!p.events) return { state: 'planned', label: 'Not started' };
  return { state: 'integrated', label: 'In progress' };
}

export function ProductionDetail({ p, m, present, now, children, onReplay, missionLink, clientRoom }: {
  p: MProject; m: MissionState; present: boolean; now: number; children?: React.ReactNode;
  onReplay?: () => void; missionLink?: boolean; clientRoom?: string;
}) {
  const open = openOrders(m, p.slug);
  const done = p.milestones.filter((x) => x.status === 'evidence').length;
  const facts = productionFacts(p, open, now);
  const orders = m.orders.filter((o) => o.project === p.slug).slice(0, 6);
  return (
    <>
      <div className="br-kpis">
        <Kpi label="Stage" value={p.stage ?? '—'} />
        <Kpi label="Milestones" value={`${done} of ${p.milestones.length || '—'}`} hint="with evidence" />
        <Kpi label="Versions" value={p.versions} />
        <Kpi label="Last verified" value={ago(p.last_verified_at, now)} />
        {!present && p.gpu_minutes != null ? <Kpi label="GPU time" value={`${Math.round(p.gpu_minutes)} min`} hint={p.gpu_usd != null ? `$${p.gpu_usd.toFixed(2)} measured` : undefined} /> : null}
        <Kpi label="Open orders" value={open} />
      </div>
      {children}
      <div className="br-sec"><span className="fg-label">Milestones</span>
        {p.milestones.length ? <ul className="br-list">{p.milestones.map((x) => <li key={x.id ?? x.label} className="br-order"><Lamp state={milestoneLamp(x.status)} label={x.status} /><div><b>{x.label}</b><span>{x.evidence_count} evidence · {ago(x.last_at, now)}</span></div></li>)}</ul> : <p>No milestones recorded yet.</p>}
      </div>
      <div className="br-sec"><span className="fg-label">Orders</span>
        {orders.length ? <ul className="br-list">{orders.map((o) => <OrderRow key={o.order} o={o} now={now} present={present} />)}</ul> : <p>No orders for this production.</p>}
      </div>
      <div className="br-actions">
        {!present ? (clientRoom
          ? <a className="fg-btn primary" href={clientRoom} target="_blank" rel="noreferrer" title="The production's live client room: current cut, assets, notes and change orders (access-code gated)">Open live assets ↗</a>
          : <span className="fg-btn" aria-disabled="true" title="No client room holds this production's assets yet">No live assets yet</span>) : null}
        {missionLink ? <Link className="fg-btn primary" href="/console/mission">Open in Mission Control</Link> : null}
        {!present ? <button type="button" className="fg-btn" onClick={() => helixAsk({ question: `Where is ${p.title} right now, what is next, and what is at risk?`, context: `production ${p.title}: ${facts}`.slice(0, 590) })}>Ask Helix</button> : null}
        {!present ? <button type="button" className="fg-btn" onClick={() => helixAsk({ question: `Draft the next order for ${p.title}: department, what, done-when, budget. Draft only; I will authorize it.`, context: `${p.title}: ${facts}`.slice(0, 590) })}>Draft an order</button> : null}
        {onReplay ? <button type="button" className="fg-btn" onClick={onReplay}>Replay</button> : null}
      </div>
    </>
  );
}
