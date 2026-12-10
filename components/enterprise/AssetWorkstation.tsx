'use client';
// Mission Control ASSET WORKSTATION (ENT-ASSET-WS-BUILD, vision 14 v0.1). Opens under the productions catalog when an
// asset is picked: GLANCE (hero + state line + four room windows + thin milestones strip with Replay) -> FOCUS (one
// window expands in place; Enter/click, Esc collapses) -> FULL (the room scoped to this asset fills the workspace and
// both rails collapse; Esc returns). The model is lib/asset-workstation.ts (pure, leak-checked); this file only draws.
//
// Presentation: the payload route is never called (url null), only the presentation projection is read, art shows only
// for operator-approved productions, and Helix's workstation commands are refused.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FeedItem, MissionState, MProject } from '@/lib/mission';
import { PresentEye } from '@/components/enterprise/PresentEye';
import { helixAsk } from '@/components/HelixDrawer';
import { FilesPanel } from '@/components/enterprise/FilesPanel';
import { atSeconds, buildWorkstation, NO_RECORD, WINDOW_ORDER, clock, resolveWindow, type AssetKind, type WinView, type WindowId, type WsPayload } from '@/lib/asset-workstation';

export type WsDepth = 'glance' | 'focus' | 'full';
/** A command from Helix (voice) or the dock, applied once per nonce; `reply` tells Helix what is on screen now. */
export type WsCommand = { nonce: number; asset?: AssetKind | null; window?: WindowId | null; depth?: WsDepth; highlight?: boolean; reply?: (r: Record<string, unknown>) => void };

const ET = (iso?: string | null) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' ET' : NO_RECORD);
const LINK_GLYPH: Record<string, string> = { bay: '▤', client_room: '▥', audit: '▧', magazine: '▤', drive: '◫', delivery: '⇪', listen: '≋' };
const STATUS: Record<string, string> = { evidence: 'Evidence', active: 'In work', queued: 'Queued', attention: 'Needs attention', planned: 'Planned', gated: 'Gated', version: 'Score build' };

function usePayload(slug: string, present: boolean) {
  const url = present ? null : `/api/console/workstation?p=${encodeURIComponent(slug)}`;
  const [data, setData] = useState<WsPayload | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  useEffect(() => {
    setData(null);
    if (!url) { setState('idle'); return; }
    let alive = true;
    setState('loading');
    const load = () => fetch(url, { cache: 'no-store' }).then(async (r) => { if (!r.ok) throw new Error(String(r.status)); return (await r.json()) as WsPayload; })
      .then((j) => { if (alive) { setData(j.withheld ? null : j); setState('ready'); } }).catch(() => { if (alive) setState((s) => (s === 'ready' ? s : 'error')); });
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [url]);
  return { data: present ? null : data, state };
}

export function AssetWorkstation({ p, m, present, now, onClose, cmd, initialAsset }: { p: MProject; m: MissionState; present: boolean; now: number; onClose: () => void; cmd?: WsCommand | null; initialAsset?: AssetKind | null }) {
  const { data: ws, state: loadState } = usePayload(p.slug, present);
  const [asset, setAsset] = useState<string | null>(initialAsset ?? null);
  const [depth, setDepth] = useState<WsDepth>('glance');
  const [focus, setFocus] = useState<WindowId | null>(null);
  const [lit, setLit] = useState<WindowId | null>(null);
  const [ver, setVer] = useState<string | null>(null);
  const [take, setTake] = useState(0);
  const media = useRef<HTMLMediaElement | null>(null);
  const root = useRef<HTMLElement>(null);
  // Opening a production brings its workstation into view (it renders below the catalog, out of sight on a laptop screen).
  useEffect(() => { const id = requestAnimationFrame(() => root.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })); return () => cancelAnimationFrame(id); }, []);
  const view = useMemo(() => buildWorkstation({ p, m, ws, asset, present, now }), [p, m, ws, asset, present, now]);
  const assetKind = view.asset.kind;
  const assetKey = view.asset.key;

  // A production change starts at glance with its first asset.
  useEffect(() => { setAsset(initialAsset ?? null); setDepth('glance'); setFocus(null); setVer(null); setTake(0); }, [p.slug, initialAsset]);
  // Full workstation collapses both rails (EnterpriseWorld listens); leaving restores what the operator chose.
  useEffect(() => { window.dispatchEvent(new CustomEvent('genovus:ws-full', { detail: depth === 'full' })); }, [depth]);
  useEffect(() => () => { window.dispatchEvent(new CustomEvent('genovus:ws-full', { detail: false })); }, []);
  useEffect(() => { if (!lit) return; const t = setTimeout(() => setLit(null), 3200); return () => clearTimeout(t); }, [lit]);

  const open = useCallback((id: WindowId, d: WsDepth = 'focus') => { setFocus(id); setDepth(d); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-ws-window="${id}"] .ws-whead button`)?.focus()); }, []);
  const back = useCallback(() => { if (depth === 'full') setDepth('focus'); else if (depth === 'focus') { const f = focus; setDepth('glance'); setFocus(null); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-ws-window="${f}"]`)?.focus()); } else return false; return true; }, [depth, focus]);

  // Esc collapses one depth before the catalog's own Esc closes the panel (capture phase runs first).
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target instanceof Element && e.target.closest('input,textarea,select'))) return;
      if (back()) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [back]);

  // Helix / dock commands: wait for the staff payload so asset and score resolve against records, then apply once.
  const applied = useRef<number>(-1);
  useEffect(() => {
    if (!cmd || applied.current === cmd.nonce) return;
    if (!present && (loadState === 'loading' || loadState === 'idle')) return;
    applied.current = cmd.nonce;
    if (present) { cmd.reply?.({ ok: false, error: 'The workstation takes no Helix commands in presentation mode.' }); return; }
    const kind = cmd.asset && view.assets.some((a) => a.kind === cmd.asset) ? cmd.asset : null;
    if (cmd.asset && !kind) { cmd.reply?.({ ok: false, error: `${p.title} has no ${cmd.asset} on record.`, assets: view.assets.map((a) => a.label) }); }
    if (kind) setAsset(kind);
    const order = WINDOW_ORDER[kind ?? assetKind];
    const w = cmd.window ?? null;
    if (cmd.depth === 'glance') { setDepth('glance'); setFocus(null); }
    else if (cmd.depth === 'full') open(w ?? focus ?? order[0], 'full');
    else if (w && cmd.depth === 'focus') open(w, 'focus');
    if (w && cmd.highlight !== false) setLit(w);
    requestAnimationFrame(() => root.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    if (cmd.asset && !kind) return;
    const v = buildWorkstation({ p, m, ws, asset: kind ?? assetKind, present, now });
    const win = w ? v.windows.find((x) => x.id === w) : null;
    cmd.reply?.({
      ok: true, production: p.title, asset: v.asset.label, assets: v.assets.map((a) => a.label), depth: cmd.depth ?? (w ? 'highlight' : 'glance'),
      window: win ? win.name : undefined, on_screen: win ? win.helixFacts : v.state.map((f) => `${f.k}: ${f.v}`).join('; '),
      hero: `${v.hero.title}: ${v.hero.latest}. ${v.hero.media.length ? `${v.hero.media.length} playable in this page.` : v.hero.link ? `Plays at ${v.hero.link.href} (not in this page).` : 'No playable copy on record.'}`,
    });
  }, [cmd, loadState, present, view.assets, assetKind, p, m, ws, now, open, focus]);

  // Helix media control: play / pause / seek on the hero's in-page player (soundtrack takes today). The trailer is not
  // an in-page player: Helix is told where it plays instead of pretending.
  useEffect(() => {
    const onMedia = (e: Event) => {
      const d = (e as CustomEvent<{ action: string; at?: unknown; take?: unknown; reply?: (r: Record<string, unknown>) => void }>).detail;
      const reply = d.reply ?? (() => {});
      if (present) return reply({ ok: false, error: 'Playback control is off in presentation mode.' });
      const el = media.current;
      if (!el) return reply({ ok: false, in_page: false, error: view.hero.link ? `This ${view.hero.title.toLowerCase()} isn’t an in-page player; it plays at ${view.hero.link.href}. Tell the operator to tap “${view.hero.link.label.replace(' ↗', '')}”.` : 'There is no playable copy on record for this asset.', link: view.hero.link?.href });
      if (d.take != null && view.hero.media.length) {
        const want = String(d.take).toLowerCase();
        const i = view.hero.media.findIndex((x) => x.label.toLowerCase().includes(want));
        if (i >= 0 && i !== take) { setTake(i); return reply({ ok: true, loaded: view.hero.media[i].label, next: 'Say play to start it.' }); }
      }
      if (d.action === 'pause') { el.pause(); return reply({ ok: true, paused_at: clock(el.currentTime) }); }
      if (d.action === 'seek') {
        const s = atSeconds(d.at);
        if (s == null) return reply({ ok: false, error: 'Say a time like 1:04.' });
        el.currentTime = Math.min(s, Number.isFinite(el.duration) ? el.duration : s);
        return reply({ ok: true, at: clock(el.currentTime) });
      }
      el.play().then(() => reply({ ok: true, playing: view.hero.media[take]?.label, at: clock(el.currentTime) })).catch(() => reply({ ok: false, error: 'The browser blocked playback until the operator taps the player once.' }));
    };
    window.addEventListener('genovus:ws-media', onMedia);
    return () => window.removeEventListener('genovus:ws-media', onMedia);
  }, [present, view.hero, take]);

  const focused = view.windows.find((w) => w.id === focus) ?? null;   // a window hidden mid-presentation closes back to glance
  const others = view.windows.filter((w) => w.id !== focus);
  const onWinKey = (id: WindowId) => (e: React.KeyboardEvent) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); open(id); } };

  return (
    <section ref={root} className={`ws ws-${depth}`} data-depth={depth} data-asset={assetKind} aria-label={`Asset workstation: ${view.production}, ${view.asset.label}`}
      data-helix-item={`${view.production} · ${view.asset.label} workstation`} data-helix-facts={view.state.map((f) => `${f.k}: ${f.v}`).join('; ')}>
      <header className="ws-head">
        <div className="ws-title">
          <span className="fg-label ws-eyebrow">Asset workstation · {view.production}</span>
          <h2>{view.asset.label}</h2>
        </div>
        <div className="ws-assets" role="tablist" aria-label="Assets">
          {view.assets.map((a) => (
            <span key={a.key} className="ws-chip-wrap ps-eye-host">
            <button type="button" role="tab" aria-selected={a.key === assetKey} className={`ws-chip ${a.key === assetKey ? 'on' : ''}`} title={`From: ${a.source}`}
              onClick={() => { setAsset(a.key); setDepth('glance'); setFocus(null); }}>
              <span aria-hidden>{a.kind === 'trailer' ? '▶' : a.kind === 'magazine' ? '▤' : a.kind === 'soundtrack' ? '≋' : a.kind === 'cut' ? '▣' : a.kind === 'delivery' ? '⇪' : a.kind === 'document' ? '▧' : '◇'}</span>{a.label.split(' · ')[0]}
            </button>
            {a.kind !== 'production' ? <PresentEye present={present} label={a.label} cmd={{ action: 'hide', target: a.kind, production: view.production }} /> : null}
            </span>
          ))}
        </div>
        <div className="ws-acts">
          {!present ? <button type="button" className="fg-btn sm" onClick={() => helixAsk({ question: `Let's go over ${view.production}: the ${view.asset.label.toLowerCase()}. Where is it, what is the next gate, and what is waiting on me?`, context: `Asset workstation · ${view.production} · ${view.asset.label}: ${view.state.map((f) => `${f.k} ${f.v}`).join('; ')}; ${view.windows.map((w) => `${w.name}: ${w.helixFacts}`).join(' | ')}`.slice(0, 590) })}>Ask Helix</button> : null}
          {depth === 'full'
            ? <button type="button" className="fg-btn sm" onClick={() => setDepth('focus')}>Back to workstation</button>
            : view.windows.length ? <button type="button" className="fg-btn sm primary" onClick={() => open(focus ?? view.windows[0].id, 'full')}>Open full workstation ↗</button> : null}
          <button type="button" className="fg-btn sm" onClick={onClose} aria-label="Close workstation">✕</button>
        </div>
        <ul className="ws-state" aria-label="State">
          {view.state.map((f) => <li key={f.k} data-tone={f.tone}><span className="fg-label">{f.k}</span> {f.v}</li>)}
        </ul>
        {view.tools.length ? (
          <nav className="ws-tools" aria-label="Tools in use on this production">
            <span className="fg-label">Tools in use</span>
            {view.tools.map((t) => t.href
              ? <a key={t.id} className={`ws-tool ${t.internal ? 'int' : ''}`} href={t.href} target={t.external ? '_blank' : undefined} rel={t.external ? 'noreferrer' : undefined} title={t.use} data-helix-item={`Tool · ${t.label}`} data-helix-facts={t.use}>{t.label}{t.external ? ' ↗' : ''}{t.internal ? <em>staff</em> : null}</a>
              : <span key={t.id} className="ws-tool off" title={t.use}>{t.label}</span>)}
          </nav>
        ) : null}
      </header>

      {depth !== 'full' ? (
        <div className="ws-top">
          <Hero view={view} media={media} take={take} setTake={setTake} loading={!present && loadState === 'loading'} />
          <aside className="ws-side" aria-label="Versions and orders">
            {view.hero.meta.length ? <dl className="ws-meta">{view.hero.meta.map((f) => <div key={f.k}><dt className="fg-label">{f.k}</dt><dd>{f.v}</dd></div>)}</dl> : null}
            {view.veil.length ? (
              <ol className="ws-veil" aria-label="Behind the veil: why Genovus Just Knows">
                <li className="ws-veilhead"><span className="fg-label ws-amber">Behind the veil</span><b>Why Genovus Just Knows</b></li>
                {view.veil.map((v, i) => <li key={v.step}><i>{i + 1}</i><div><b>{v.step}</b><span>{v.line}</span>{v.proof ? <em>{v.proof}</em> : null}</div></li>)}
              </ol>
            ) : null}
            {view.links.length ? (
              <div className="ws-links" aria-label="Links">
                <span className="fg-label">Links · bay · Drive · client room · delivery</span>
                <ul>{view.links.map((l) => (
                  <li key={l.kind + l.href + l.label} data-kind={l.kind}>
                    <a href={l.href} target={/^https:/.test(l.href) ? '_blank' : undefined} rel="noreferrer" title={l.note ?? l.href}><i aria-hidden>{LINK_GLYPH[l.kind] ?? '↗'}</i>{l.label}</a>
                    {l.client ? <em className="ws-clientbadge" title="The client reaches this">client</em> : null}
                    <button type="button" className="ws-copy" aria-label={`Copy link: ${l.label}`} onClick={() => void navigator.clipboard?.writeText(l.href)}>Copy</button>
                  </li>
                ))}</ul>
              </div>
            ) : null}
            {view.people.length ? <p className="ws-soft ws-people">{view.people.map((x) => `${x.role}: ${x.name}`).join(' · ')}</p> : null}
            <span className="fg-label">Work on this production</span>
            {view.orders.length ? <ul className="ws-orders">{view.orders.slice(0, 4).map((o) => <li key={o.label}><i data-s={o.state} aria-hidden />{o.label}<em>{o.state}</em></li>)}</ul> : <p className="ws-soft">No live order.</p>}
            <p className="ws-soft ws-trace">Every value traces to a record: {present ? 'the presentation projection of the Mission ledger' : 'the Mission ledger, orders, score lint reports and the asset + tool registry'}. Empty reads “{NO_RECORD}”.</p>
          </aside>
        </div>
      ) : null}

      {depth === 'glance' ? (
        <div className="ws-windows">
          {view.windows.map((w, i) => (
            <div key={w.id} className={`ws-win ps-eye-host ${lit === w.id ? 'lit' : ''} ${i === 0 ? 'lead' : ''}`} data-ws-window={w.id} role="button" tabIndex={0} style={{ ['--wc' as string]: w.accent }}
              aria-label={`${w.name}: ${w.facts.map((f) => `${f.k} ${f.v}`).join(', ')}. Press Enter to expand.`} onKeyDown={onWinKey(w.id)} onClick={() => open(w.id)}
              data-helix-item={`${w.name} window`} data-helix-facts={w.helixFacts}>
              <WindowBody w={w} compact onAction={() => open(w.id)} />
              <PresentEye present={present} label={w.name.split(' · ')[0]} cmd={{ action: 'hide', target: `${w.id} window` }} />
            </div>
          ))}
        </div>
      ) : focused ? (
        <>
        {depth === 'full' ? (
          <div className="ws-tabs" role="tablist" aria-label="Rooms for this asset">
            {view.windows.map((w) => w.id).map((id) => { const w = view.windows.find((x) => x.id === id)!; return (
              <button key={id} type="button" role="tab" aria-selected={focus === id} className={`ws-tab ${focus === id ? 'on' : ''}`} style={{ ['--wc' as string]: w.accent }} onClick={() => setFocus(id)}>{w.glyph} {w.name.split(' · ')[0]}</button>
            ); })}
            <span className="fg-label ws-tabnote">Full workstation{view.present ? '' : ` · scoped to ${view.hero.latest.split(' · ')[0]}`} · rails folded</span>
          </div>
        ) : null}
        <div className={`ws-focusgrid ${depth === 'full' ? 'full' : ''}`}>
          <div className={`ws-win open ${lit === focused.id ? 'lit' : ''}`} data-ws-window={focused.id} style={{ ['--wc' as string]: focused.accent }} data-helix-item={`${focused.name} window`} data-helix-facts={focused.helixFacts}>
            <header className="ws-whead">
              <span className="fg-label" style={{ color: focused.accent }}>{focused.glyph} {focused.name}{depth === 'full' ? ` · scoped to ${view.asset.label}` : ''}</span>
              <div className="row">
                <PresentEye present={present} inline label={focused.name.split(' · ')[0]} cmd={{ action: 'hide', target: `${focused.id} window` }} />
                {depth === 'focus' ? <button type="button" className="fg-btn sm" onClick={() => setDepth('full')}>Open full room ↗</button> : null}
                <button type="button" className="fg-btn sm" onClick={() => back()} aria-label={depth === 'full' ? 'Back to focus' : 'Collapse window'}>{depth === 'full' ? 'Back' : 'Collapse'}</button>
              </div>
            </header>
            <Expanded w={focused} view={view} ver={ver} setVer={setVer} full={depth === 'full'} media={media} take={take} setTake={setTake} />
          </div>
          <div className="ws-mini" aria-label="Other rooms" hidden={depth === 'full'}>
            <span className="fg-label">Other rooms · one click away</span>
            {others.map((w) => (
              <button key={w.id} type="button" className={`ws-minibtn ${lit === w.id ? 'lit' : ''}`} style={{ ['--wc' as string]: w.accent }} onClick={() => open(w.id, depth)} data-ws-window={w.id}>
                <b style={{ color: w.accent }}>{w.glyph} {w.name}</b><span>{w.facts[0] ? `${w.facts[0].k}: ${w.facts[0].v}` : w.tag}</span>
              </button>
            ))}
          </div>
        </div>
        </>
      ) : null}

      {!present && ws?.reg && view.asset.reg ? <FilesPanel slug={p.slug} reg={ws.reg} assetId={view.asset.reg.id} role={ws.role ?? null} /> : null}
      <Strip view={view} feed={m.feed.filter((f) => f.project === p.slug)} present={present} now={now} />
    </section>
  );
}

function Hero({ view, media, take, setTake, loading }: { view: ReturnType<typeof buildWorkstation>; media: React.MutableRefObject<HTMLMediaElement | null>; take: number; setTake: (n: number) => void; loading: boolean }) {
  const h = view.hero;
  const [imgOk, setImgOk] = useState(true);
  useEffect(() => setImgOk(true), [h.image]);
  const src = h.media[take] ?? h.media[0];
  if (src?.type === 'video') {   // the registry's review copy plays as the hero surface (poster = the hero artwork)
    return (
      <div className="ws-hero ws-hero-video" data-kind={h.kind}>
        <video key={src.src} ref={(el) => { media.current = el; }} src={src.src} poster={h.image && imgOk ? h.image : undefined} controls preload="metadata" playsInline aria-label={`Play ${src.label}`} />
        <div className="ws-herofoot">
          <div className="ws-heroline"><span className="fg-label ws-amber">{h.title} · {loading ? 'loading the record…' : h.latest}</span>{h.link ? <a className="fg-label ws-link" href={h.link.href} target="_blank" rel="noreferrer">{h.link.label}</a> : null}</div>
          <p className="ws-heronote">{h.note}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="ws-hero" data-kind={h.kind}>
      {h.image && imgOk ? <img src={h.image} alt="" onError={() => setImgOk(false)} /> : <div className="ws-gen" aria-hidden><b>{view.production.replace(/^the\s+/i, '').slice(0, 1).toUpperCase()}</b></div>}
      <div className="ws-shade" />
      {h.kind === 'trailer' && h.link ? <a className="ws-play" href={h.link.href} target="_blank" rel="noreferrer" aria-label={h.link.label}>▶</a> : null}
      <div className="ws-herofoot">
        <div className="ws-heroline"><span className="fg-label ws-amber">{h.title} · {loading ? 'loading the record…' : h.latest}</span>{h.link ? <a className="fg-label ws-link" href={h.link.href} target="_blank" rel="noreferrer">{h.link.label}</a> : null}</div>
        {src ? (
          <div className="ws-player">
            <audio key={src.src} ref={(el) => { media.current = el; }} src={src.src} controls preload="none" aria-label={`Play ${src.label}`} />
            {h.media.length > 1 ? (
              <select aria-label="Take" value={take} onChange={(e) => setTake(Number(e.target.value))}>{h.media.map((x, i) => <option key={x.src} value={i}>{x.label}</option>)}</select>
            ) : null}
          </div>
        ) : <p className="ws-heronote">{h.note}</p>}
      </div>
    </div>
  );
}

function Spine({ s }: { s: string[] }) {
  return <div className="ws-spine" aria-label={`Milestone spine: ${s.filter((x) => x === 'evidence').length} with evidence, ${s.filter((x) => x !== 'evidence').length} open`}>{s.map((x, i) => <i key={i} data-s={x} />)}</div>;
}

function Wave({ peaks }: { peaks?: number[] | null }) {
  if (!peaks?.length) return null;
  const max = Math.max(1, ...peaks);
  const d = peaks.map((v, i) => `M${(i / peaks.length) * 200} ${12 - (v / max) * 11}v${(v / max) * 22}`).join('');
  return <svg className="ws-wave" viewBox="0 0 200 24" preserveAspectRatio="none" aria-hidden><path d={d} stroke="currentColor" strokeWidth={1} /></svg>;
}

function Constellation({ w, big }: { w: WinView; big?: boolean }) {
  const nodes = w.constellation ?? [];
  if (!nodes.length) return <p className="ws-soft">No department has recorded work on this production yet.</p>;
  const W = 200, H = big ? 120 : 74;
  const pos = nodes.map((n, i) => { const a = -Math.PI / 2 + (i / nodes.length) * Math.PI * 2; return { ...n, x: W / 2 + Math.cos(a) * (W * 0.36), y: H / 2 + Math.sin(a) * (H * 0.34) }; });
  const at = (id: string) => pos.find((p) => p.id === id);
  const maxW = Math.max(...nodes.map((n) => n.weight));
  return (
    <svg className="ws-const" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Departments on this production: ${nodes.map((n) => `${n.name} ${n.weight} events`).join(', ')}`}>
      {(w.edges ?? []).map((e) => { const a = at(e.a), b = at(e.b); return a && b ? <line key={`${e.a}${e.b}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#D5AC81" strokeOpacity={0.55} strokeWidth={Math.min(3, 0.6 + e.n * 0.25)} strokeDasharray="3 3" /> : null; })}
      {pos.map((n) => (
        <g key={n.id}>
          <circle cx={n.x} cy={n.y} r={3 + (n.weight / maxW) * 4} fill={n.color} style={{ filter: `drop-shadow(0 0 4px ${n.color})` }} />
          <text x={n.x} y={n.y + (n.y > H / 2 ? 14 : -9)} textAnchor="middle" fontSize={big ? 8.5 : 7.5} fill="#C7CED3">{n.name}</text>
        </g>
      ))}
    </svg>
  );
}

function Facts({ w }: { w: WinView }) {
  return <>{w.facts.map((f) => <div key={f.k} className="ws-fact" data-tone={f.tone}><span className="fg-label">{f.k}</span><div>{f.v}</div></div>)}</>;
}

function WindowBody({ w, compact, onAction }: { w: WinView; compact?: boolean; onAction: () => void }) {
  return (
    <>
      <header className="ws-whead"><span className="fg-label" style={{ color: w.accent }}>{w.glyph} {w.name}</span><span className="fg-label">{w.tag}</span></header>
      <div className="ws-well">
        {w.spine ? <Spine s={w.spine} /> : null}
        {w.id === 'sound' && w.peaks ? <Wave peaks={w.peaks} /> : null}
        {w.id === 'agents' ? <Constellation w={w} /> : null}
        <Facts w={w} />
        {w.id === 'agents' && w.handoffs?.length ? <ul className="ws-hand">{w.handoffs.slice(0, compact ? 2 : 6).map((h) => <li key={h.at + h.text}><em>{ET(h.at)}</em> {h.text}</li>)}</ul> : null}
        <span className="ws-actrow">
          {w.action.href ? <a className="fg-btn sm" href={w.action.href} target={w.action.external ? '_blank' : undefined} rel={w.action.external ? 'noreferrer' : undefined} onClick={(e) => e.stopPropagation()}>{w.action.label}</a>
            : <button type="button" className="fg-btn sm" onClick={(e) => { e.stopPropagation(); onAction(); }}>Expand</button>}
        </span>
      </div>
    </>
  );
}

function Expanded({ w, view, ver, setVer, full, media, take, setTake }: { w: WinView; view: ReturnType<typeof buildWorkstation>; ver: string | null; setVer: (v: string | null) => void; full: boolean; media: React.MutableRefObject<HTMLMediaElement | null>; take: number; setTake: (n: number) => void }) {
  if (view.present && (w.id === 'sound' || w.id === 'client')) return (
    <div className="ws-well ws-exp">
      <Facts w={w} />
      <p className="ws-soft">{w.id === 'sound' ? 'The scoring session (versions, measurements, listens) stays private on a shared screen.' : 'What the client sees lives in their own private, access-gated room; it stays private on a shared screen.'}</p>
    </div>
  );
  if (w.id === 'engineering') return (
    <div className="ws-well ws-exp">
      <Spine s={w.spine ?? []} />
      <Facts w={w} />
      <ol className="ws-ms">
        {(w.milestones ?? []).map((x) => (
          <li key={x.label} data-s={x.status} className={x.related ? 'rel' : ''}>
            <i aria-hidden /><b>{x.label}</b>
            <span>{STATUS[x.status] ?? x.status}{x.evidence ? ` · ${x.evidence} records` : ''}{x.at ? ` · ${ET(x.at)}` : ''}{x.gate ? ` · ${/^(after|before|waiting)\b/i.test(x.gate) ? x.gate : `waiting on ${x.gate}`}` : ''}</span>
            {x.related ? <em className="fg-label">this asset</em> : null}
          </li>
        ))}
        {!w.milestones?.length && !view.present ? <li>{NO_RECORD}</li> : null}
      </ol>
      {full ? <a className="fg-btn sm" href="/console/enterprise/swis">Open the Engineering Chamber (platform blueprint)</a> : null}
    </div>
  );
  if (w.id === 'sound' && w.versions) {
    const cur = w.versions.find((v) => v.id === ver) ?? w.versions[0] ?? null;
    return (
      <div className="ws-well ws-exp">
        <Wave peaks={w.peaks} />
        <Facts w={w} />
        {w.versions.length ? (
          <table className="ws-table">
            <caption className="fg-label">Score versions · values from each version’s sound-lint report · click to load</caption>
            <thead><tr><th>Score</th><th>Built</th><th>LUFS</th><th>dBTP</th><th>Flags</th><th>Blind CSI</th></tr></thead>
            <tbody>
              {w.versions.map((v) => (
                <tr key={v.id} className={cur?.id === v.id ? 'on' : ''} tabIndex={0} onClick={() => setVer(v.id)} onKeyDown={(e) => { if (e.key === 'Enter') setVer(v.id); }} aria-selected={cur?.id === v.id}>
                  <td><b>{v.id}</b></td><td>{ET(v.built_at)}</td><td className="num">{v.lufs ?? '—'}</td><td className="num">{v.tp ?? '—'}</td><td className="num">{v.findings ?? '—'}</td>
                  <td>{v.csi == null ? <span className="ws-warn">awaiting listen</span> : v.csi}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="ws-soft">No score versions on record.</p>}
        {cur ? <p className="ws-soft">Blind CSI is scored by a person in a level-matched blind listen; no machine number stands in for it. {cur.mono_flag ? 'Mono fold-down loss is flagged on this version.' : ''}</p> : null}
        {cur ? <a className="fg-btn sm primary" href={`/console/enterprise/sound?p=${encodeURIComponent(view.slug)}&v=${encodeURIComponent(cur.id)}`}>Open Sound Suite at {cur.id} ↗</a> : null}
      </div>
    );
  }
  if (w.id === 'sound' && w.takes) return (
    <div className="ws-well ws-exp">
      <Facts w={w} />
      <ol className="ws-takes">
        {w.takes.map((t, i) => {
          const idx = view.hero.media.findIndex((x) => x.src === t.audio);
          return (
            <li key={t.id} className={idx === take && idx >= 0 ? 'on' : ''}>
              <b>{t.track ?? t.title}</b><span>{t.take ?? t.id} · {clock(t.duration_s)} · {t.lufs ?? '—'} LUFS · {t.status ?? NO_RECORD}</span>
              {idx >= 0 ? <button type="button" className="fg-btn sm" onClick={() => { setTake(idx); requestAnimationFrame(() => media.current?.play().catch(() => {})); }}>Play</button> : <em className="ws-soft">no audio on record</em>}
              <span className="fg-sr">take {i + 1}</span>
            </li>
          );
        })}
      </ol>
      {view.hero.media.length && !full ? <p className="ws-soft">Takes play in the hero player above; Helix can play, pause and seek it.</p> : null}
      <a className="fg-btn sm primary" href={`/console/enterprise/sound?p=${encodeURIComponent(view.slug)}`}>Open Sound Suite ↗</a>
    </div>
  );
  if (w.id === 'agents') return (
    <div className="ws-well ws-exp">
      <Constellation w={w} big />
      <span className="fg-label">Recent handoffs (two consecutive ledger events on this production by different departments)</span>
      {w.handoffs?.length ? <ul className="ws-hand">{w.handoffs.map((h) => <li key={h.at + h.text}><em>{ET(h.at)}</em> {h.text}</li>)}</ul> : <p className="ws-soft">{NO_RECORD}</p>}
      {w.action.href ? <a className="fg-btn sm" href={w.action.href}>{w.action.label}</a> : null}
    </div>
  );
  return (
    <div className="ws-well ws-exp">
      <Facts w={w} />
      <p className="ws-soft">Unread notes and last visit fill in when the client’s Creative Studio records them (Client Workspace). Until then they read “{NO_RECORD}”.</p>
      {w.action.href ? <a className="fg-btn sm primary" href={w.action.href} target="_blank" rel="noreferrer">{w.action.label}</a> : null}
    </div>
  );
}

function Strip({ view, feed, present, now }: { view: ReturnType<typeof buildWorkstation>; feed: FeedItem[]; present: boolean; now: number }) {
  const hist = useMemo(() => feed.filter((f) => f.kind !== 'order.heartbeat').sort((a, b) => a.at.localeCompare(b.at)), [feed]);
  const [replay, setReplay] = useState<number | null>(null);
  useEffect(() => {
    if (replay == null) return;
    if (replay >= hist.length - 1) { const t = setTimeout(() => setReplay(null), 2500); return () => clearTimeout(t); }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = setTimeout(() => setReplay((r) => (r == null ? null : Math.min(hist.length - 1, r + (reduce ? 25 : 2)))), reduce ? 400 : 70);
    return () => clearTimeout(t);
  }, [replay, hist.length]);
  const cur = replay != null ? hist[replay] : null;
  const curT = cur ? Date.parse(cur.at) : Infinity;
  return (
    <footer className="ws-strip" aria-label="Milestones and versions">
      <span className="fg-label ws-striplabel">{present && !view.strip.total ? 'History' : 'Milestones + versions'}{present && !view.strip.total ? null : <em>{view.strip.evidence} of {view.strip.total || '—'} evidenced{view.strip.gated ? ` · ${view.strip.gated} gated` : ''}</em>}</span>
      <div className="ws-track">
        <i className="ws-rule" />
        {view.strip.marks.map((k, i) => (
          <i key={k.label + i} className={`ws-mark ${cur && (!k.at || Date.parse(k.at) > curT) ? 'dim' : ''}`} data-s={k.status} style={{ left: `${k.x}%` }} title={`${k.label} · ${STATUS[k.status] ?? k.status}${k.at ? ` · ${ET(k.at)}` : ''}`} />
        ))}
        <span className="fg-label ws-from">{view.strip.from ? ET(view.strip.from) : NO_RECORD}</span><span className="fg-label ws-now">now · {new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(now))} ET</span>
      </div>
      <button type="button" className="fg-btn sm" onClick={() => setReplay(replay == null ? 0 : null)} disabled={!hist.length}>{replay == null ? 'Replay history' : 'Stop replay'}</button>
      {cur ? <p className="ws-replay" role="status"><span className="fg-label ws-amber">History replay</span> {ET(cur.at)} · {(present ? cur.text : cur.title) ?? cur.kind}</p> : null}
    </footer>
  );
}

export { resolveWindow };
