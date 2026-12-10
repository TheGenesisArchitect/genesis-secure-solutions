'use client';
// Productions catalog (Mission Control): every production as a clickable poster card; a click opens its detail.
// Staff mode shows real key art through the staff-only /api/console/thumb/<slug> route (private Blob, never public/).
// Presentation mode is a replica of the same catalog: a production's artwork appears only if the projection marks it
// `visual` (approved by the operator or the client, mission-control present_alias.PRESENT_APPROVED); every other
// production shows a generated cover from its aliased title, so unapproved client artwork never reaches a shared screen.
// A click opens the production's ASSET WORKSTATION under the grid (components/enterprise/AssetWorkstation.tsx). Helix
// (voice) and the dock drive it with a `genovus:workstation` event: open a production's asset, highlight or focus a room
// window, open the full workstation. Refused in presentation mode.
import { useEffect, useRef, useState } from 'react';
import type { MissionState, MProject } from '@/lib/mission';
import { PresentEye } from '@/components/enterprise/PresentEye';
import { Lamp, productionLamp, ago } from '@/components/enterprise/ProductionDetail';
import { AssetWorkstation, type WsCommand, type WsDepth } from '@/components/enterprise/AssetWorkstation';
import { resolveAsset, resolveProduction, resolveWindow, type AssetKind } from '@/lib/asset-workstation';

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
  const [asset, setAsset] = useState<AssetKind | null>(null);
  const [cmd, setCmd] = useState<WsCommand | null>(null);
  const [full, setFull] = useState(false);
  // deep link from the Client Workspace / Files: /console/enterprise/mission?ws=<slug>&asset=<registry asset id>
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const ws = q.get('ws'), as = q.get('asset');
    if (ws && /^[a-z0-9][a-z0-9-]{0,39}$/.test(ws)) { setOpenSlug(ws); if (as && /^[A-Za-z0-9._-]{1,60}$/.test(as)) setAsset(as as AssetKind); }
  }, []);
  const panel = useRef<HTMLDivElement>(null);
  const opened = prods.find((p) => p.slug === openSlug) ?? null;
  const openedSlug = opened?.slug;
  useEffect(() => {
    if (!openedSlug) return;
    panel.current?.focus({ preventScroll: true });
    // Esc closes only a workstation at glance; in focus or full, the workstation's own Esc steps back one depth first.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && (panel.current?.querySelector<HTMLElement>('.ws')?.dataset.depth ?? 'glance') === 'glance') setOpenSlug(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openedSlug]);
  useEffect(() => { const f = (e: Event) => setFull(!!(e as CustomEvent).detail); window.addEventListener('genovus:ws-full', f); return () => window.removeEventListener('genovus:ws-full', f); }, []);
  // Helix / dock: { action: open | highlight | focus | full | glance | close, production?, asset?, window?, reply? }
  const prodsRef = useRef(prods); prodsRef.current = prods;
  const openRef = useRef(openSlug); openRef.current = openSlug;
  useEffect(() => {
    let n = 0;
    const onCmd = (e: Event) => {
      const d = (e as CustomEvent<{ action?: string; production?: unknown; asset?: unknown; window?: unknown; reply?: (r: Record<string, unknown>) => void }>).detail ?? {};
      const reply = d.reply ?? (() => {});
      if (present) return reply({ ok: false, error: 'The workstation takes no Helix commands in presentation mode.' });
      const list = prodsRef.current;
      let slug = openRef.current;
      if (d.production) {
        const r = resolveProduction(list, d.production);
        if ('error' in r) return reply({ ok: false, error: r.error, choices: r.choices });
        slug = r.slug;
      }
      if (!slug) return reply({ ok: false, error: 'Which production? No workstation is open.', choices: list.map((p) => p.title) });
      if (d.action === 'close') { setOpenSlug(null); return reply({ ok: true, closed: true }); }
      const kind = d.asset ? resolveAsset(d.asset) : null;
      const win = d.window ? resolveWindow(d.window) : null;
      if (d.window && !win) return reply({ ok: false, error: `No room window called “${d.window}”. Windows: Engineering Chamber, Sound Studio, Agent Universe, Client side.` });
      const depth: WsDepth | undefined = d.action === 'full' ? 'full' : d.action === 'focus' ? 'focus' : d.action === 'glance' ? 'glance' : undefined;
      if (slug !== openRef.current) { setOpenSlug(slug); setAsset(kind); }
      setCmd({ nonce: ++n, asset: kind, window: win, depth, highlight: d.action !== 'glance', reply });
    };
    window.addEventListener('genovus:workstation', onCmd);
    return () => window.removeEventListener('genovus:workstation', onCmd);
  }, [present]);
  useEffect(() => { setCmd(null); }, [present]);
  return (
    <section className={`cat ${full ? 'cat-full' : ''}`} aria-label="Productions catalog">
      <div className="cat-head"><span className="fg-label">Productions</span><span className="fg-label">{prods.length} in the catalog</span></div>
      <ul className="cat-grid">
        {prods.map((p) => {
          const lamp = productionLamp(p, m);
          const done = p.milestones.filter((x) => x.status === 'evidence').length;
          return (
            <li key={p.slug} className="ps-eye-host">
              <button type="button" data-slug={p.slug} className={`cat-card ${openSlug === p.slug ? 'on' : ''}`} aria-pressed={openSlug === p.slug} aria-label={`${p.title}, ${p.client}: ${lamp.label}. Open details.`}
                onClick={() => { setAsset(null); setCmd(null); setOpenSlug((s) => (s === p.slug ? null : p.slug)); }}
                data-helix-item={p.title} data-helix-facts={`${p.client}; ${p.kind}; stage ${p.stage ?? 'n/a'}${p.milestones.length ? `; ${done}/${p.milestones.length} milestones with evidence` : ''}`}>
                <Cover p={p} present={present} />
                <div className="cat-meta">
                  <b>{p.title}</b>
                  <span>{p.client} · {p.kind}</span>
                  <span className="cat-stage">{p.stage ?? 'Not started'}</span>
                  <div className="cat-foot"><Lamp state={lamp.state} label={lamp.label} /><em>{p.events} events · {ago(p.last_verified_at, now)}</em></div>
                </div>
              </button>
              <PresentEye present={present} label={p.title} cmd={{ action: 'hide', production: p.title }} />
            </li>
          );
        })}
      </ul>
      {opened ? (
        <div ref={panel} tabIndex={-1} className="cat-detail ws-host" role="region" aria-label={`${opened.title} workstation`} style={{ ['--c' as string]: opened.accent ?? '#F58C36' }}>
          <AssetWorkstation key={opened.slug} p={opened} m={m} present={present} now={now} initialAsset={asset} cmd={cmd} onClose={() => { const k = opened.slug; setOpenSlug(null); requestAnimationFrame(() => document.querySelector<HTMLElement>(`.cat-card[data-slug="${k}"]`)?.focus()); }} />
        </div>
      ) : null}
    </section>
  );
}
