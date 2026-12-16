'use client';
// Capture room in the FORGED Enterprise console: GSS public-sector readiness (what is done, what is blocked and on whom),
// the capture Gantt (readiness bars, deadlines, real re-compete windows from USAspending) and the bid feed status.
// Every card carries data-helix-facts so Helix can answer "what is blocking SAM" or "what is due next" from the screen.
import { useEffect, useMemo, useState } from 'react';
import type { Capture, Readiness, Opportunity, ReadyState } from '@/lib/capture';
import { CaptureGantt } from '@/components/enterprise/CaptureGantt';

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.slice(0, 4) === '2026' ? undefined : 'numeric', timeZone: 'UTC' });
const money = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`);
const LABEL: Record<ReadyState, string> = { done: 'Done', submitted: 'Submitted', active: 'In progress', blocked: 'Blocked', next: 'Next', later: 'Later', dropped: 'Dropped' };
const NEED: Record<string, string> = { sam: 'SAM', vet: 'VetCert', cmmc: 'CMMC L1', gsa: 'GSA MAS', cap: 'Capability statement', pp: 'Past performance', team: 'Teaming partner' };

type Snap = Capture & { live: Opportunity[]; live_at: string | null };
type Sel = { kind: 'r'; item: Readiness } | { kind: 'o'; item: Opportunity } | null;

export function CaptureRoom({ present }: { present: boolean }) {
  const [c, setC] = useState<Snap | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel>(null);
  const today = useMemo(() => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; }, []);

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

      <CaptureGantt readiness={R} milestones={c.milestones} curated={c.opportunities} live={c.live}
        sel={sel ? { kind: sel.kind, id: sel.item.id } : null} onSelect={(x) => setSel(x)} />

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
