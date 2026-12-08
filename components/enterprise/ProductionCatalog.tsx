'use client';
// Productions catalog (Mission Control): every production as a clickable poster card; a click opens its detail.
// Staff mode shows real key art through the staff-only /api/console/thumb/<slug> route (private Blob, never public/).
// Presentation mode is a replica of the same catalog: a production's artwork appears only if the projection marks it
// `visual` (approved by the operator or the client, mission-control present_alias.PRESENT_APPROVED); every other
// production shows a generated cover from its aliased title, so unapproved client artwork never reaches a shared screen.
import { useEffect, useRef, useState } from 'react';
import type { MissionState, MProject } from '@/lib/mission';
import { ProductionDetail, Lamp, productionLamp, ago } from '@/components/enterprise/ProductionDetail';

const NO_IMAGE = new Set(['datacenter', 'enterprise']);   // internal platforms: generated Genovus cover

function Cover({ p, present }: { p: MProject; present: boolean }) {
  const [failed, setFailed] = useState(false);
  const img = !NO_IMAGE.has(p.slug) && !failed && (!present || p.visual === true);
  const accent = p.accent ?? '#F58C36';
  return (
    <div className="cat-cover" style={{ ['--c' as string]: accent }}>
      {img ? <img src={`/api/console/thumb/${encodeURIComponent(p.slug)}`} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} /> : (
        <div className="cat-gen" aria-hidden>
          <b>{p.title.replace(/^the\s+/i, '').slice(0, 1).toUpperCase()}</b>
          <span>{p.kind}</span>
        </div>
      )}
    </div>
  );
}

export function ProductionCatalog({ m, present, now, links }: { m: MissionState; present: boolean; now: number; links?: Record<string, string> }) {
  // Staff sees every production; the presentation projection already carries only the operator-approved samples.
  const prods = m.projects;
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const opened = prods.find((p) => p.slug === openSlug) ?? null;
  useEffect(() => {
    if (!opened) return;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenSlug(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opened]);
  return (
    <section className="cat" aria-label="Productions catalog">
      <div className="cat-head"><span className="fg-label">Productions</span><span className="fg-label">{prods.length} in the catalog</span></div>
      <ul className="cat-grid">
        {prods.map((p) => {
          const lamp = productionLamp(p, m);
          const done = p.milestones.filter((x) => x.status === 'evidence').length;
          return (
            <li key={p.slug}>
              <button type="button" className={`cat-card ${openSlug === p.slug ? 'on' : ''}`} aria-pressed={openSlug === p.slug} aria-label={`${p.title}, ${p.client}: ${lamp.label}. Open details.`}
                onClick={() => setOpenSlug((s) => (s === p.slug ? null : p.slug))}
                data-helix-item={p.title} data-helix-facts={`${p.client}; ${p.kind}; stage ${p.stage ?? 'n/a'}; ${done}/${p.milestones.length} milestones with evidence`}>
                <Cover p={p} present={present} />
                <div className="cat-meta">
                  <b>{p.title}</b>
                  <span>{p.client} · {p.kind}</span>
                  <span className="cat-stage">{p.stage ?? 'Not started'}</span>
                  <div className="cat-foot"><Lamp state={lamp.state} label={lamp.label} /><em>{p.events} events · {ago(p.last_verified_at, now)}</em></div>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
      {opened ? (
        <div ref={panel} tabIndex={-1} className="cat-detail" role="region" aria-label={`${opened.title} details`} style={{ ['--c' as string]: opened.accent ?? '#F58C36' }}>
          <div className="cat-dhead">
            <div><span className="fg-label">{opened.client} · {opened.kind}</span><h2>{opened.title}</h2></div>
            <button type="button" className="fg-btn sm" onClick={() => setOpenSlug(null)} aria-label="Close details">Close</button>
          </div>
          <ProductionDetail p={opened} m={m} present={present} now={now} clientRoom={present ? undefined : links?.[opened.slug]} />
        </div>
      ) : null}
    </section>
  );
}
