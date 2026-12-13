// Printing Press: the meter on script cards and the full tier board in the room. Every number comes from manifest.press.
import type { RoomManifest } from '@/lib/writers';
import { pressCount, TIER_LABEL } from './shared';

const MARK = { done: '✓', ready: '•', next: '→', locked: '' } as const;
const STATUS = { done: 'Done', ready: 'Ready for you', next: 'Up next', locked: 'Locked' } as const;

export function PressMeter({ m }: { m: RoomManifest }) {
  const { done, total } = pressCount(m);
  if (!total) return null;
  const pct = Math.round((done / total) * 100);
  return (
    <div className="wr-meter">
      <div className="lbl"><span>Printing Press</span><span className="num">{done} of {total} plates</span></div>
      <div className="track" role="progressbar" aria-label="Printing Press progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={`${done} of ${total} plates done`}>
        <i style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function PressBoard({ m, staff = false }: { m: RoomManifest; staff?: boolean }) {
  const { done, total, next } = pressCount(m);
  if (!m.press.length) return null;
  return (
    <section className="wr-card" aria-labelledby="wr-press">
      <div className="wr-head">
        <h2 id="wr-press">Your Printing Press</h2>
        {total ? <span className="mono wr-muted">{staff ? `Tier: ${TIER_LABEL[m.tier].toUpperCase()} · ` : ''}{done} of {total} plates done</span> : null}
      </div>
      <PressMeter m={m} />
      <div className="wr-tiers">
        {m.press.map((t) => {
          const d = t.items.filter((i) => i.status === 'done').length;
          return (
            <div key={t.tier} className={'wr-tierbox' + (t.tier === m.tier ? ' current' : '')} aria-current={t.tier === m.tier ? 'step' : undefined}>
              <header>
                <h3>{t.label || TIER_LABEL[t.tier]}</h3>
                <span className="count num" aria-label={`${d} of ${t.items.length} done`}>{d} / {t.items.length}</span>
              </header>
              <ul className="wr-plates">
                {t.items.map((i) => (
                  <li key={i.id}>
                    <span className={`wr-dot ${i.status}`} aria-hidden="true">{MARK[i.status]}</span>
                    <span>
                      <b>{i.label}</b>
                      {i.gift ? <span className="wr-gift">On us</span> : null}
                      <span className="st">{STATUS[i.status]}{i.note ? ` · ${i.note}` : ''}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      {next ? <p className="wr-soft" style={{ margin: 0 }}>Next plate: <b style={{ color: 'var(--wr-cream)' }}>{next.label}</b>{next.note ? `. ${next.note}` : ''}</p> : null}
    </section>
  );
}
