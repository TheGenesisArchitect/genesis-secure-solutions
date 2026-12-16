'use client';
// Capture room in the FORGED Enterprise console: GSS public-sector readiness (what is done, what is blocked and on whom),
// the capture Gantt (readiness bars, deadlines, real re-compete windows from USAspending) and the bid feed status.
// Every card carries data-helix-facts so Helix can answer "what is blocking SAM" or "what is due next" from the screen.
import { useEffect, useMemo, useState } from 'react';
import type { Capture, Readiness, Opportunity, ReadyState } from '@/lib/capture';

const W0 = Date.parse('2026-12-01'), W1 = Date.parse('2028-01-01');
const at = (d: string) => Math.min(100, Math.max(0, ((Date.parse(d) - W0) / (W1 - W0)) * 100));
const MONTHS = Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(2026, 11 + i, 1)));
const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.slice(0, 4) === '2026' ? undefined : 'numeric', timeZone: 'UTC' });
const money = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`);
const LABEL: Record<ReadyState, string> = { done: 'Done', submitted: 'Submitted', active: 'In progress', blocked: 'Blocked', next: 'Next', later: 'Later', dropped: 'Dropped' };
const NEED: Record<string, string> = { sam: 'SAM', vet: 'VetCert', cmmc: 'CMMC L1', gsa: 'GSA MAS', cap: 'Capability statement', pp: 'Past performance', team: 'Teaming partner' };

type Snap = Capture & { live: Opportunity[]; live_at: string | null };
type Sel = { kind: 'r'; item: Readiness } | { kind: 'o'; item: Opportunity } | null;

export function CaptureRoom({ present }: { present: boolean }) {
  const [c, setC] = useState<Snap | null>(null);
  const [all, setAll] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel>(null);
  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);

  useEffect(() => {
    if (present) return;
    let alive = true;
    fetch('/api/console/capture', { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!alive) return; if (!r.ok) setErr(j.error ?? `HTTP ${r.status}`); else setC(j); })
      .catch(() => { if (alive) setErr('The Capture room is unreachable right now.'); });
    return () => { alive = false; };
  }, [present]);

  if (present) return <div className="fg-state">Capture holds company registration details and is not shown while presenting.</div>;
  if (!c) return <div className="fg-state">{err ?? 'Loading Capture…'}</div>;

  const R = c.readiness;
  const count = (s: ReadyState[]) => R.filter((r) => s.includes(r.state)).length;
  const blocked = R.filter((r) => r.state === 'blocked');
  const sam = R.find((r) => r.id === 'sam');
  const upcoming = c.milestones.filter((m) => m.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const tracked = [...c.opportunities, ...c.live];
  const ladder = tracked.filter((o) => o.end >= today).sort((a, b) => a.end.localeCompare(b.end));
  const lanes = [
    { id: 'ready', name: c.lanes.find((l) => l.id === 'ready')?.name ?? 'Readiness', rows: R.filter((r) => r.state !== 'dropped').map((r) => ({ k: 'r' as const, r })) },
    ...c.lanes.filter((l) => l.id !== 'ready').map((l) => ({ id: l.id, name: l.name, rows: c.opportunities.filter((o) => o.lane === l.id).sort((a, b) => a.end.localeCompare(b.end)).map((o) => ({ k: 'o' as const, o })) })),
    ...(c.live.length ? [{ id: 'live', name: `USAspending feed · top ${all ? c.live.length : Math.min(12, c.live.length)} of ${c.live.length} by fit`, rows: c.live.slice(0, all ? c.live.length : 12).map((o) => ({ k: 'o' as const, o })) }] : []),
  ];

  return (
    <div className="cap">
      <div className="dcr-tiles">
        <div className="dcr-tile" data-helix-item="Capture · readiness" data-helix-facts={`${count(['done', 'submitted'])} of ${R.filter((r) => r.state !== 'dropped').length} readiness steps done or submitted; blocked: ${blocked.map((b) => `${b.title} (${b.blocker})`).join('; ') || 'none'}`}>
          <span className="fg-label">Readiness</span><b className="num">{count(['done', 'submitted'])} / {R.filter((r) => r.state !== 'dropped').length}</b>
          <span className="dcr-hint">{count(['active'])} in progress · {count(['blocked'])} blocked · {count(['next'])} next</span>
        </div>
        <div className="dcr-tile" data-s={sam?.state}>
          <span className="fg-label">SAM.gov</span><b className="num cap-st" data-s={sam?.state}>{sam ? LABEL[sam.state] : 'n/a'}</b>
          <span className="dcr-hint">{sam?.blocker ? (sam.blocker.length > 96 ? `${sam.blocker.slice(0, 95)}…` : sam.blocker) : sam?.next ?? sam?.now}</span>
        </div>
        <div className="dcr-tile">
          <span className="fg-label">Next date</span><b className="num">{upcoming[0] ? fmt(upcoming[0].date) : 'none'}</b>
          <span className="dcr-hint">{upcoming[0]?.title ?? 'Nothing scheduled'}</span>
        </div>
        <div className="dcr-tile">
          <span className="fg-label">Re-competes tracked</span><b className="num">{tracked.length}</b>
          <span className="dcr-hint">{c.opportunities.length} curated · {c.live.length} from the daily feed. Next ends {ladder[0] ? `${fmt(ladder[0].end)}: ${ladder[0].title}` : 'n/a'}</span>
        </div>
        <div className="dcr-tile">
          <span className="fg-label">Bid feed</span><b className="num">{c.feed.filter((f) => f.state === 'live' || f.state === 'email').length} of {c.feed.length} on</b>
          <span className="dcr-hint">{c.feed.map((f) => `${f.source.split(' (')[0]}: ${f.state === 'email' ? 'email' : f.state === 'needs-key' ? 'needs key' : f.state}`).join(' · ')}</span>
        </div>
      </div>

      <section className="fg-instrument">
        <header><span className="fg-label">Readiness · {c.entity.name}</span><span className="fg-label">updated {fmt(c.updated)}</span></header>
        <div className="cap-ready">
          {R.map((r) => (
            <button key={r.id} type="button" className="cap-card" data-s={r.state} aria-pressed={sel?.kind === 'r' && sel.item.id === r.id} onClick={() => setSel(sel?.kind === 'r' && sel.item.id === r.id ? null : { kind: 'r', item: r })}
              data-helix-item={`Readiness · ${r.title}`} data-helix-facts={[`state: ${LABEL[r.state]}`, r.done ? `done ${r.done}` : `window ${r.start} to ${r.end}`, r.now, r.blocker ? `blocker: ${r.blocker}` : '', r.next ? `next: ${r.next}` : '', ...(r.steps ?? []).map((s) => `${s.done ? 'done' : 'open'}${s.who === 'operator' ? ' (operator)' : ''}: ${s.t}`)].filter(Boolean).join('; ')}>
              <span className="cap-st" data-s={r.state}>{LABEL[r.state]}{r.needsSam ? ' · needs SAM' : ''}</span>
              <b>{r.title}</b>
              <span className="cap-when">{r.done ? `✓ ${fmt(r.done)}` : `${fmt(r.start)} → ${fmt(r.end)}`}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="fg-instrument">
        <header><span className="fg-label">Capture Gantt · Dec 2026 to Dec 2027</span><span className="fg-label">bars: readiness windows and current award periods · ◆ re-compete</span></header>
        <div className="fg-well cap-gantt" role="table" aria-label="Capture Gantt">
          <div className="cap-row cap-head" role="row">
            <span className="cap-name" role="columnheader">Item</span>
            <div className="cap-track" role="columnheader">
              {MONTHS.map((m) => <span key={m.toISOString()} className="cap-month" style={{ left: `${at(m.toISOString().slice(0, 10))}%` }}>{m.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}</span>)}
            </div>
          </div>
          <div className="cap-row cap-ms" role="row">
            <span className="cap-name" role="cell">Dates</span>
            <div className="cap-track" role="cell">
              {c.milestones.map((m) => <span key={m.date + m.title} className="cap-dia" data-k={m.kind} style={{ left: `${at(m.date)}%` }} title={`${fmt(m.date)}: ${m.title}`} data-helix-item={`Date · ${m.title}`} data-helix-facts={`${m.date}: ${m.title} (${m.kind})`} />)}
              <i className="cap-today" style={{ left: `${at(today)}%` }} aria-label="Today" />
            </div>
          </div>
          {lanes.map((l) => (
            <div key={l.id} className="cap-lane" role="rowgroup">
              <div className="cap-lanehead fg-label" role="row"><span role="cell">{l.name}</span>{l.id === 'live' && c.live.length > 12 ? <button type="button" className="fg-btn sm" onClick={() => setAll((x) => !x)}>{all ? 'Show top 12' : `Show all ${c.live.length}`}</button> : null}</div>
              {l.rows.map((row) => {
                if (row.k === 'r') {
                  const r = row.r;
                  return (
                    <div key={r.id} className="cap-row" role="row" aria-selected={sel?.kind === 'r' && sel.item.id === r.id} onClick={() => setSel({ kind: 'r', item: r })}>
                      <span className="cap-name" role="cell">{r.title}</span>
                      <div className="cap-track" role="cell">
                        <i className="cap-bar" data-s={r.state} style={{ left: `${at(r.start)}%`, width: `${Math.max(0.8, at(r.end) - at(r.start))}%` }} title={`${LABEL[r.state]}: ${fmt(r.start)} to ${fmt(r.end)}`} />
                        <i className="cap-today" style={{ left: `${at(today)}%` }} aria-hidden />
                      </div>
                    </div>
                  );
                }
                const o = row.o;
                return (
                  <div key={o.id} className="cap-row" role="row" aria-selected={sel?.kind === 'o' && sel.item.id === o.id} onClick={() => setSel({ kind: 'o', item: o })}
                    data-helix-item={`Re-compete · ${o.title}`} data-helix-facts={`${o.buyer}; incumbent ${o.incumbent}; ${money(o.amount)}; period ends ${o.end}; fit ${o.fit}; ${o.vehicle}; needs ${o.needs.map((n) => NEED[n] ?? n).join(', ')}; ${o.next}`}>
                    <span className="cap-name" role="cell">{o.title}<em>{o.buyer} · fit {o.fit}</em></span>
                    <div className="cap-track" role="cell">
                      <i className="cap-bar" data-s="award" style={{ left: `${at(o.start)}%`, width: `${Math.max(0.8, at(o.end) - at(o.start))}%` }} title={`Current award ends ${fmt(o.end)}`} />
                      {Date.parse(o.end) < W1 ? <span className="cap-dia" data-k="recompete" style={{ left: `${at(o.end)}%` }} title={`Re-compete: period ends ${fmt(o.end)}`} /> : null}
                      <i className="cap-today" style={{ left: `${at(today)}%` }} aria-hidden />
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </section>

      {sel ? (
        <section className="fg-instrument cap-detail" aria-live="polite">
          <header><span className="fg-label">{sel.kind === 'r' ? `Readiness · ${LABEL[sel.item.state]}` : `Re-compete · ${sel.item.why ? 'USAspending feed · ' : ''}${sel.item.lane === 'sub' ? 'team with prime' : 'watch'} · fit ${sel.item.fit}`}</span><button type="button" className="fg-btn sm" onClick={() => setSel(null)}>Close</button></header>
          <div className="cap-body">
            {sel.kind === 'r' ? (
              <>
                <h2>{sel.item.title}</h2>
                <p>{sel.item.now}</p>
                {sel.item.blocker ? <p className="cap-block"><b>Blocked:</b> {sel.item.blocker}</p> : null}
                {sel.item.next ? <p><b>Next:</b> {sel.item.next}</p> : null}
                {sel.item.steps?.length ? (
                  <ul className="cap-steps">{sel.item.steps.map((s) => <li key={s.t} data-done={s.done ? '1' : '0'}><span aria-hidden>{s.done ? '✓' : '○'}</span>{s.t}{s.who === 'operator' ? <em>you</em> : null}{s.done ? <small>{fmt(s.done)}</small> : null}</li>)}</ul>
                ) : null}
              </>
            ) : (
              <>
                <h2>{sel.item.title}</h2>
                <p>{sel.item.buyer} · incumbent {sel.item.incumbent} · {money(sel.item.amount)} · NAICS {sel.item.naics}</p>
                <p>Current period {fmt(sel.item.start)} to {fmt(sel.item.end)}. {sel.item.vehicle}.</p>
                <p><b>Needs:</b> {sel.item.needs.map((n) => NEED[n] ?? n).join(' · ')}</p>
                {sel.item.why?.length ? <p><b>Why it scored:</b> {sel.item.why.join(' · ')}</p> : null}
                {sel.item.description && sel.item.description.toUpperCase() !== sel.item.title.toUpperCase() ? <p className="cap-desc">“{sel.item.description}”</p> : null}
                <p><b>Play:</b> {sel.item.next}</p>
                <div className="fg-row"><a className="fg-btn" href={sel.item.usaspending} target="_blank" rel="noreferrer">Award {sel.item.award} on USAspending ↗</a></div>
              </>
            )}
          </div>
        </section>
      ) : null}

      <div className="cap-split">
        <section className="fg-instrument">
          <header><span className="fg-label">Bid feed</span><span className="fg-label">nothing is bid or submitted without you</span></header>
          <ul className="cap-feed">{c.feed.map((f) => <li key={f.source} data-s={f.state}><b>{f.source}</b><span className="cap-st" data-s={f.state === 'email' || f.state === 'live' ? 'done' : f.state === 'needs-key' ? 'blocked' : 'next'}>{f.state === 'email' ? 'Email alerts' : f.state === 'needs-key' ? 'Needs API key' : f.state === 'live' ? 'Live' : 'Next build'}</span><p>{f.note}</p></li>)}</ul>
        </section>
        <section className="fg-instrument">
          <header><span className="fg-label">Completed</span><span className="fg-label">{c.log.length} entries</span></header>
          <ul className="cap-log" data-helix-item="Capture · completed log" data-helix-facts={c.log.map((l) => `${l.date}: ${l.what}`).join('; ')}>{c.log.map((l) => <li key={l.what}><small>{fmt(l.date)}</small>{l.what}</li>)}</ul>
        </section>
      </div>
    </div>
  );
}
