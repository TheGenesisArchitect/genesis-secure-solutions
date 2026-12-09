'use client';
// Mission Control: every production in one live room. The page polls the staff snapshot route every few seconds; the
// snapshot is rebuilt from the studio's real records whenever an order moves, a receipt lands or a version publishes.
// Presentation mode switches to a separate allowlisted projection and a full-screen stage (no console chrome), for
// screen-sharing with a guest. Nothing here invents progress: a milestone shows evidence only when a ledger event
// proves it, history is labelled as replay, and capacity is what actually exists.
// Polling is cheap: every 2 s while visible, the page sends the last ETag (304 when nothing changed) and asks only for
// feed events newer than its cursor (`since`), merging them by id. Unknown numbers (null) render as an em dash.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FeedItem, Level, MissionState, MOrder, MProject, Milestone } from '@/lib/mission';

const POLL_MS = 2000;
const STALE_S = 15 * 60;   // fallback when the snapshot does not say (the refresh loop republishes every 5 min)
const FEED_CAP = 400;
const dash = (v: number | null | undefined, f: (n: number) => string = (n) => n.toLocaleString()) => (v == null ? '—' : f(v));
const feedKey = (f: FeedItem) => (f.kind === 'commit' && f.title ? `commit|${f.title}` : f.id ?? `${f.at}|${f.kind}|${f.text}`);
type Delta = MissionState & { delta?: boolean; reset?: boolean };
const LEVEL_LABEL: Record<Level, string> = { verified: 'Verified', published: 'Published', billed: 'Metered', reported: 'Reported', logged: 'Logged' };
const STATUS_LABEL: Record<Milestone['status'], string> = { evidence: 'Evidence', active: 'In work', queued: 'Queued', attention: 'Needs attention', planned: 'Planned', gated: 'Gated' };
const ORDER_LABEL: Record<string, string> = { queued: 'Queued', running: 'Running', completed: 'Completed', failed: 'Failed', stale: 'Stale', cancelled: 'Cancelled' };
const KIND_LABEL: Record<string, string> = {
  commit: 'Engineering', 'version.published': 'Client room', 'review.received': 'Director review', 'direction.received': 'Direction',
  'receipt.sent': 'Receipt', 'gpu.session': 'GPU room', log: 'Log', 'order.queued': 'Order', 'order.claimed': 'Order', 'order.heartbeat': 'Heartbeat',
  'order.completed': 'Order', 'order.failed': 'Order', 'order.cancelled': 'Order',
};

function ago(iso?: string | null, now = Date.now()) {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
const et = (iso?: string | null) =>
  iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' ET' : '—';

function useMission(present: boolean) {
  const [data, setData] = useState<MissionState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [seenAt, setSeenAt] = useState<number>(0);
  const fresh = useRef<Set<string>>(new Set());
  const held = useRef<MissionState | null>(null);   // the state on screen, for merging deltas
  const etag = useRef<string | null>(null);
  const cursor = useRef<number | null>(null);
  const busy = useRef(false);
  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      // Cold load (or after a view switch): the full snapshot, no validator. After that: ETag + cursor.
      const warm = held.current && etag.current && cursor.current != null;
      const qs = new URLSearchParams();
      if (present) qs.set('view', 'present');
      if (warm) qs.set('since', String(cursor.current));
      const r = await fetch(`/api/console/mission${qs.size ? `?${qs}` : ''}`, { cache: 'no-store', headers: warm ? { 'if-none-match': etag.current! } : {} });
      if (r.status === 304 && held.current) { setErr(null); setSeenAt(Date.now()); return; }
      if (!r.ok) throw new Error(r.status === 401 ? 'Signed out' : r.status === 503 ? 'No snapshot published yet' : `HTTP ${r.status}`);
      const d = (await r.json()) as Delta;
      const prev = held.current;
      let next: MissionState = d;
      if (d.delta && prev) {
        const seen = new Set(d.feed.map(feedKey));
        const merged = [...d.feed, ...prev.feed.filter((f) => !seen.has(feedKey(f)))];
        merged.sort((a, b) => b.at.localeCompare(a.at) || (b.seq ?? 0) - (a.seq ?? 0));
        next = { ...d, feed: merged.slice(0, FEED_CAP), refs_index: prev.refs_index };
      }
      const before = new Set(prev?.feed.map(feedKey) ?? []);
      fresh.current = prev ? new Set(next.feed.map(feedKey).filter((k) => !before.has(k))) : new Set();
      held.current = next;
      etag.current = r.headers.get('etag');
      cursor.current = typeof d.cursor === 'number' ? d.cursor : null;   // the server's cursor, not the max seq we happened to get
      setData(next); setErr(null); setSeenAt(Date.now());
    } catch (e) {
      setErr((e as Error).message);   // keep the last good state on screen; show the connection problem
    } finally {
      busy.current = false;
    }
  }, [present]);
  useEffect(() => {
    held.current = null; etag.current = null; cursor.current = null;   // a view switch starts cold
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, POLL_MS);
    const onVis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [load]);
  return { data, err, seenAt, fresh: fresh.current, reload: load };
}

export function MissionControl() {
  const [present, setPresent] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [ev, setEv] = useState<FeedItem | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const { data, err, seenAt, fresh } = useMission(present);
  useEffect(() => { setPresent(localStorage.getItem('mc.present') === '1'); }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t); }, []);   // 5 s: 'ago' labels only; a 1 s tick re-rendered everything (ENT-MC-003)
  const toggle = useCallback(() => setPresent((p) => { localStorage.setItem('mc.present', p ? '0' : '1'); return !p; }), []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (e.key === 'p' && !e.metaKey && !e.ctrlKey) toggle();
      if (e.key === 'Escape') { if (ev) setEv(null); else setSel(null); }
      const n = Number(e.key);
      if (data && n >= 1 && n <= data.projects.length) setSel(data.projects[n - 1].slug);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [toggle, data, ev]);

  useEffect(() => { setEv(null); }, [present]);
  const projects = useMemo(() => (data?.projects ?? []).filter((p) => present || p.sample !== false || p.events > 20), [data, present]);
  const active = projects.find((p) => p.slug === sel) ?? null;
  const age = data ? (now - Date.parse(data.generated_at)) / 1000 : 0;
  const stale = data ? age > (data.stale_after_s ?? STALE_S) : false;
  const live = data ? now - seenAt < POLL_MS * 3 && !err && !stale : false;

  return (
    <div className={`mc ${present ? 'mc-present' : ''}`} data-present={present ? '1' : '0'}>
      <header className="mc-head">
        <div className="mc-title">
          <span className="eyebrow">Genovus Enterprise</span>
          <h1>Mission Control</h1>
          <p className="soft">Every production, one live room. Built from real receipts, commits, versions and GPU sessions.</p>
        </div>
        <div className="mc-status">
          <span className={`mc-live ${live ? 'on' : ''} ${stale ? 'stale' : ''}`} role="status" aria-live="polite" data-stale={stale ? '1' : '0'}>
            <i />{err ? err : stale ? 'Stale' : live ? 'Live' : 'Connecting'}{data ? <em> · snapshot {ago(data.generated_at, now)}</em> : null}
          </span>
          <button type="button" className={`btn ${present ? 'primary' : ''}`} onClick={toggle} aria-pressed={present} title="Presentation mode (P)">
            {present ? 'Presentation mode · on' : 'Presentation mode'}
          </button>
        </div>
      </header>

      {!data ? (
        <div className="mc-empty">{err ?? 'Loading the live state…'}</div>
      ) : (
        <>
          <Totals data={data} projects={projects} present={present} />
          <Capacity data={data} />
          <section className="mc-grid" aria-label="Productions">
            {!projects.length ? <p className="mc-empty">No productions in this view yet. They appear as soon as a record exists for them.</p> : null}
            {projects.map((p, i) => (
              <ProjectCard key={p.slug} p={p} n={i + 1} on={sel === p.slug} onPick={() => setSel(sel === p.slug ? null : p.slug)}
                orders={data.orders.filter((o) => o.project === p.slug)} now={now} />
            ))}
          </section>
          {active ? <Chamber p={active} data={data} present={present} now={now} onClose={() => { const k = sel; setSel(null); requestAnimationFrame(() => (document.querySelector(`.mc-card[data-slug="${k}"]`) as HTMLElement | null)?.focus()); }} onEvidence={setEv} /> : null}
          <div className="mc-cols">
            <Orders orders={data.orders} projects={data.projects} now={now} present={present} />
            <Feed feed={data.feed} projects={data.projects} fresh={fresh} present={present} filter={sel} now={now} onPick={setEv} />
          </div>
          {ev ? <Evidence item={ev} present={present} projects={data.projects} onClose={() => setEv(null)} /> : null}
          <footer className="mc-foot soft">
            <span>Evidence levels: <b>Verified</b> hashes or commits checked · <b>Published</b> in a client room · <b>Metered</b> billed GPU time · <b>Reported</b> stated in a receipt · <b>Logged</b> engineering log (a claim, not proof).</span>
            <span>History is replayed from its real timestamps and marked as history. Keys: P presentation{projects.length ? ` · 1–${projects.length} open a project` : ''} · Esc close.</span>
          </footer>
        </>
      )}
    </div>
  );
}

function Totals({ data, projects, present }: { data: MissionState; projects: MProject[]; present: boolean }) {
  const events = projects.reduce((a, p) => a + p.events, 0);
  const verified = projects.reduce((a, p) => a + (p.levels.verified ?? 0) + (p.levels.published ?? 0), 0);
  // a presentation set can hide version counts: then the payload has none and the tile is not drawn at all
  const versions = projects.every((p) => p.versions != null) ? projects.reduce((a, p) => a + (p.versions ?? 0), 0) : null;
  const known = projects.filter((p) => p.gpu_minutes != null);
  const gpu = known.length ? known.reduce((a, p) => a + (p.gpu_minutes ?? 0), 0) : null;   // null: no metered session recorded
  const running = data.orders.filter((o) => o.state === 'running').length;
  const tiles = [
    { k: 'Productions', v: projects.length },
    { k: 'Recorded events', v: events.toLocaleString() },
    { k: 'Verified or published', v: verified.toLocaleString() },
    ...(versions != null ? [{ k: 'Versions delivered to rooms', v: versions }] : []),
    { k: 'GPU minutes metered', v: dash(gpu, (n) => Math.round(n).toLocaleString()) },
    { k: 'Orders running now', v: running },
  ];
  return (
    <section className="mc-totals" aria-label="Totals">
      {tiles.map((t) => (
        <div key={t.k} className="mc-tile"><b>{t.v}</b><span>{t.k}</span></div>
      ))}
      {!present && data.ledger_events ? <div className="mc-tile soft-tile"><b>{data.ledger_events.toLocaleString()}</b><span>ledger events (all productions)</span></div> : null}
    </section>
  );
}

function Capacity({ data }: { data: MissionState }) {
  return (
    <section className="mc-cap" aria-label="Capacity">
      {data.capacity.workers.map((w) => (
        <div key={w.name} className={`mc-worker ${w.state.startsWith('busy') ? 'busy' : ''}`}>
          <i aria-hidden />
          <div><b>{w.name}</b><span className="soft">{w.state}{w.current ? ` · ${w.current}` : ''}</span></div>
        </div>
      ))}
      <p className="soft mc-capnote">{data.capacity.parallel_note}</p>
    </section>
  );
}

function Track({ ms }: { ms: Milestone[] }) {
  return (
    <ol className="mc-track" aria-label="Milestones">
      {ms.map((m) => (
        <li key={m.label} data-s={m.status} title={`${m.label} · ${STATUS_LABEL[m.status]}${m.evidence_count ? ` · ${m.evidence_count} records` : ''}`}><span /></li>
      ))}
    </ol>
  );
}

function ProjectCard({ p, n, on, onPick, orders, now }: { p: MProject; n: number; on: boolean; onPick: () => void; orders: MOrder[]; now: number }) {
  const done = p.milestones.filter((m) => m.status === 'evidence').length;
  const live = orders.filter((o) => o.state === 'running' || o.state === 'queued' || o.state === 'stale');
  return (
    <button type="button" data-slug={p.slug} className={`mc-card ${on ? 'on' : ''}`} onClick={onPick} aria-expanded={on} style={{ ['--pc' as string]: p.accent ?? 'var(--accent)' }}>
      <header>
        <span className="mc-n">{n}</span>
        <div><b>{p.title}</b><span className="soft">{p.client} · {p.kind}</span></div>
      </header>
      <div className="mc-stage">{p.stage ?? '—'}</div>
      {p.milestones.length ? <Track ms={p.milestones} /> : null}
      <dl>
        {p.milestones.length ? <div><dt>Milestones with evidence</dt><dd>{done} of {p.milestones.length}</dd></div> : null}
        {p.versions != null ? <div><dt>Versions</dt><dd>{p.versions}</dd></div> : null}
        <div><dt>Last verified</dt><dd>{ago(p.last_verified_at, now)}</dd></div>
      </dl>
      {live.length ? (
        <div className="mc-cardorders">
          {live.map((o) => <span key={o.order} data-s={o.state}><i />{o.title ?? o.showcase ?? o.order} · {ORDER_LABEL[o.state] ?? o.state}</span>)}
        </div>
      ) : null}
    </button>
  );
}

function Chamber({ p, data, present, now, onClose, onEvidence }: { p: MProject; data: MissionState; present: boolean; now: number; onClose: () => void; onEvidence: (f: FeedItem) => void }) {
  const feed = data.feed.filter((f) => f.project === p.slug);
  const [replay, setReplay] = useState<number | null>(null);
  const hist = useMemo(() => [...feed].filter((f) => f.kind !== 'order.heartbeat').sort((a, b) => a.at.localeCompare(b.at)), [feed]);
  useEffect(() => {
    if (replay == null) return;
    if (replay >= hist.length - 1) { const t = setTimeout(() => setReplay(null), 2500); return () => clearTimeout(t); }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = setTimeout(() => setReplay((r) => (r == null ? null : Math.min(hist.length - 1, r + (reduce ? 25 : 3)))), reduce ? 400 : 60);
    return () => clearTimeout(t);
  }, [replay, hist.length]);
  const t0 = hist.length ? Date.parse(hist[0].at) : 0;
  const t1 = hist.length ? Math.max(Date.parse(hist[hist.length - 1].at), now) : 1;
  const x = (iso: string) => ((Date.parse(iso) - t0) / Math.max(1, t1 - t0)) * 100;
  const cur = replay != null ? hist[replay] : null;
  return (
    <section className="mc-chamber" aria-label={`${p.title} plans and engineering`} style={{ ['--pc' as string]: p.accent ?? 'var(--accent)' }}>
      <header>
        <div><span className="eyebrow">Plans &amp; Engineering Chamber</span><h2>{p.title}</h2><p className="soft">Plan on the left, the actual build on the right. A milestone shows evidence only when a record proves it.</p></div>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn" onClick={() => setReplay(replay == null ? 0 : null)} disabled={!hist.length}>{replay == null ? 'Replay history' : 'Stop replay'}</button>
          <button type="button" className="btn" onClick={onClose} aria-label="Close chamber">Close</button>
        </div>
      </header>
      <div className="mc-timeline" aria-label="Timeline of recorded events">
        {hist.map((f, i) => (
          <i key={(f.id ?? '') + i} data-l={f.level} data-k={f.kind.split('.')[0]} className={replay != null && i <= replay ? 'lit' : replay != null ? 'dim' : ''} style={{ left: `${x(f.at)}%` }} />
        ))}
        {cur ? <b className="mc-playhead" style={{ left: `${x(cur.at)}%` }} /> : null}
        <span className="mc-tl-a soft">{hist[0] ? et(hist[0].at) : ''}</span><span className="mc-tl-b soft">now</span>
      </div>
      {cur ? (
        <div className="mc-replay" role="status"><span className="mc-hist">History replay</span> {et(cur.at)} · {KIND_LABEL[cur.kind] ?? cur.kind} · {present ? cur.text : cur.title} <span className="soft">({LEVEL_LABEL[cur.level]})</span></div>
      ) : null}
      <div className="mc-plan">
        {p.milestones.map((m) => (
          <article key={m.label} data-s={m.status}>
            <header><span className="mc-dot" /><b>{m.label}</b><em>{STATUS_LABEL[m.status]}</em></header>
            <p className="soft">
              {m.evidence_count ? `${m.evidence_count} records · ` : ''}
              {Object.entries(m.levels).map(([k, v]) => `${v} ${LEVEL_LABEL[k as Level].toLowerCase()}`).join(' · ')}
              {m.last_at ? ` · last ${et(m.last_at)}` : ''}
              {m.gate ? `Waiting on: ${m.gate}` : ''}
            </p>
            {!present && m.approval ? <p className="mc-appr">Approval: {m.approval}</p> : null}
            {!present && m.refs?.length ? (
              <ul>{m.refs.map((r) => (
                <li key={r.id}>
                  <button type="button" className="mc-ref" data-id={r.id} onClick={() => onEvidence({ id: r.id, seq: r.seq, project: p.slug, kind: 'ref', level: r.level, title: r.title, at: r.at })}>
                    <span data-l={r.level}>{LEVEL_LABEL[r.level]}</span> {r.title}
                  </button>
                </li>
              ))}</ul>
            ) : null}
          </article>
        ))}
      </div>
    </section>
  );
}

function Orders({ orders, projects, now, present }: { orders: MOrder[]; projects: MProject[]; now: number; present: boolean }) {
  const name = (s: string) => projects.find((p) => p.slug === s)?.title ?? s;
  return (
    <section className="mc-orders" aria-label="Order queue">
      <h2>Order queue</h2>
      {!orders.length ? <p className="soft">No orders yet. Orders appear here the moment they are queued, with every claim, heartbeat and result.</p> : null}
      {orders.map((o) => {
        const a = o.attempts[o.attempts.length - 1];
        const elapsed = a ? Math.round(((a.ended_at ? Date.parse(a.ended_at) : now) - Date.parse(a.claimed_at)) / 1000) : 0;
        return (
          <article key={o.order} data-s={o.state}>
            <header><i /><b>{present ? o.title : o.title ?? o.order}</b><em>{ORDER_LABEL[o.state] ?? o.state}</em></header>
            <p className="soft">
              {name(o.project)} · {o.order}
              {a ? ` · attempt ${o.attempts.length} · ${o.state === 'running' ? `running ${elapsed}s · last heartbeat ${ago(a.last_beat, now)}` : a.ended_at ? `took ${elapsed}s · ${et(a.ended_at)}` : `last heartbeat ${ago(a.last_beat, now)}`}` : ` · queued ${ago(o.queued_at, now)}`}
              {o.depends?.length ? ` · after ${o.depends.join(', ')}` : ''}
            </p>
            {!present && a?.note ? <code className="mc-note">{a.note}</code> : null}
            {o.state === 'stale' ? <p className="mc-warn">No heartbeat for {Math.round((o.stale_for_s ?? 0) / 60)} min: the attempt is treated as lost and can be re-run.</p> : null}
          </article>
        );
      })}
    </section>
  );
}

function Feed({ feed, projects, fresh, present, filter, now, onPick }: { feed: FeedItem[]; projects: MProject[]; fresh: Set<string>; present: boolean; filter: string | null; now: number; onPick: (f: FeedItem) => void }) {
  const [lvl, setLvl] = useState<Level | 'all'>('all');
  const name = (s: string) => projects.find((p) => p.slug === s)?.title ?? s;
  const accent = (s: string) => projects.find((p) => p.slug === s)?.accent ?? 'var(--accent)';
  const rows = feed.filter((f) => f.kind !== 'order.heartbeat' && (!filter || f.project === filter) && (lvl === 'all' || f.level === lvl)).slice(0, 80);
  return (
    <section className="mc-feed" aria-label="Live activity">
      <header>
        <h2>Live activity{filter ? ` · ${name(filter)}` : ''}</h2>
        <div className="mc-filter" role="group" aria-label="Evidence level">
          {(['all', 'verified', 'published', 'billed', 'reported', 'logged'] as const).filter((l) => !present || l !== 'logged').map((l) => (
            <button key={l} type="button" aria-pressed={lvl === l} className={lvl === l ? 'on' : ''} onClick={() => setLvl(l)}>{l === 'all' ? 'All' : LEVEL_LABEL[l]}</button>
          ))}
        </div>
      </header>
      {!rows.length ? <p className="soft">No activity matches this filter yet.</p> : null}
      <ol>
        {rows.map((f, i) => {
          const key = feedKey(f);
          return (
            <li key={key + i} className={fresh.has(key) ? 'fresh' : ''} style={{ ['--pc' as string]: accent(f.project) }} data-id={f.id}
              role="button" tabIndex={0} aria-label="Open evidence" onClick={() => onPick(f)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(f); } }}>
              <span className="mc-when" title={et(f.at)}>{ago(f.at, now)}</span>
              <span className="mc-proj">{name(f.project)}</span>
              <span className="mc-kind">{KIND_LABEL[f.kind] ?? f.kind}</span>
              <span className="mc-text">{present ? f.text : f.title}{f.replay ? <em className="mc-histtag"> history</em> : null}</span>
              <span className="mc-lvl" data-l={f.level}>{LEVEL_LABEL[f.level]}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// Evidence drawer. Staff: the event's full envelope fetched from the API (level, source, times, artifacts and hashes,
// actor, order and attempt). Presentation: only what the projection already holds (level, time, showcase words).
function Evidence({ item, present, projects, onClose }: { item: FeedItem; present: boolean; projects: MProject[]; onClose: () => void }) {
  const [full, setFull] = useState<FeedItem | null>(present ? item : null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (present || !item.id) { setFull(item); return; }
    let live = true;
    setFull(null); setErr(null);
    fetch(`/api/console/mission?evidence=${encodeURIComponent(item.id)}`, { cache: 'no-store' })
      .then(async (r) => { if (!r.ok) throw new Error(r.status === 404 ? 'This record is no longer in the snapshot' : `HTTP ${r.status}`); return (await r.json()).event as FeedItem; })
      .then((e) => { if (live) setFull(e); })
      .catch((e: Error) => { if (live) { setErr(e.message); setFull(item); } });
    return () => { live = false; };
  }, [item, present]);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  const e = full ?? item;
  const name = projects.find((p) => p.slug === e.project)?.title ?? e.project;
  const v = (x: unknown) => (x == null || x === '' ? '—' : String(x));
  const rows: [string, unknown][] = present
    ? [['Evidence level', LEVEL_LABEL[e.level]], ['Time', et(e.at)], ['Record', e.text]]
    : [
        ['Evidence level', LEVEL_LABEL[e.level]], ['Event', e.kind], ['Mode', e.mode], ['Source', e.source],
        ['Source time', e.source_at ? `${et(e.source_at)} · ${e.source_at}` : null], ['Observed', e.observed_at ? `${et(e.observed_at)} · ${e.observed_at}` : null],
        ['Agent', e.agent ?? e.actor], ['Project', name], ['Order', e.order], ['Attempt', e.attempt], ['State', e.state],
        ['Authorization', e.authorization], ['Cost basis', e.cost_basis ? `${dash(e.cost_basis.minutes)} min · ${dash(e.cost_basis.usd, (n) => `$${n.toFixed(2)}`)}${e.cost_basis.gpu ? ` · ${e.cost_basis.gpu}` : ''}` : null],
        ['Event id', e.id], ['Cursor', e.seq], ['Schema', e.schema],
      ];
  return (
    <aside className="mc-drawer" role="dialog" aria-modal="false" aria-label="Evidence" data-loaded={full ? '1' : '0'}>
      <header>
        <div><span className="eyebrow">Evidence</span><b>{present ? e.text ?? '—' : e.title ?? '—'}</b></div>
        <button ref={ref} type="button" className="btn" onClick={onClose} aria-label="Close evidence">Close</button>
      </header>
      {err ? <p className="mc-warn">{err}</p> : null}
      {!full ? <p className="soft">Loading the record…</p> : null}
      <dl>{rows.map(([k, x]) => <div key={k} data-k={k}><dt>{k}</dt><dd>{v(x)}</dd></div>)}</dl>
      {!present && e.artifacts?.length ? (
        <>
          <h3>Artifacts</h3>
          <ul>{e.artifacts.map((a, i) => <li key={a.ref + i}><code>{a.ref}</code>{a.hash ? <code className="soft">{a.hash}</code> : null}</li>)}</ul>
        </>
      ) : null}
      {!present && e.detail ? <p className="soft mc-drawer-detail">{e.detail}</p> : null}
    </aside>
  );
}
