'use client';
// The Capture brief as cards you can act on. Each card carries its own moves, wired to paths that already exist:
// Open (the item in this room, or its page), Ask Helix (he answers with his tools, citing solicitation pages), Send to
// an agent (Helix drafts a work order behind his Yes card; approval stays with the operator) and the call itself
// (Bid / Team / Watch / Pass, or a step done: the room's own edit, with Undo). Nothing here sends or submits anything.
import { useState } from 'react';
import type { Brief, BriefCard } from '@/lib/capture-brief';
import type { DecisionKind } from '@/lib/capture';
import { helixAsk } from '@/components/HelixDrawer';
import { DEC } from '@/components/enterprise/CaptureGantt';

const KIND: Record<BriefCard['kind'], string> = { due: 'Due', you: '◆ On you', blocked: 'Blocked', call: 'Your call', lanes: 'Lanes', eng: 'Engineering' };
const SHOWN = 6;

export function CaptureBrief({ brief, date, busy, decided, openOpp, openItem, edit }: {
  brief: Brief; date: string; busy: boolean;
  decided: (opp: string) => DecisionKind | undefined;
  openOpp: (id: string) => boolean; openItem: (id: string) => boolean;
  edit: (args: Record<string, unknown>) => Promise<unknown>;
}) {
  const [all, setAll] = useState(false);
  const cards = brief.cards ?? [];
  const shown = all ? cards : cards.slice(0, SHOWN);
  const facts = `${brief.headline}. ${cards.map((c) => `${KIND[c.kind]}: ${c.title} (${c.why})`).join('. ')}`;
  const ask = (c: BriefCard, q: string) => helixAsk({ question: q, context: `Capture brief card: ${c.title}` });

  return (
    <section className="fg-instrument cb" data-helix-item="Capture · today's brief" data-helix-facts={facts}>
      <header className="cb-head">
        <span className="fg-label">Today · {date}</span>
        <b className="cb-headline">{cards.length ? `${cards.length} thing${cards.length > 1 ? 's' : ''} to move` : 'Nothing needs you right now'}</b>
        <span className="fg-label">{brief.headline}</span>
      </header>
      <ol className="cb-list">
        {shown.map((c) => {
          const cur = c.opp ? decided(c.opp) : undefined;
          return (
            <li key={c.id} className="cb-card" data-kind={c.kind}>
              <div className="cb-meta"><span className="cb-kind">{KIND[c.kind]}</span><span>{c.where}</span></div>
              <b className="cb-title">{c.title}</b>
              <span className="cb-why">{c.why}</span>
              {c.highlight ? (
                <blockquote className="cb-hl"><span className="fg-label">The Reader · {c.highlight.cite}</span>{c.highlight.text}</blockquote>
              ) : null}
              <div className="cb-acts">
                {c.opp || c.item ? (
                  <button type="button" className="fg-btn sm" onClick={() => { const ok = c.opp ? openOpp(c.opp) : openItem(c.item!); if (!ok && c.link) window.open(c.link.href, c.link.external ? '_blank' : '_self', 'noopener'); }}>Open</button>
                ) : c.link ? (
                  <a className="fg-btn sm" href={c.link.href} target={c.link.external ? '_blank' : undefined} rel={c.link.external ? 'noreferrer' : undefined}>Open {c.link.label}</a>
                ) : null}
                {c.opp && c.link?.external ? <a className="fg-btn sm" href={c.link.href} target="_blank" rel="noreferrer">{c.link.label} ↗</a> : null}
                <button type="button" className="fg-btn sm cb-ask" onClick={() => ask(c, c.ask)}>Ask Helix</button>
                {c.send ? <button type="button" className="fg-btn sm" title="Helix drafts a work order; nothing runs until you approve it" onClick={() => ask(c, c.send!)}>Send to an agent</button> : null}
                {c.decide && c.opp ? (
                  <span className="cb-decide" role="group" aria-label="Your call">
                    {(['bid', 'team', 'watch', 'pass'] as DecisionKind[]).map((d) => (
                      <button key={d} type="button" className="fg-btn sm" aria-pressed={cur === d} disabled={busy} onClick={() => void edit({ action: 'decide', opp: c.opp, decision: d })}>{DEC[d]}</button>
                    ))}
                  </span>
                ) : null}
                {c.steps?.length && c.item ? (
                  <span className="cb-steps" role="group" aria-label="Mark a step done">
                    {c.steps.map((s) => (
                      <button key={s} type="button" className="fg-btn sm" disabled={busy} title={`Mark “${s}” done (you can undo)`} onClick={() => void edit({ action: 'step_done', item: c.item, step: s })}>✓ {s.length > 34 ? `${s.slice(0, 33)}…` : s}</button>
                    ))}
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {cards.length > SHOWN ? <button type="button" className="fg-btn sm cb-more" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show ${cards.length - SHOWN} more`}</button> : null}
    </section>
  );
}
