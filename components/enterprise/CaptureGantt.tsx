'use client';
// Capture Gantt as a calendar: Day / Week / Month / Quarter / Year views with previous / today / next, a two-tier time
// scale sized to the view (days, weeks or months), weekend shading at day scale and a today line. The item column is
// sticky and grouped (Dates & deadlines, Open bids, Readiness, Re-compete watch, Team with primes, USAspending feed); each group
// collapses, shows what is in view, and each item carries a status dot, a title and one line of detail.
import { useEffect, useMemo, useState } from 'react';
import type { Decision, DecisionKind, Milestone, Opportunity, Readiness, ReadyState } from '@/lib/capture';

export type View = 'day' | 'week' | 'month' | 'quarter' | 'year';
const VIEWS: { id: View; label: string; key: string }[] = [
  { id: 'day', label: 'Day', key: 'd' }, { id: 'week', label: 'Week', key: 'w' }, { id: 'month', label: 'Month', key: 'm' },
  { id: 'quarter', label: 'Quarter', key: 'q' }, { id: 'year', label: 'Year', key: 'y' },
];
const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
const utc = (y: number, m: number, d = 1) => Date.UTC(y, m, d);
const fmt = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const short = (d: string) => fmt(ms(d), { month: 'short', day: 'numeric', year: 'numeric' });
const money = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`);

const STATE: Record<ReadyState, string> = { done: 'Done', submitted: 'Submitted', active: 'In progress', blocked: 'Blocked', next: 'Next', later: 'Later', dropped: 'Dropped' };
const ORDER: ReadyState[] = ['blocked', 'active', 'next', 'submitted', 'done', 'later', 'dropped'];
const KIND: Record<Milestone['kind'], string> = { deadline: 'Deadline', target: 'Target', event: 'Done' };
export const DEC: Record<DecisionKind, string> = { bid: 'Bid', team: 'Team', watch: 'Watch', pass: 'Pass' };
const DEC_RANK: Record<string, number> = { bid: 0, team: 1, watch: 2, none: 3, pass: 4 };

/** The calendar period containing `anchor` for a view: [start, end) in UTC ms. */
export function period(view: View, anchor: number): [number, number] {
  const d = new Date(anchor); const y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (view === 'day') { const s = utc(y, m, d.getUTCDate()); return [s, s + DAY]; }
  if (view === 'week') { const s = utc(y, m, d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * DAY; return [s, s + 7 * DAY]; }
  if (view === 'month') return [utc(y, m), utc(y, m + 1)];
  if (view === 'quarter') { const q = Math.floor(m / 3) * 3; return [utc(y, q), utc(y, q + 3)]; }
  return [utc(y, 0), utc(y + 1, 0)];
}
function step(view: View, anchor: number, dir: -1 | 1): number {
  const d = new Date(anchor); const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  if (view === 'day') return anchor + dir * DAY;
  if (view === 'week') return anchor + dir * 7 * DAY;
  if (view === 'month') return utc(y, m + dir, 1);
  if (view === 'quarter') return utc(y, m + 3 * dir, 1);
  return utc(y + dir, m, Math.min(day, 28));
}
function title(view: View, [s, e]: [number, number]): string {
  const last = e - DAY;
  if (view === 'day') return fmt(s, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  if (view === 'week') { const same = new Date(s).getUTCMonth() === new Date(last).getUTCMonth(); return `${fmt(s, { month: 'short', day: 'numeric' })} – ${same ? new Date(last).getUTCDate() : fmt(last, { month: 'short', day: 'numeric' })}, ${new Date(last).getUTCFullYear()}`; }
  if (view === 'month') return fmt(s, { month: 'long', year: 'numeric' });
  if (view === 'quarter') return `Q${Math.floor(new Date(s).getUTCMonth() / 3) + 1} ${new Date(s).getUTCFullYear()} · ${fmt(s, { month: 'short' })} – ${fmt(last, { month: 'short' })}`;
  return String(new Date(s).getUTCFullYear());
}
type Col = { s: number; e: number; label: string; weekend?: boolean; today?: boolean };
/** Upper tier (grouping) and lower tier (cells) of the time scale. */
function scale(view: View, [S, E]: [number, number], today: number): { top: Col[]; cells: Col[] } {
  const days = (): Col[] => { const out: Col[] = []; for (let t = S; t < E; t += DAY) { const wd = new Date(t).getUTCDay(); out.push({ s: t, e: t + DAY, label: view === 'month' ? String(new Date(t).getUTCDate()) : fmt(t, { weekday: 'short', day: 'numeric' }), weekend: wd === 0 || wd === 6, today: t === today }); } return out; };
  const months = (): Col[] => { const out: Col[] = []; let t = S; while (t < E) { const d = new Date(t); const n = utc(d.getUTCFullYear(), d.getUTCMonth() + 1); out.push({ s: t, e: Math.min(n, E), label: fmt(t, { month: view === 'year' ? 'short' : 'long' }) }); t = n; } return out; };
  const weeks = (): Col[] => { const out: Col[] = []; let t = period('week', S)[0]; while (t < E) { const n = t + 7 * DAY; const s = Math.max(t, S); out.push({ s, e: Math.min(n, E), label: fmt(s, { month: 'short', day: 'numeric' }), today: today >= t && today < n }); t = n; } return out; };
  if (view === 'day') return { top: [{ s: S, e: E, label: fmt(S, { month: 'long', year: 'numeric' }) }], cells: [{ s: S, e: E, label: fmt(S, { weekday: 'long', day: 'numeric' }), today: S === today }] };
  if (view === 'week') return { top: months(), cells: days() };
  if (view === 'month') return { top: weeks().map((w) => ({ ...w, label: w.e - w.s >= 3 * DAY ? `${fmt(w.s, { month: 'short', day: 'numeric' })}–${new Date(w.e - DAY).getUTCDate()}` : '' })), cells: days() };
  if (view === 'quarter') return { top: months(), cells: weeks().map((w) => ({ ...w, label: w.e - w.s >= 4 * DAY ? String(new Date(w.s).getUTCDate()) : '' })) };
  const qs: Col[] = []; for (let q = 0; q < 4; q++) { const s = utc(new Date(S).getUTCFullYear(), q * 3); qs.push({ s, e: utc(new Date(S).getUTCFullYear(), q * 3 + 3), label: `Q${q + 1}` }); }
  return { top: qs, cells: months() };
}

type Row =
  | { k: 'ms'; id: string; m: Milestone }
  | { k: 'r'; id: string; r: Readiness }
  | { k: 'o'; id: string; o: Opportunity };
type Group = { id: string; name: string; note: string; rows: Row[]; more?: { shown: number; total: number } };

const span = (row: Row): [number, number] =>
  row.k === 'ms' ? [ms(row.m.date), ms(row.m.date) + DAY] : row.k === 'r' ? [ms(row.r.start), ms(row.r.end) + DAY] : [ms(row.o.posted ?? row.o.start), ms(row.o.due ?? row.o.end) + DAY];

export function CaptureGantt({ readiness, milestones, curated, live, bids = [], decisions = {}, sel, onSelect }: {
  readiness: Readiness[]; milestones: Milestone[]; curated: Opportunity[]; live: Opportunity[]; bids?: Opportunity[]; decisions?: Record<string, Decision>;
  sel: { kind: 'r' | 'o'; id: string } | null; onSelect: (row: { kind: 'r'; item: Readiness } | { kind: 'o'; item: Opportunity }) => void;
}) {
  const today = useMemo(() => { const n = new Date(); return utc(n.getFullYear(), n.getMonth(), n.getDate()); }, []);
  const [view, setView] = useState<View>('quarter');
  const [anchor, setAnchor] = useState(today);
  const [inViewOnly, setInViewOnly] = useState(true);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [allFeed, setAllFeed] = useState(false);
  const [showPassed, setShowPassed] = useState(false);

  useEffect(() => {   // remember the operator's view between visits
    const v = localStorage.getItem('capture.view') as View | null;
    if (v && VIEWS.some((x) => x.id === v)) setView(v);
    const c = localStorage.getItem('capture.closed'); if (c) try { setClosed(JSON.parse(c)); } catch {}
  }, []);
  const pick = (v: View) => { setView(v); localStorage.setItem('capture.view', v); };
  const toggle = (id: string) => setClosed((c) => { const n = { ...c, [id]: !c[id] }; localStorage.setItem('capture.closed', JSON.stringify(n)); return n; });

  const win = period(view, anchor);
  const [S, E] = win;
  const { top, cells } = scale(view, win, today);
  const at = (t: number) => Math.min(100, Math.max(0, ((t - S) / (E - S)) * 100));
  const inWin = (row: Row) => { const [s, e] = span(row); return s < E && e > S; };

  const dk = (o: Opportunity) => decisions[o.id]?.d ?? 'none';
  const keep = (o: Opportunity) => showPassed || dk(o) !== 'pass';
  // decided Bid / Team first, then Watch, then undecided by fit; passed ones only on request
  const byCall = (a: Opportunity, b: Opportunity) => DEC_RANK[dk(a)] - DEC_RANK[dk(b)];
  const passed = [...curated, ...live, ...bids].filter((o) => dk(o) === 'pass').length;
  const feedRows = live.filter(keep).sort((a, b) => byCall(a, b) || b.fit - a.fit);
  const feedShown = allFeed ? feedRows : feedRows.slice(0, 12);
  const groups: Group[] = [
    { id: 'dates', name: 'Dates & deadlines', note: 'Filing deadlines, targets and finished events', rows: [...milestones].sort((a, b) => a.date.localeCompare(b.date)).map((m) => ({ k: 'ms', id: `ms-${m.date}-${m.title}`, m })) },
    { id: 'bids', name: 'Open bids', note: bids.length ? 'Open solicitations, by your call then fit; ◆ marks the response due date' : 'SAM.gov bids arrive daily once the API key is added; add one by hand or tell Helix', rows: bids.filter(keep).sort((a, b) => byCall(a, b) || b.fit - a.fit || (a.due ?? '').localeCompare(b.due ?? '')).map((o) => ({ k: 'o', id: o.id, o })) },
    { id: 'ready', name: 'Readiness', note: 'Registrations and certifications, most urgent first', rows: readiness.filter((r) => r.state !== 'dropped').sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.start.localeCompare(b.start)).map((r) => ({ k: 'r', id: r.id, r })) },
    { id: 'real', name: 'Re-compete watch', note: 'Real awards sized for GSS, by end date', rows: curated.filter((o) => o.lane === 'real' && keep(o)).sort((a, b) => byCall(a, b) || a.end.localeCompare(b.end)).map((o) => ({ k: 'o', id: o.id, o })) },
    { id: 'sub', name: 'Team with primes', note: 'Large awards: subcontract with the incumbent or challenger', rows: curated.filter((o) => o.lane === 'sub' && keep(o)).sort((a, b) => byCall(a, b) || a.end.localeCompare(b.end)).map((o) => ({ k: 'o', id: o.id, o })) },
    { id: 'feed', name: 'USAspending feed', note: 'Daily scan of Georgia IT awards, best fit first', rows: feedShown.map((o) => ({ k: 'o', id: o.id, o })), more: { shown: feedShown.length, total: feedRows.length } },
  ];

  const go = (dir: -1 | 1) => setAnchor((a) => step(view, a, dir));
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    else if (e.key.toLowerCase() === 't') setAnchor(today);
    else { const v = VIEWS.find((x) => x.key === e.key.toLowerCase()); if (v) pick(v.id); }
  };
  const dayScale = view === 'day' || view === 'week' || view === 'month';
  const inViewCount = groups.reduce((n, g) => n + g.rows.filter(inWin).length, 0);

  return (
    <section className="fg-instrument cg" aria-label="Capture calendar" onKeyDown={onKey}
      data-helix-item="Capture calendar" data-helix-facts={`${VIEWS.find((v) => v.id === view)?.label} view, ${title(view, win)}; ${inViewCount} items in view`}>
      <header className="cg-bar">
        <div className="cg-views" role="group" aria-label="Calendar view">
          {VIEWS.map((v) => <button key={v.id} type="button" className={`fg-btn sm ${view === v.id ? 'on' : ''}`} aria-pressed={view === v.id} onClick={() => pick(v.id)} title={`${v.label} view (${v.key.toUpperCase()})`}>{v.label}</button>)}
        </div>
        <div className="cg-nav">
          <button type="button" className="fg-btn sm" onClick={() => go(-1)} aria-label={`Previous ${view}`} title="Previous (←)">‹</button>
          <button type="button" className="fg-btn sm" onClick={() => setAnchor(today)} disabled={today >= S && today < E} title="Today (T)">Today</button>
          <button type="button" className="fg-btn sm" onClick={() => go(1)} aria-label={`Next ${view}`} title="Next (→)">›</button>
          <h3 className="cg-title" aria-live="polite">{title(view, win)}</h3>
        </div>
        <label className="cg-toggle"><input type="checkbox" checked={inViewOnly} onChange={(e) => setInViewOnly(e.target.checked)} /> Only items in this {view}</label>
        {passed ? <label className="cg-toggle"><input type="checkbox" checked={showPassed} onChange={(e) => setShowPassed(e.target.checked)} /> Show {passed} passed</label> : null}
      </header>

      <div className="cg-scroll fg-well" role="table" aria-label={`Capture calendar, ${title(view, win)}`} data-view={view}>
        <div className="cg-row cg-scale" role="row">
          <div className="cg-item cg-corner" role="columnheader"><span className="fg-label">Item</span><span className="fg-label">{inViewCount} in view</span></div>
          <div className="cg-time" role="columnheader">
            <div className="cg-tier top">{top.map((c) => <span key={c.s} style={{ left: `${at(c.s)}%`, width: `${at(c.e) - at(c.s)}%` }}>{c.label}</span>)}</div>
            <div className="cg-tier cells">{cells.map((c) => <span key={c.s} data-weekend={c.weekend ? '1' : undefined} data-today={c.today ? '1' : undefined} style={{ left: `${at(c.s)}%`, width: `${at(c.e) - at(c.s)}%` }}>{c.label}</span>)}</div>
          </div>
        </div>

        <div className="cg-body">
          <div className="cg-grid" aria-hidden>
            {cells.map((c) => <i key={c.s} data-weekend={dayScale && c.weekend ? '1' : undefined} style={{ left: `${at(c.s)}%`, width: `${at(c.e) - at(c.s)}%` }} />)}
            {today >= S && today < E ? <b className="cg-now" style={{ left: `${view === 'day' ? 50 : at(today + DAY / 2)}%` }}><em>Today</em></b> : null}
          </div>

          {groups.map((g) => {
            const visible = inViewOnly ? g.rows.filter(inWin) : g.rows;
            const open = !closed[g.id];
            return (
              <div key={g.id} className="cg-group" role="rowgroup" data-group={g.id}>
                <div className="cg-row cg-ghead" role="row">
                  <div className="cg-item" role="rowheader">
                    <button type="button" className="cg-caret" aria-expanded={open} onClick={() => toggle(g.id)}>
                      <span aria-hidden>{open ? '▾' : '▸'}</span><b>{g.name}</b>
                      <span className="cg-count">{inViewOnly ? `${visible.length} of ${g.rows.length}` : g.rows.length}</span>
                    </button>
                    <span className="cg-note">{g.note}</span>
                  </div>
                  <div className="cg-time" role="cell">{g.more && g.more.total > 12 && open ? <button type="button" className="fg-btn sm cg-more" onClick={() => setAllFeed((x) => !x)}>{allFeed ? 'Top 12' : `All ${g.more.total}`}</button> : null}</div>
                </div>
                {open ? (visible.length ? visible.map((row) => <GRow key={row.id} row={row} at={at} S={S} E={E} view={view} sel={sel} onSelect={onSelect} call={row.k === 'o' ? decisions[row.o.id]?.d : undefined} />)
                  : <div className="cg-row cg-empty" role="row"><div className="cg-item" role="cell">Nothing in this {view}.</div><div className="cg-time" role="cell" /></div>) : null}
              </div>
            );
          })}
        </div>
      </div>
      <footer className="cg-legend" aria-label="Legend">
        <span><i data-s="blocked" />Blocked</span><span><i data-s="active" />In progress</span><span><i data-s="next" />Next</span><span><i data-s="done" />Done / submitted</span><span><i data-s="later" />Later</span><span><i data-s="award" />Current award period</span><span><i data-s="bid" />Open bid</span><span><i data-s="call-bid" />Your call: Bid / Team</span>
        <span><em className="cg-dia" data-k="deadline" />Deadline</span><span><em className="cg-dia" data-k="target" />Target</span><span><em className="cg-dia" data-k="recompete" />Re-compete</span>
        <span className="cg-keys">Keys: D W M Q Y views · ← → move · T today</span>
      </footer>
    </section>
  );
}

function GRow({ row, at, S, E, view, sel, onSelect, call }: {
  row: Row; at: (t: number) => number; S: number; E: number; view: View; call?: DecisionKind;
  sel: { kind: 'r' | 'o'; id: string } | null; onSelect: (row: { kind: 'r'; item: Readiness } | { kind: 'o'; item: Opportunity }) => void;
}) {
  const [s, e] = span(row);
  const before = e <= S, after = s >= E;
  const click = row.k === 'r' ? () => onSelect({ kind: 'r', item: row.r }) : row.k === 'o' ? () => onSelect({ kind: 'o', item: row.o }) : undefined;
  const selected = !!sel && ((row.k === 'r' && sel.kind === 'r' && sel.id === row.r.id) || (row.k === 'o' && sel.kind === 'o' && sel.id === row.o.id));
  const bid = row.k === 'o' && row.o.kind === 'bid';
  const state = row.k === 'r' ? row.r.state : row.k === 'o' ? (call ? `call-${call}` : bid ? 'bid' : 'award') : row.m.kind;
  const end = row.k === 'o' ? (row.o.due ?? row.o.end) : '';
  const name = row.k === 'r' ? row.r.title : row.k === 'o' ? row.o.title : row.m.title;
  const meta = row.k === 'r'
    ? [STATE[row.r.state], row.r.needsSam ? 'needs SAM' : '', row.r.done ? `done ${short(row.r.done)}` : `${short(row.r.start)} → ${short(row.r.end)}`, row.r.steps?.some((x) => !x.done && x.who === 'operator') ? 'action for you' : ''].filter(Boolean).join(' · ')
    : row.k === 'o' ? [call ? DEC[call] : '', row.o.buyer.split(' · ')[0], row.o.amount ? money(row.o.amount) : '', `fit ${row.o.fit}`, bid ? `due ${short(end)}` : `ends ${short(row.o.end)}`, row.o.setAside ?? ''].filter(Boolean).join(' · ')
    : `${KIND[row.m.kind]} · ${short(row.m.date)}`;
  const facts = row.k === 'r' ? `${row.r.title}: ${meta}${row.r.blocker ? `; blocker: ${row.r.blocker}` : ''}` : row.k === 'o' ? (bid ? `Open bid ${row.o.title}: ${row.o.buyer}, responses due ${end}, fit ${row.o.fit}${row.o.setAside ? `, ${row.o.setAside}` : ''}; your call: ${call ? DEC[call] : 'undecided'}` : `${row.o.title}: ${row.o.buyer}, incumbent ${row.o.incumbent}${row.o.incumbentTags?.length ? ` (${row.o.incumbentTags.join(', ')})` : ''}, ${money(row.o.amount)}, fit ${row.o.fit}, period ends ${row.o.end}; ${row.o.vehicle}; your call: ${call ? DEC[call] : 'undecided'}`) : `${row.m.title}: ${meta}`;
  const L = at(s), R = at(e), W = Math.max(R - L, 0);
  const fin = row.k === 'r' ? row.r.end : end;
  const label = row.k === 'ms' ? '' : view === 'day' ? (row.k === 'r' ? `${STATE[row.r.state]} · ${short(row.r.start)} → ${short(row.r.end)}` : bid ? `Open · responses due ${short(end)}` : `Award period ${short(row.o.start)} → ${short(row.o.end)}`) : W > 22 ? `${s < S ? '→ ' : ''}${bid ? 'due ' : ''}${short(fin)}` : '';
  return (
    <div className="cg-row" role="row" aria-selected={click ? selected : undefined} data-click={click ? '1' : undefined} onClick={click}
      data-helix-item={`Capture · ${name}`} data-helix-facts={facts}>
      <div className="cg-item" role="rowheader">
        <i className="cg-dot" data-s={state} aria-hidden />
        <div className="cg-text">
          {click ? <button type="button" className="cg-name" onClick={(ev) => { ev.stopPropagation(); click(); }} title={name}>{name}</button> : <span className="cg-name" title={name}>{name}</span>}
          <span className="cg-meta">{meta}</span>
        </div>
      </div>
      <div className="cg-time" role="cell">
        {before ? <span className="cg-off left">← {row.k === 'ms' ? short(row.m.date) : `ended ${short(row.k === 'r' ? row.r.end : row.o.end)}`}</span>
          : after ? <span className="cg-off right">{row.k === 'ms' ? short(row.m.date) : `starts ${short(row.k === 'r' ? row.r.start : row.o.start)}`} →</span>
          : row.k === 'ms' ? <em className="cg-dia" data-k={row.m.kind} style={{ left: `${view === 'day' ? 50 : at(s + DAY / 2)}%` }} title={`${KIND[row.m.kind]}: ${short(row.m.date)}`} />
          : <>
              <span className="cg-barr" data-s={state} data-cut={`${s < S ? 'l' : ''}${e > E ? 'r' : ''}`} style={{ left: `${L}%`, width: `${Math.max(W, 0.6)}%` }} title={`${short(row.k === 'r' ? row.r.start : row.o.posted ?? row.o.start)} → ${short(fin)}`}>{label ? <span>{label}</span> : null}</span>
              {row.k === 'o' && e > S && e <= E ? <em className="cg-dia" data-k={bid ? 'deadline' : 'recompete'} style={{ left: `${at(e - DAY / 2)}%` }} title={bid ? `Responses due ${short(end)}` : `Re-compete: period ends ${short(row.o.end)}`} /> : null}
            </>}
      </div>
    </div>
  );
}
