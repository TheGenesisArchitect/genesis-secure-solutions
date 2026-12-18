'use client';
// Capture room in the FORGED Enterprise console: GSS public-sector readiness (what is done, what is blocked and on whom),
// the capture Gantt (readiness bars, deadlines, real re-compete windows from USAspending) and the bid feed status.
// Every card carries data-helix-facts so Helix can answer "what is blocking SAM" or "what is due next" from the screen.
// The board is edited here (CaptureEdit: steps, status, dates, blockers, deadlines, log) or by telling Helix; both use
// the same engine, every change can be undone for ten minutes, and Helix's changes refresh the room at once.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Capture, Decision, DecisionKind, Readiness, Opportunity, ReadyState } from '@/lib/capture';
import { CaptureGantt, DEC, LEAD } from '@/components/enterprise/CaptureGantt';
import type { Brief } from '@/lib/capture-brief';
import { QuickAdd, ReadinessEditor, newEditId, type EditResult } from '@/components/enterprise/CaptureEdit';
import { CaptureKpi } from '@/components/enterprise/CaptureKpi';
import { CaptureBrief } from '@/components/enterprise/CaptureBrief';
import type { CaptureKpi as Kpi } from '@/lib/capture-kpi';

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.slice(0, 4) === '2026' ? undefined : 'numeric', timeZone: 'UTC' });
const money = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`);
const LABEL: Record<ReadyState, string> = { done: 'Done', submitted: 'Submitted', active: 'In progress', blocked: 'Blocked', next: 'Next', later: 'Later', dropped: 'Dropped' };
const NEED_ITEM: Record<string, string> = { sam: 'sam', vet: 'vet', cmmc: 'cmmc', gsa: 'gsa', cap: 'cap', pp: 'pp', team: 'team' };
const DEC_HELP: Record<DecisionKind, string> = { bid: 'We pursue it as prime', team: 'We go as a sub to a prime', watch: 'Keep it on the radar', pass: 'Not for us; hides it' };
const NEED: Record<string, string> = { sam: 'SAM', vet: 'VetCert', cmmc: 'CMMC L1', gsa: 'GSA MAS', cap: 'Capability statement', pp: 'Past performance', team: 'Teaming partner' };

type Change = { id: string; at: string; by: { name: string }; summary: string; undone?: string };
type Snap = Capture & { live: Opportunity[]; live_at: string | null; rev?: number; history?: Change[]; bids: Opportunity[]; decisions: Record<string, Decision>; ics: string | null; brief?: Brief; kpi?: Kpi };
type Sel = { kind: 'r'; item: Readiness } | { kind: 'o'; item: Opportunity } | null;
type Flash = { ok: boolean; text: string; change?: string; until: number; choices?: string[] } | null;
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };

export function CaptureRoom({ present }: { present: boolean }) {
  const [c, setC] = useState<Snap | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel>(null);
  const today = useMemo(() => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; }, []);

  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash>(null);
  const alive = useRef(true);
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/console/capture', { cache: 'no-store' });
      const j = await r.json();
      if (!alive.current) return;
      if (!r.ok) { setErr(j.error ?? `HTTP ${r.status}`); return; }
      setC(j);
      // keep the open card open, showing its new state
      setSel((s) => { if (!s) return s; const hit = s.kind === 'r' ? (j as Snap).readiness.find((x) => x.id === s.item.id) : null; return s.kind === 'r' ? (hit ? { kind: 'r', item: hit } : null) : s; });
    } catch { if (alive.current) setErr('The Capture room is unreachable right now.'); }
  }, []);
  useEffect(() => {
    alive.current = true;
    if (present) return;
    void load();
    // Helix changed the board (a Yes card or a spoken yes): show it now
    const on = () => { void load(); };
    window.addEventListener('genovus:capture-changed', on);
    return () => { alive.current = false; window.removeEventListener('genovus:capture-changed', on); };
  }, [present, load]);
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), Math.max(0, Math.min(flash.until - Date.now(), flash.ok && flash.change ? 600_000 : 8000))); return () => clearTimeout(t); }, [flash]);

  const post = async (body: Record<string, unknown>): Promise<EditResult> => {
    setBusy(true);
    try {
      const r = await fetch('/api/console/capture/edit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return (await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }))) as EditResult;
    } catch { return { ok: false, error: 'The Capture board didn’t answer. Nothing changed.' }; }
    finally { setBusy(false); }
  };
  const edit = async (args: Record<string, unknown>): Promise<EditResult> => {
    const r = await post({ args, id: newEditId() });
    setFlash(r.ok ? { ok: true, text: r.done ?? 'Done.', change: r.change, until: Date.now() + 600_000 } : { ok: false, text: r.error ?? 'That didn’t work.', choices: r.choices, until: Date.now() + 8000 });
    if (r.ok) await load();
    return r;
  };
  const undo = async (change: string) => {
    const r = await post({ undo: change });
    setFlash({ ok: r.ok, text: r.ok ? (r.done ?? 'Undone.') : (r.error ?? 'Couldn’t undo.'), until: Date.now() + 8000 });
    if (r.ok) await load();
  };

  if (present) return <div className="fg-state">Capture holds company registration details and is not shown while presenting.</div>;
  if (!c) return <div className="fg-state">{err ?? 'Loading Capture…'}</div>;

  const R = c.readiness.filter((r) => r.lane !== 'commercial');
  const leads = c.readiness.filter((r) => r.lane === 'commercial');
  const leadN = (s: ReadyState[]) => leads.filter((r) => s.includes(r.state)).length;
  const leadYou = leads.filter((r) => !['dropped', 'done'].includes(r.state)).flatMap((r) => (r.steps ?? []).filter((s) => !s.done && s.who === 'operator')).length;
  const count = (s: ReadyState[]) => R.filter((r) => s.includes(r.state)).length;
  const blocked = R.filter((r) => r.state === 'blocked');
  const sam = R.find((r) => r.id === 'sam');
  const upcoming = c.milestones.filter((m) => m.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const tracked = [...c.opportunities, ...c.live];
  const openBids = c.bids ?? [];
  const decided = Object.values(c.decisions ?? {});
  const readyFor = (n: string) => R.find((r) => r.id === NEED_ITEM[n]);
  const ladder = tracked.filter((o) => o.end >= today).sort((a, b) => a.end.localeCompare(b.end));
  const history = c.history ?? [];

  return (
    <div className="cap">
      {flash ? (
        <div className="ce-flash" data-ok={flash.ok ? '1' : '0'} role="status" aria-live="polite">
          <span>{flash.ok ? '✓ ' : ''}{flash.text}{flash.choices?.length ? ` ${flash.choices.slice(0, 4).join(' · ')}` : ''}</span>
          {flash.ok && flash.change ? <button type="button" className="fg-btn sm" disabled={busy} onClick={() => undo(flash.change!)}>Undo</button> : null}
          <button type="button" className="ce-x" aria-label="Dismiss" onClick={() => setFlash(null)}>×</button>
        </div>
      ) : null}
      {c.brief?.cards ? (
        <CaptureBrief brief={c.brief} date={fmt(c.brief.date)} busy={busy} edit={edit}
          decided={(id) => c.decisions?.[id]?.d}
          openOpp={(id) => { const o = [...c.bids, ...c.opportunities, ...c.live].find((x) => x.id === id); if (o) setSel({ kind: 'o', item: o }); return !!o; }}
          openItem={(id) => { const r = c.readiness.find((x) => x.id === id); if (r) setSel({ kind: 'r', item: r }); return !!r; }} />
      ) : c.brief ? (
        <section className="fg-instrument ce-brief" data-helix-item="Capture · today's brief" data-helix-facts={`${c.brief.headline}. ${c.brief.sections.filter((x) => x.items.length).map((x) => `${x.title}: ${x.items.join('; ')}`).join('. ')}`}>
          <header><span className="fg-label">Today · {fmt(c.brief.date)}</span><span className="fg-label">{c.brief.headline}</span></header>
          <div className="ce-brief-grid">{c.brief.sections.filter((x) => x.items.length).map((x) => (
            <div key={x.id} data-id={x.id}><span className="fg-label">{x.title}</span><ul>{x.items.slice(0, 5).map((i) => <li key={i}>{i}</li>)}</ul>{x.items.length > 5 ? <small>+{x.items.length - 5} more</small> : null}</div>
          ))}</div>
        </section>
      ) : null}
      {c.kpi ? <CaptureKpi kpi={c.kpi} decisions={c.decisions ?? {}} values={c.values ?? {}} edit={edit} busy={busy} /> : null}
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
        <div className="dcr-tile" data-helix-item="Capture · open bids" data-helix-facts={`${openBids.length} open bids; decisions: ${decided.filter((d) => d.d === 'bid').length} bid, ${decided.filter((d) => d.d === 'team').length} team, ${decided.filter((d) => d.d === 'watch').length} watch, ${decided.filter((d) => d.d === 'pass').length} pass`}>
          <span className="fg-label">Open bids</span><b className="num">{openBids.length}</b>
          <span className="dcr-hint">{decided.filter((d) => d.d === 'bid' || d.d === 'team').length} you&apos;re pursuing · {decided.filter((d) => d.d === 'watch').length} watching · {decided.filter((d) => d.d === 'pass').length} passed{openBids.length ? '' : ' · SAM.gov bids start with the API key'}</span>
        </div>
        <div className="dcr-tile" data-helix-item="Capture · commercial leads" data-helix-facts={`${leads.length} commercial leads: ${leadN(['active'])} pursuing, ${leadN(['next'])} up next, ${leadN(['later'])} watching, ${leadN(['done'])} won, ${leadN(['dropped'])} passed; ${leadYou} open steps for the operator; ${leads.filter((r) => r.state !== 'dropped').map((r) => `${r.title} (${LEAD[r.state]})`).join('; ')}`}>
          <span className="fg-label">Commercial leads</span><b className="num">{leads.filter((r) => r.state !== 'dropped').length}</b>
          <span className="dcr-hint">{leadN(['active'])} pursuing · {leadN(['next'])} up next · {leadN(['later'])} watching{leadN(['done']) ? ` · ${leadN(['done'])} won` : ''} · {leadYou} steps for you · no SAM needed</span>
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

      <QuickAdd edit={edit} busy={busy} today={today} />

      <CaptureGantt readiness={c.readiness} milestones={c.milestones} curated={c.opportunities} live={c.live} bids={openBids} decisions={c.decisions ?? {}}
        sel={sel ? { kind: sel.kind, id: sel.item.id } : null} onSelect={(x) => setSel(x)} />

      {sel ? (
        <section className="fg-instrument cap-detail" aria-live="polite">
          <header><span className="fg-label">{sel.kind === 'r' ? (sel.item.lane === 'commercial' ? `Commercial lead · ${sel.item.market ?? 'Commercial'} · ${LEAD[sel.item.state] ?? LABEL[sel.item.state]}` : `Readiness · ${LABEL[sel.item.state]}`) : sel.item.kind === 'bid' ? `Open bid · ${sel.item.source === 'sam' ? 'SAM.gov' : 'added by hand'} · fit ${sel.item.fit}` : `Re-compete · ${sel.item.why ? 'USAspending feed · ' : ''}${sel.item.lane === 'sub' ? 'team with prime' : 'watch'} · fit ${sel.item.fit}`}</span><button type="button" className="fg-btn sm" onClick={() => setSel(null)}>Close</button></header>
          <div className="cap-body">
            {sel.kind === 'r' ? (
              <>
                <h2>{sel.item.title}</h2>
                {sel.item.lane === 'commercial' ? (() => { const r = sel.item; return (
                  <div className="ce-dec" role="group" aria-label="Your call on this lead">
                    {([['active', 'Pursue'], ['later', 'Watch'], ['dropped', 'Pass'], ['done', 'Won']] as [ReadyState, string][]).map(([st, l]) => (
                      <button key={st} type="button" className={`fg-btn sm ${r.state === st ? 'on' : ''}`} aria-pressed={r.state === st} disabled={busy || r.state === st}
                        onClick={() => edit({ action: 'set_status', item: r.id, status: st === 'active' ? 'in progress' : st })}>{l}</button>
                    ))}
                    <span className="ce-sub">{r.buyer ? `${r.buyer} · ` : ''}private buyer: no SAM or VetCert needed</span>
                  </div>); })() : null}
                <p>{sel.item.now}</p>
                {sel.item.blocker ? <p className="cap-block"><b>Blocked:</b> {sel.item.blocker}</p> : null}
                {sel.item.next ? <p><b>Next:</b> {sel.item.next}</p> : null}
                <ReadinessEditor key={`${sel.item.id}-${c.rev ?? 0}`} item={sel.item} edit={edit} busy={busy} />
                {sel.item.link ? <div className="fg-row"><a className="fg-btn" href={sel.item.link} target="_blank" rel="noreferrer">Open {sel.item.buyer ?? 'the page'} ↗</a></div> : null}
              </>
            ) : (
              <>
                <h2>{sel.item.title}</h2>
                {(() => { const o = sel.item; const cur = c.decisions?.[o.id]; return (
                  <div className="ce-dec" role="group" aria-label="Your call">
                    {(['bid', 'team', 'watch', 'pass'] as DecisionKind[]).map((d) => (
                      <button key={d} type="button" className={`fg-btn sm ${cur?.d === d ? 'on' : ''}`} data-d={d} aria-pressed={cur?.d === d} disabled={busy || cur?.d === d} title={DEC_HELP[d]}
                        onClick={() => edit({ action: 'decide', opp: o.id, decision: d })}>{DEC[d]}</button>
                    ))}
                    <span className="ce-sub">{cur ? `${DEC[cur.d]} · ${cur.by}, ${new Date(cur.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}${cur.note ? ` · “${cur.note}”` : ''}` : 'Your call: nothing is bid or submitted from here'}</span>
                  </div>); })()}
                {sel.item.kind === 'bid' ? (
                  <p>{sel.item.buyer}{sel.item.notice ? ` · ${sel.item.notice}` : ''}{sel.item.amount ? ` · ${money(sel.item.amount)}` : ''}{sel.item.naics ? ` · NAICS ${sel.item.naics}` : ''}. <b>Responses due {fmt(sel.item.due ?? sel.item.end)}</b> ({Math.max(0, Math.round((Date.parse(`${sel.item.due ?? sel.item.end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5))} days). {sel.item.vehicle}{sel.item.setAside ? ` · ${sel.item.setAside}` : ''}.</p>
                ) : (<>
                <p>{sel.item.buyer} · incumbent {sel.item.incumbent}{sel.item.incumbentTags?.length ? ` (${sel.item.incumbentTags.join(', ')})` : ''} · {money(sel.item.amount)} · NAICS {sel.item.naics}</p>
                <p>Current period {fmt(sel.item.start)} to {fmt(sel.item.end)}. {sel.item.vehicle}.</p></>)}
                <div className="ce-kit" data-helix-item={`Bid readiness · ${sel.item.title}`} data-helix-facts={sel.item.needs.map((n) => `${NEED[n] ?? n}: ${readyFor(n) ? LABEL[readyFor(n)!.state] : 'not tracked'}`).join('; ')}>
                  <span className="fg-label">What a bid needs, and where it stands</span>
                  <ul>{sel.item.needs.map((n) => { const r = readyFor(n); const ok = r && (r.state === 'done' || r.state === 'submitted'); return (
                    <li key={n} data-ok={ok ? '1' : r?.state === 'blocked' ? 'x' : '0'}><span aria-hidden>{ok ? '✓' : r?.state === 'blocked' ? '!' : '○'}</span><b>{NEED[n] ?? n}</b><small>{r ? `${LABEL[r.state]}${r.state === 'blocked' && r.blocker ? `: ${r.blocker.slice(0, 80)}` : ok ? '' : ` · by ${fmt(r.end)}`}` : 'not on the readiness board'}</small></li>); })}</ul>
                </div>
                {sel.item.why?.length ? <p><b>Why it scored:</b> {sel.item.why.join(' · ')}</p> : null}
                {sel.item.description && sel.item.description.toUpperCase() !== sel.item.title.toUpperCase() ? <p className="cap-desc">“{sel.item.description}”</p> : null}
                <p><b>Play:</b> {sel.item.next}</p>
                <div className="fg-row">{sel.item.kind === 'bid' ? (sel.item.link ? <a className="fg-btn" href={sel.item.link} target="_blank" rel="noreferrer">Open the solicitation ↗</a> : null) : <a className="fg-btn" href={sel.item.usaspending} target="_blank" rel="noreferrer">Award {sel.item.award} on USAspending ↗</a>}</div>
              </>
            )}
          </div>
        </section>
      ) : null}

      <div className="cap-split ce-three">
        <section className="fg-instrument">
          <header><span className="fg-label">Bid feed</span><span className="fg-label">nothing is bid or submitted without you</span></header>
          {c.ics ? <div className="ce-ics"><span>Phone calendar: deadlines, finish dates and the bids you&apos;re pursuing.</span><button type="button" className="fg-btn sm" onClick={async () => { await navigator.clipboard.writeText(c.ics!).catch(() => {}); setFlash({ ok: true, text: 'Calendar link copied. On iPhone: Settings → Calendar → Accounts → Add Subscribed Calendar. Google Calendar: Other calendars → From URL.', until: Date.now() + 12000 }); }}>Copy subscribe link</button></div> : null}
          <ul className="cap-feed">{c.feed.map((f) => <li key={f.source} data-s={f.state}><b>{f.source}</b><span className="cap-st" data-s={f.state === 'email' || f.state === 'live' ? 'done' : f.state === 'needs-key' ? 'blocked' : 'next'}>{f.state === 'email' ? 'Email alerts' : f.state === 'needs-key' ? 'Needs API key' : f.state === 'live' ? 'Live' : 'Next build'}</span><p>{f.note}</p></li>)}</ul>
        </section>
        <section className="fg-instrument">
          <header><span className="fg-label">Changes</span><span className="fg-label">who changed the board</span></header>
          {history.length ? (
            <ul className="ce-hist" data-helix-item="Capture · recent changes" data-helix-facts={history.map((h) => `${h.at.slice(0, 10)} ${h.by.name}: ${h.summary}${h.undone ? ' (undone)' : ''}`).join('; ')}>
              {history.map((h) => <li key={h.id} data-undone={h.undone ? '1' : '0'}><small>{ago(h.at)} · {h.by.name}{h.id.startsWith('hx-') ? ' via Helix' : ''}</small>{h.summary}{h.undone ? <em>undone</em> : null}</li>)}
            </ul>
          ) : <p className="ce-empty">No changes yet. Tick a step, set a status or tell Helix what got done; each change lands here.</p>}
        </section>
        <section className="fg-instrument">
          <header><span className="fg-label">Completed</span><span className="fg-label">{c.log.length} entries</span></header>
          <ul className="cap-log" data-helix-item="Capture · completed log" data-helix-facts={c.log.map((l) => `${l.date}: ${l.what}`).join('; ')}>{c.log.map((l) => <li key={l.what}><small>{fmt(l.date)}</small>{l.what}</li>)}</ul>
        </section>
      </div>
    </div>
  );
}
