'use client';
// Opportunity vs wins (operator 2026-12-17): the dollars on the table against the dollars we win, as the team's goal.
// Stated values only: opportunities with no posted amount are counted, never guessed. Each Bid or Team call lists here
// with its value and its result (Submitted / Won / Lost), set by the operator; a value can be added when the solicitation
// states one the feed didn't carry. Same edit engine as the rest of the room, so every change can be undone.
import { useState } from 'react';
import type { Decision, OutcomeKind } from '@/lib/capture';
import type { CaptureKpi as Kpi } from '@/lib/capture-kpi';
import type { Edit } from '@/components/enterprise/CaptureEdit';

const usd = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : `$${Math.round(n).toLocaleString('en-US')}`);
const pct = (x: number | null) => (x === null ? 'n/a' : x > 0 && x < 0.001 ? '<0.1%' : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);
const OUT: [OutcomeKind, string][] = [['submitted', 'Submitted'], ['won', 'Won'], ['lost', 'Lost']];

export function CaptureKpi({ kpi, decisions, values, edit, busy }: {
  kpi: Kpi; decisions: Record<string, Decision>; values: Record<string, { amount: number }>; edit: Edit; busy: boolean;
}) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const calls = Object.entries(decisions).filter(([, d]) => d.d === 'bid' || d.d === 'team')
    .sort(([, a], [, b]) => (a.outcome ? 1 : 0) - (b.outcome ? 1 : 0) || b.at.localeCompare(a.at));
  const worth = (id: string, d: Decision) => kpi.callUsd?.[id] ?? d.outcome?.amount ?? values[id]?.amount ?? d.amount ?? 0;
  const w = (x: number) => (kpi.available > 0 ? `${Math.min(100, (x / kpi.available) * 100)}%` : '0%');
  const facts = `Available now ${usd(kpi.available)}: open bids ${usd(kpi.openBids.usd)} (${kpi.openBids.n} with a posted value, ${kpi.openBids.noValue} without), re-competes ${usd(kpi.recompetes.usd)} (${kpi.recompetes.n}, last award value). Pursuing ${usd(kpi.pursuing.usd)} (${kpi.pursuing.n} calls, ${kpi.pursuing.noValue} without a value). Submitted ${usd(kpi.submitted.usd)} (${kpi.submitted.n}). Won ${usd(kpi.won.usd)} (${kpi.won.n}), lost ${kpi.lost.n}, win rate ${pct(kpi.winRate)}, share of available ${pct(kpi.share)}.`;

  return (
    <section className="fg-instrument kpi" data-helix-item="Capture · opportunity vs wins" data-helix-facts={facts}>
      <header><span className="fg-label">Opportunity vs wins</span><span className="fg-label">stated values only · nothing guessed</span></header>
      <div className="kpi-row">
        <div className="kpi-cell"><span className="fg-label">Available now</span><b>{usd(kpi.available)}</b>
          <small>Open bids {usd(kpi.openBids.usd)} ({kpi.openBids.n} priced{kpi.openBids.noValue ? `, +${kpi.openBids.noValue} with no posted value` : ''}) · re-competes {usd(kpi.recompetes.usd)} ({kpi.recompetes.n}, last award value)</small></div>
        <div className="kpi-cell"><span className="fg-label">Pursuing</span><b>{usd(kpi.pursuing.usd)}</b>
          <small>{kpi.pursuing.n} Bid or Team calls{kpi.pursuing.noValue ? ` · ${kpi.pursuing.noValue} need a value` : ''}</small></div>
        <div className="kpi-cell"><span className="fg-label">Submitted</span><b>{usd(kpi.submitted.usd)}</b><small>{kpi.submitted.n} waiting on a decision</small></div>
        <div className="kpi-cell" data-won="1"><span className="fg-label">Won</span><b>{usd(kpi.won.usd)}</b>
          <small>{kpi.won.n} won · {kpi.lost.n} lost · win rate {pct(kpi.winRate)} · {pct(kpi.share)} of what&apos;s available</small></div>
      </div>
      <div className="kpi-bar" role="img" aria-label={`Of ${usd(kpi.available)} available: ${usd(kpi.won.usd)} won, ${usd(kpi.submitted.usd)} submitted, ${usd(kpi.pursuing.usd)} pursuing`}>
        <span data-k="won" style={{ width: w(kpi.won.usd) }} /><span data-k="sub" style={{ width: w(kpi.submitted.usd) }} /><span data-k="pur" style={{ width: w(kpi.pursuing.usd) }} />
      </div>
      <div className="kpi-legend" aria-hidden><i data-k="won" />Won <i data-k="sub" />Submitted <i data-k="pur" />Pursuing <i data-k="all" />Available</div>
      {calls.length ? (
        <ul className="kpi-calls">
          {calls.map(([id, d]) => { const v = worth(id, d); return (
            <li key={id}>
              <div className="kpi-what"><b>{d.title ?? id}</b><small>{d.d === 'team' ? 'Team · ' : ''}{d.buyer ? `${d.buyer.split(' · ')[0]} · ` : ''}{d.outcome ? `${d.outcome.o === 'won' ? 'Won' : d.outcome.o === 'lost' ? 'Lost' : 'Submitted'} ${new Date(d.outcome.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'Pursuing'}</small></div>
              {v > 0 ? <span className="kpi-v">{usd(v)}</span> : (
                <form className="kpi-add" onSubmit={(e) => { e.preventDefault(); const a = draft[id]; if (a) void edit({ action: 'set_value', opp: id, amount: a, note: 'entered in the Capture room' }).then((r) => r.ok && setDraft((x) => ({ ...x, [id]: '' }))); }}>
                  <label className="sr-only" htmlFor={`kv-${id}`}>Value of {d.title ?? id}</label>
                  <input id={`kv-${id}`} inputMode="decimal" placeholder="Add value, e.g. 89,000" value={draft[id] ?? ''} onChange={(e) => setDraft((x) => ({ ...x, [id]: e.target.value }))} />
                  <button type="submit" className="fg-btn sm" disabled={busy || !draft[id]}>Save</button>
                </form>)}
              <div className="ce-dec" role="group" aria-label={`Result for ${d.title ?? id}`}>
                {OUT.map(([o, l]) => (
                  <button key={o} type="button" className={`fg-btn sm ${d.outcome?.o === o ? 'on' : ''}`} data-o={o} aria-pressed={d.outcome?.o === o} disabled={busy || d.outcome?.o === o}
                    onClick={() => edit({ action: 'outcome', opp: id, outcome: o })}>{l}</button>
                ))}
              </div>
            </li>); })}
        </ul>
      ) : <p className="kpi-empty">Mark an opportunity Bid or Team and it lists here with its value and result.</p>}
    </section>
  );
}
