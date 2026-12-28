'use client';
// Genovus Enterprise in the FORGED signature (GEN-FORGED-007): one machined chassis, seventeen rooms, a persistent Helix
// dock. Everything shown is real: Mission Control and Agent Universe read the live mission snapshot, the Engineering
// Chamber (SWIS) reads component states derived from evidence (orders, commits, production gate checks). Rooms that
// are not built say so, with the reason. Presentation mode swaps to the separate allowlisted projections.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Wordmark } from '@/components/Wordmark';
import { helixAsk } from '@/components/HelixDrawer';
import { useHelixThread } from '@/components/HelixHost';
import { HelixRailSlot, RAIL_VOICE, voiceCmd, type RailVoice } from '@/components/HelixRail';
import { SonicForgeRoom, type SonicForgeData } from '@/components/enterprise/SonicForge';
import { SonicWorkbench } from '@/components/enterprise/SonicWorkbench';
import { SoundLab } from '@/components/enterprise/SoundLab';
import { DataCenterRoom } from '@/components/enterprise/DataCenterRoom';
import { CaptureRoom } from '@/components/enterprise/CaptureRoom';
import { HelixNotesRoom } from '@/components/enterprise/HelixNotesRoom';
import { PresentationSets, PRESENT_SET_CHANGED } from '@/components/enterprise/PresentationSets';
import { parseVisibility, type VisCmd } from '@/lib/present-command';
import { presentShows } from '@/lib/present-sets';
import { EditorialBridge } from '@/components/enterprise/EditorialBridge';
import { ProjectGrid } from '@/components/enterprise/ProjectGrid';
import { ClientWorkspace } from '@/components/enterprise/ClientWorkspace';
import { WritersRoom } from '@/components/enterprise/WritersRoom';
import { ProductionCatalog } from '@/components/enterprise/ProductionCatalog';
import { EnterpriseBrain, brainNodeFor } from '@/components/enterprise/EnterpriseBrain';
import type { Room, Swis, SwisComponent, SwisState } from '@/lib/enterprise';
import type { MissionState, MOrder } from '@/lib/mission';

const STATE: Record<SwisState, { label: string; hint: string }> = {
  planned: { label: 'Planned', hint: 'no evidence yet' },
  building: { label: 'Building', hint: 'fresh lease' },
  integrated: { label: 'Integrated', hint: 'evidence, no production signal' },
  validating: { label: 'Validating', hint: 'tests running' },
  operational: { label: 'Operational', hint: 'deployed, gated, evidence' },
  blocked: { label: 'Blocked', hint: 'waiting on a decision' },
  failed: { label: 'Failed', hint: 'latest linked attempt failed' },
  rolled_back: { label: 'Rolled back', hint: 'recorded rollback' },
  stale: { label: 'Stale', hint: 'evidence too old' },
  unknown: { label: 'Unknown', hint: 'check did not answer as expected' },
};
// Helix rail widths (px): normal, wide, and the drag limits; bottom sheet at or below SHEET_MAX.
const RAIL_W = 360, RAIL_WIDE = 520, RAIL_MIN = 300, RAIL_MAX = 760, SHEET_MAX = 1024;
let worlds = 0;
let railSeen = -1;   // thread turns the operator has seen in the rail (-1: the thread hasn't loaded yet)   // Enterprise pages mounted (a room change unmounts one and mounts the next)
const clampW = (w: number) => Math.round(Math.min(RAIL_MAX, Math.max(RAIL_MIN, w)));
const RANK: SwisState[] = ['failed', 'rolled_back', 'blocked', 'unknown', 'stale', 'building', 'validating', 'planned', 'integrated', 'operational'];

// url null = don't fetch yet (presentation mode not known). When the url changes (staff <-> presentation) the old data is
// cleared at once and any response still in flight for the old url is dropped, so a staff snapshot can never land on a
// presentation screen (it used to: the old data stayed up, and a slow staff response could overwrite the projection).
function useSnapshot<T>(url: string | null, ms: number, nonce = 0) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const loadRef = useRef<(() => Promise<void>) | null>(null);
  // a presentation-set change refetches at once (no flash: the current data stays up until the new snapshot lands)
  useEffect(() => { if (nonce) void loadRef.current?.(); }, [nonce]);
  useEffect(() => {
    setData(null); setErr(null); setAt(0);
    if (!url) return;
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch(url, { cache: 'no-store' });
        if (!r.ok) throw new Error(r.status === 401 ? 'Signed out' : r.status === 503 ? 'No snapshot yet' : `HTTP ${r.status}`);
        const j = (await r.json()) as T;
        if (alive) { setData(j); setErr(null); setAt(Date.now()); }
      } catch (e) { if (alive) setErr((e as Error).message); }
    };
    loadRef.current = load;
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), ms);
    return () => { alive = false; loadRef.current = null; clearInterval(t); };
  }, [url, ms]);
  return { data, err, at };
}

const ago = (iso?: string | null, now = Date.now()) => {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};
const et = (iso?: string | null) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' ET' : '—');

function Lamp({ state, small, label }: { state: SwisState | string; small?: boolean; label?: string }) {
  const s = (STATE as Record<string, { label: string }>)[state] ?? { label: state };
  return <span className={`fg-lamp ${small ? 'sm' : ''}`} data-s={state}><i aria-hidden />{label ?? s.label}</span>;
}

export function EnterpriseWorld({ rooms, room, uid }: { rooms: Room[]; room: string; uid?: string }) {
  const router = useRouter();
  // null until read from storage: nothing is fetched or shown before we know whether the screen is being presented.
  const [presentState, setPresent] = useState<boolean | null>(null);
  const present = presentState !== false;   // unknown counts as presenting (fail closed)
  const known = presentState !== null;
  const [now, setNow] = useState(() => Date.now());
  const [sel, setSel] = useState<string | null>(null);
  // Collapsible rails (asset workstation): each column folds to an icon strip, remembered per operator on this device;
  // the full workstation folds both for as long as it is open, then the operator's own choice comes back.
  const railKey = `fg.rails.${uid ?? 'anon'}`;
  // The right column is the Helix rail (components/HelixRail.tsx): `w` is its width (drag the edge, or Wide), remembered
  // with the folds. Older saved values ({left, right}) still read.
  const [rails, setRails] = useState<{ left: boolean; right: boolean; w: number }>({ left: false, right: false, w: RAIL_W });
  const [wsFull, setWsFull] = useState(false);
  useEffect(() => { try { const r = JSON.parse(localStorage.getItem(railKey) ?? '{}'); setRails({ left: r.left === true, right: r.right === true, w: clampW(Number(r.w) || RAIL_W) }); } catch { /* first visit */ } }, [railKey]);
  useEffect(() => { const f = (e: Event) => setWsFull(!!(e as CustomEvent).detail); window.addEventListener('genovus:ws-full', f); return () => window.removeEventListener('genovus:ws-full', f); }, []);
  const saveRails = (n: typeof rails) => { try { localStorage.setItem(railKey, JSON.stringify(n)); } catch { /* private mode */ } return n; };
  const fold = (side: 'left' | 'right', open?: boolean) => { setWsFull(false); setRails((r) => saveRails({ ...r, [side]: open !== undefined ? !open : wsFull ? false : !r[side] })); };
  const setRailW = (w: number, save = true) => setRails((r) => { const n = { ...r, w: clampW(w) }; return save ? saveRails(n) : n; });
  const leftFolded = rails.left || wsFull, rightFolded = rails.right || wsFull;
  const wide = rails.w >= RAIL_WIDE;
  // Narrow screens: the rail is a bottom sheet (peek = a handle and the input line; open = the thread).
  const [sheet, setSheet] = useState<'peek' | 'open'>('peek');
  const [railTab, setRailTab] = useState<'thread' | 'context'>('thread');
  const [voice, setVoice] = useState<RailVoice>({ phase: 'idle', speaking: false, micOn: false, ptt: false });
  useEffect(() => { const f = (e: Event) => setVoice((e as CustomEvent<RailVoice>).detail); window.addEventListener(RAIL_VOICE, f); return () => window.removeEventListener(RAIL_VOICE, f); }, []);
  const thread = useHelixThread();
  // Command replies while presenting: kept on this screen only (never the saved thread), cleared when presenting stops.
  const [presentLog, setPresentLog] = useState<{ role: 'user' | 'helix'; text: string }[]>([]);
  const [helixMsg, setHelixMsgRaw] = useState<string>('');
  useEffect(() => { setPresent(localStorage.getItem('fg.present') === '1'); }, []);
  useEffect(() => { if (!present) setPresentLog([]); }, [present]);
  // The one global Helix drawer stands down while presentation mode is on (HelixHost listens): no staff thread on a shared screen.
  // Sent only once known: a room change remounts this page, and the unknown first render used to announce "presenting"
  // for a moment, which ended a live voice session on every room click. Leaving the Enterprise console announces "not
  // presenting" unless another room mounted meanwhile.
  useEffect(() => { if (known) window.dispatchEvent(new CustomEvent('genovus:present', { detail: present })); }, [present, known]);
  useEffect(() => { worlds++; return () => { worlds--; setTimeout(() => { if (!worlds) window.dispatchEvent(new CustomEvent('genovus:present', { detail: false })); }, 400); }; }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t); }, []);
  // presentation-set changes (panel, eye controls, Helix voice or typed) refetch the mission snapshot immediately
  const [setNonce, setSetNonce] = useState(0);
  const [psOpen, setPsOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<VisCmd | null>(null);
  useEffect(() => {
    const bump = () => setSetNonce((n) => n + 1);
    window.addEventListener(PRESENT_SET_CHANGED, bump);
    // one path for every visibility command on this page: { detail: { cmd, reply } } -> the staff-admin command route
    const onVis = (e: Event) => {
      const d = (e as CustomEvent<{ cmd: VisCmd; reply?: (r: { ok: boolean; reply: string; needsConfirm?: boolean }) => void }>).detail;
      void fetch('/api/console/present-sets/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d.cmd) })
        .then((r) => r.json()).then((j: { ok: boolean; reply: string; needsConfirm?: boolean }) => {
          if (j.ok) { bump(); window.dispatchEvent(new CustomEvent(PRESENT_SET_CHANGED + ':remote')); }
          d.reply?.(j);
        }).catch(() => d.reply?.({ ok: false, reply: 'I couldn’t change that just now.' }));
    };
    window.addEventListener('genovus:present-vis', onVis);
    return () => { window.removeEventListener(PRESENT_SET_CHANGED, bump); window.removeEventListener('genovus:present-vis', onVis); };
  }, []);
  // Shift+P opens the presentation-set panel (in presentation mode: an overlay on the operator's own screen)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t && t.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === 'P' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setPsOpen((o) => !o); }
      else if (e.key === 'Escape' && psOpen) { e.stopPropagation(); setPsOpen(false); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [psOpen]);
  const mission = useSnapshot<MissionState>(known ? `/api/console/mission${present ? '?view=present' : ''}` : null, 4000, setNonce);
  const swis = useSnapshot<Swis>(known ? `/api/console/swis${present ? '?view=present' : ''}` : null, 30000);
  const sonic = useSnapshot<SonicForgeData>(known ? `/api/console/sonicforge${present ? '?view=present' : ''}` : null, 60000);
  const cur = rooms.find((r) => r.id === room) ?? rooms[0];
  const go = useCallback((id: string) => router.push(`/console/enterprise/${id}`), [router]);
  const togglePresent = () => setPresent((p) => { localStorage.setItem('fg.present', p ? '0' : '1'); return !p; });
  const snapAge = mission.data ? (now - Date.parse(mission.data.generated_at)) / 1000 : Infinity;
  const stale = snapAge > (mission.data?.stale_after_s ?? 900);
  const live = mission.data && !mission.err && now - mission.at < 15000 && !stale;

  // Typed commands and their replies land in the rail's one visible thread, beside typed questions and spoken turns
  // (presenting: in a list on this screen only). The command itself is echoed with its first reply.
  const echo = useRef<string | null>(null);
  const setHelixMsg = (text: string) => {
    if (!text || text === '…' || text === 'Helix is thinking…') { setHelixMsgRaw(text); return; }
    setHelixMsgRaw('');
    const said = echo.current; echo.current = null;
    const add = [...(said ? [{ role: 'user' as const, text: said }] : []), { role: 'helix' as const, text }];
    if (present) setPresentLog((l) => [...l, ...add].slice(-16));
    else thread.setTurns((t) => [...t, ...add.map((x) => ({ ...x, page: cur.name }))]);
  };
  // Helix dock: a deterministic, typed command grammar validated against known ids. Not a model; no side effects.
  const vis = (cmd: VisCmd) => {
    setHelixMsg('…');
    window.dispatchEvent(new CustomEvent('genovus:present-vis', { detail: { cmd, reply: (r: { ok: boolean; reply: string; needsConfirm?: boolean }) => { setHelixMsg(r.reply); setPendingConfirm(r.needsConfirm ? cmd : null); } } }));
  };
  const run = (raw: string) => {
    const q = raw.trim().toLowerCase();
    if (!q) return;
    echo.current = raw.trim();
    // presentation visibility (typed): "hide the magazine", "show version counts" (while presenting), "alias <production>",
    // "switch to <set> set", "reset presentation"; "yes" confirms showing an internal category
    if (pendingConfirm && /^(yes|yep|confirm)\b/.test(q)) { vis({ ...pendingConfirm, confirm: true }); return; }
    const vc = parseVisibility(raw);
    if (vc && (present || vc.action !== 'show') && !(vc.action === 'switch_set' && !/\bset\b/.test(q))) { vis(vc); return; }
    const comp = swis.data?.components ?? [];
    const m = q.match(/^(?:workstation|ws|focus|highlight|full|glance)\b/) ? ([q] as unknown as RegExpMatchArray) : q.match(/^(open|go|show)\s+(.+)$/) || q.match(/^(inspect|select)\s+(.+)$/) || q.match(/^(replay)\s+(.+)$/);
    if (!m) {   // not a typed command: it is a question for the one Helix (the full copilot opens with it, same brief everywhere)
      if (raw.trim().length < 3) { setHelixMsg('Type a command (open, inspect, select, replay) or ask Helix a question.'); return; }
      const picked = sel ? comp.find((x) => x.id === sel) : undefined;
      const where = picked ? `${picked.name} (${picked.id}, ${STATE[picked.state].label})` : undefined;
      if (present) {   // presentation mode: answered here from the presentation projections only (no staff brief, nothing saved)
        setHelixMsg('Helix is thinking…');
        void fetch('/api/helix/enterprise/present', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: raw.trim(), room: cur.name, selected: where }) })
          .then((x) => x.json()).then((j: { answer?: string; error?: string }) => setHelixMsg(j.answer ?? j.error ?? 'Helix couldn’t answer just now.'))
          .catch(() => setHelixMsg('Helix couldn’t answer just now.'));
        return;
      }
      echo.current = null;   // the thread shows the question itself (AskHelixEnterprise), and his answer under it
      helixAsk({ question: raw.trim(), context: `the Genovus Enterprise ${cur.name} room${where ? `; selected component: ${where}` : ''}` });
      return;
    }
    // Asset workstation (Mission Control): "workstation <production> trailer", "focus sound", "full", "glance", "close".
    const wm = q.match(/^(?:workstation|ws)\s+(.+)$/) || q.match(/^(focus|highlight|full|glance)(?:\s+(.+))?$/);
    if (wm) {
      const isVerb = ['focus', 'highlight', 'full', 'glance'].includes(wm[1]);
      const action = isVerb ? wm[1] : 'open';
      const words = (isVerb ? wm[2] : wm[1]) ?? '';
      const asset = /magazine|soundtrack|album|trailer|score/.exec(words)?.[0];
      const production = words.replace(/\b(magazine|soundtrack|album|trailer|final|score|the|for|of)\b/g, ' ').trim();
      if (cur.id !== 'mission') go('mission');
      const send = () => window.dispatchEvent(new CustomEvent('genovus:workstation', { detail: { action, production: isVerb ? undefined : production || undefined, asset: isVerb ? undefined : asset, window: isVerb ? words || undefined : undefined, reply: (r: { ok: boolean; error?: string; production?: string; asset?: string; window?: string; on_screen?: string }) => setHelixMsg(r.ok ? `${r.production ?? ''} · ${r.asset ?? ''}${r.window ? ` · ${r.window}` : ''}: ${r.on_screen ?? 'open'}` : r.error ?? 'Nothing to do.') } }));
      if (cur.id !== 'mission') setTimeout(send, 900); else send();
      return;
    }
    const [, verb, arg] = m;
    if (verb === 'open' || verb === 'go' || verb === 'show') {
      const r = rooms.find((x) => x.id === arg || x.name.toLowerCase() === arg || x.name.toLowerCase().startsWith(arg));
      const node = (cur.id === 'agents' || !r) ? brainNodeFor(arg, mission.data) : null;   // in the Agent Universe, names mean departments first
      if (node) { sessionStorage.setItem('brain.open', node); go('agents'); window.dispatchEvent(new CustomEvent('genovus:brain-open', { detail: node })); setHelixMsg(`Opened ${arg} in the Agent Universe.`); return; }
      if (!r) { setHelixMsg(`No room, department or production called "${arg}". Rooms: ${rooms.map((x) => x.id).join(', ')}.`); return; }
      go(r.id); setHelixMsg(`Opened ${r.name}.`); return;
    }
    if (verb === 'inspect' || verb === 'select') {
      const lm = arg.match(/^layer\s*(\d)$/);
      if (lm) { const li = Number(lm[1]) - 1; const c = comp.find((x) => x.layer === li); if (c) { go('swis'); setSel(c.id); setHelixMsg(`Selected layer ${lm[1]}: ${swis.data?.layers[li]}.`); } return; }
      const c = comp.find((x) => x.id === arg || x.name.toLowerCase().includes(arg));
      if (!c) { setHelixMsg(`No component matches "${arg}". Try an id like cp.orders or a name.`); return; }
      go('swis'); setSel(c.id); setHelixMsg(`${c.name}: ${STATE[c.state].label}${c.why && !present ? ` (${c.why})` : ''}.`); return;
    }
    if (verb === 'replay') { router.push(`/console/mission`); setHelixMsg(`Opening Mission Control: pick the production and press Replay history (labelled as history).`); }
  };

  // Opening Helix from anywhere (Ask Helix buttons, Talk to Helix, a Yes card he put up, Ctrl+J) unfolds the rail and
  // focuses its input; Helix pointing at the page ("min") only lowers the bottom sheet on a narrow screen. The rail never
  // covers the workspace, so on a desktop it stays where it is while he highlights the main area.
  const inputRef = useRef<HTMLInputElement>(null);
  const narrow = () => window.matchMedia(`(max-width:${SHEET_MAX}px)`).matches;
  const openRail = useCallback((focus = true) => {
    if (narrow()) setSheet('open'); else { setRails((r) => (r.right ? saveRails({ ...r, right: false }) : r)); setWsFull(false); }
    setRailTab('thread');
    if (focus) requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onAsk = () => openRail(false);
    const onDock = (e: Event) => { const st = (e as CustomEvent<{ state?: string }>).detail?.state; if (st === 'open') openRail(false); else if (st === 'min' && narrow()) setSheet('peek'); };
    const onKey = (e: KeyboardEvent) => {
      if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j')) return;
      e.preventDefault();
      const shown = narrow() ? sheetRef.current === 'open' : !rightFoldedRef.current;
      if (shown) { if (narrow()) setSheet('peek'); else fold('right', false); } else openRail();
    };
    window.addEventListener('genovus:helix', onAsk);
    window.addEventListener('genovus:helix-dock', onDock);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('genovus:helix', onAsk); window.removeEventListener('genovus:helix-dock', onDock); window.removeEventListener('keydown', onKey); };
  }, [openRail]); // eslint-disable-line react-hooks/exhaustive-deps
  const sheetRef = useRef(sheet); sheetRef.current = sheet;
  const rightFoldedRef = useRef(rightFolded); rightFoldedRef.current = rightFolded;
  // The rail stays one screen tall while the workspace scrolls: its height gives back the header as it scrolls away.
  const shellRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = shellRef.current?.closest<HTMLElement>('.fg'); if (!root) return;
    let raf = 0;
    const set = () => { raf = 0; const top = shellRef.current?.getBoundingClientRect().top ?? 0; root.style.setProperty('--hxr-top', `${Math.max(0, Math.round(top))}px`); };
    const on = () => { if (!raf) raf = requestAnimationFrame(set); };
    set(); root.addEventListener('scroll', on, { passive: true }); window.addEventListener('resize', on);
    return () => { root.removeEventListener('scroll', on); window.removeEventListener('resize', on); cancelAnimationFrame(raf); };
  }, [known]);
  // Something waiting for the operator while the rail is folded: a turn he hasn't seen (a reply, or a Yes card he put
  // up), or a change waiting for a yes. "Seen" lives outside the page (a room change remounts it) and the restored
  // thread counts as seen.
  const [seen, setSeenState] = useState(railSeen);
  const markSeen = (n: number) => { railSeen = n; setSeenState(n); };
  const railShown = known && !present && railTab === 'thread' && !rightFolded;
  useEffect(() => { if (railShown || (railSeen < 0 && thread.turns.length)) markSeen(thread.turns.length); }, [railShown, thread.turns.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = !present && (thread.turns.length > Math.max(0, seen) || !!thread.act?.pending) || !!pendingConfirm;
  // Drag the rail's inner edge to widen it (keyboard: arrows on the handle); Wide flips between the two set widths.
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = rails.w;
    const move = (m: PointerEvent) => setRailW(w0 + (x0 - m.clientX), false);
    const up = (m: PointerEvent) => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setRailW(w0 + (x0 - m.clientX)); document.body.style.cursor = ''; };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); document.body.style.cursor = 'col-resize';
  };
  const voiceLive = voice.phase === 'live' || voice.phase === 'connecting';
  const micLabel = !voiceLive ? 'Talk to Helix (voice)' : voice.phase === 'connecting' ? 'Connecting…' : voice.ptt ? (voice.micOn ? 'Listening… let go to send' : 'Hold to talk (or Space)') : voice.micOn ? 'Mute microphone' : 'Unmute microphone';

  const roomHref = useCallback((id: string) => {
    const r = rooms.find((x) => x.id === id);
    if (!r) return undefined;
    return r.kind === 'here' ? `/console/enterprise/${r.id}` : r.kind === 'route' ? r.href : r.kind === 'external' && !present ? swis.data?.links?.[r.id] : undefined;
  }, [rooms, present, swis.data]);
  const groups = ['Command', 'Creative', 'Experience', 'Systems'] as const;
  return (
    <div className={`fg ${present ? 'fg-present' : 'fg-full'}`} style={{ ['--room' as string]: cur.accent, ['--hxr-w' as string]: `${rails.w}px` }} data-lrail={leftFolded ? 'folded' : 'open'} data-rrail={rightFolded ? 'folded' : 'open'} data-wsfull={wsFull ? '1' : undefined}>
      <a className="fg-skip" href="#fg-work">Skip to workspace</a>
      <header className="fg-top fg-metal">
        <Link href="/console/enterprise/mission" className="fg-brand" aria-label="Genovus Enterprise home"><Wordmark size={20} /><span className="fg-label">Enterprise · Intelliware</span></Link>
        <div className="fg-mode">
          <span className={`fg-lamp ${live ? '' : 'dim'}`} data-s={live ? 'operational' : stale && mission.data ? 'stale' : 'unknown'} role="status" aria-live="polite"><i aria-hidden />{live ? 'Live' : mission.err ?? (stale && mission.data ? `Stale · snapshot ${ago(mission.data.generated_at, now)}` : 'Connecting')}</span>
          <button type="button" className={`fg-btn ${present ? 'on' : ''}`} aria-pressed={present} onClick={togglePresent}>{present ? 'Presentation · on' : 'Presentation'}</button>
          {!present ? <Link className="fg-btn ghost" href="/console">Classic console</Link> : null}
        </div>
      </header>
      <div className="fg-shell" ref={shellRef}>
        <nav className="fg-rail" aria-label="Enterprise rooms" data-folded={leftFolded ? '1' : '0'}>
          <button type="button" className="fg-btn sm fg-fold" onClick={() => fold('left')} aria-expanded={!leftFolded} aria-label={leftFolded ? 'Expand the room rail' : 'Collapse the room rail'} title={wsFull ? 'Folded for the full workstation' : undefined}>
            <span className="fg-label fg-navname">Rooms</span><span aria-hidden>{leftFolded ? '»' : '«'}</span>
          </button>
          {groups.map((g) => (
            <div key={g}>
              <div className="fg-group fg-navname">{g}</div>
              {rooms.filter((r) => r.group === g).map((r) => (
                <Link key={r.id} href={`/console/enterprise/${r.id}`} className="fg-nav" aria-current={r.id === cur.id ? 'page' : undefined} data-kind={r.kind} aria-label={leftFolded ? r.name : undefined} title={leftFolded ? r.name : undefined}>
                  <span className="fg-glyph" aria-hidden>{r.glyph}</span><span className="fg-navname">{r.name}</span>{r.kind === 'none' ? <em className="fg-soon" title="Not built yet"><span className="fg-sr">(not built yet)</span></em> : null}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="fg-mobile">
          <label className="fg-label" htmlFor="fg-room">Room</label>
          <select id="fg-room" value={cur.id} onChange={(e) => go(e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        </div>
        <main id="fg-work" className="fg-work">
          <div className="fg-heading">
            <div><span className="fg-label">Genovus Enterprise / {cur.group}</span><h1>{cur.name}</h1><p>{cur.line}</p></div>
            <div className="fg-roommark"><span className="fg-label">{cur.character}</span></div>
          </div>
          {cur.id === 'mission' ? <MissionRoom m={mission.data} s={swis.data} present={present} now={now} go={go} /> : null}
          {psOpen && known ? <div className="ps-scrim" onClick={(e) => { if (e.target === e.currentTarget) setPsOpen(false); }}><PresentationSets overlay onClose={() => setPsOpen(false)} /></div> : null}
          {cur.id === 'swis' ? <SwisRoom s={swis.data} err={swis.err} present={present} sel={sel} setSel={setSel} now={now} /> : null}
          {cur.id === 'agents' ? <AgentsUniverse m={mission.data} now={now} present={present} roomHref={roomHref} /> : null}
          {cur.id === 'sound' && known && !present ? <SonicWorkbench present={present} /> : null}
          {/* Laboratory (GEN-SONIC-LAB-019): staff only, never mounted while presenting */}
          {cur.id === 'sound' && known && !present ? <h2 className="fg-label lab-head">Laboratory · private research drills</h2> : null}
          {cur.id === 'sound' && known && !present ? <SoundLab /> : null}
          {cur.id === 'sound' ? <SonicForgeRoom data={sonic.data} err={sonic.err} present={present} /> : null}
          {cur.id === 'editorial' ? <EditorialBridge present={present} /> : null}
          {cur.id === 'data' && known ? <DataCenterRoom present={present} /> : null}
          {cur.id === 'capture' && known ? <CaptureRoom present={present} /> : null}
          {cur.id === 'notes' && known ? <HelixNotesRoom present={present} /> : null}
          {cur.id === 'client' && !present && swis.data?.links?.client ? <p className="pg-live"><a className="fg-btn" href={swis.data.links.client} target="_blank" rel="noreferrer">Live client rooms (access-code gated) ↗</a> <span className="fg-label">real client work stays in its own rooms until the Grid is mapped to them</span></p> : null}
          {cur.id === 'client' ? <ClientWorkspace present={present} /> : null}
          {cur.id === 'client' ? <h2 className="cw-gridhead fg-label">Project Grid · the GRID-016 model over synthetic data</h2> : null}
          {cur.id === 'client' ? <ProjectGrid present={present} /> : null}
          {cur.id === 'writers' ? (present ? <div className="fg-state">The Writer&rsquo;s Room is staff only and is not shown while presenting.</div> : <WritersRoom />) : null}
          {cur.kind !== 'here' ? <RouteRoom r={cur} href={cur.href ?? swis.data?.links?.[cur.id]} /> : null}
        </main>
        <aside className="fg-dock hxr" aria-label="Helix" data-folded={rightFolded ? '1' : '0'} data-sheet={sheet} data-pulse={voice.speaking ? 'speaking' : waiting ? 'waiting' : undefined} data-helix-skip="1">
          <div className="hxr-drag" role="separator" aria-orientation="vertical" aria-label="Resize the Helix rail" aria-valuemin={RAIL_MIN} aria-valuemax={RAIL_MAX} aria-valuenow={rails.w} tabIndex={0}
            onPointerDown={drag} onDoubleClick={() => setRailW(wide ? RAIL_W : RAIL_WIDE)}
            onKeyDown={(e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); setRailW(rails.w + 24); } else if (e.key === 'ArrowRight') { e.preventDefault(); setRailW(rails.w - 24); } }} />
          <div className="fg-helixmark">
            <button type="button" className="hxr-egg" onClick={() => (rightFolded || sheet === 'peek' ? openRail() : inputRef.current?.focus())} aria-label={voice.speaking ? 'Helix is speaking: open the rail' : waiting ? 'Helix has something waiting: open the rail' : 'Helix'} title={voice.speaking ? 'Helix is speaking' : waiting ? 'Helix has something waiting' : 'Helix (Ctrl+J)'}>
              <img src="/brand/genovus/genovus-egg.svg" alt="" width={24} height={31} />
            </button>
            <div className="fg-docktext"><b>HELIX</b><span className="fg-label">{present ? 'Presentation · nothing saved' : voice.phase === 'live' ? (voice.speaking ? 'Speaking' : voice.micOn ? 'Listening' : 'Voice on · muted') : voice.phase === 'connecting' ? 'Connecting voice…' : 'Intelligence interface'}</span></div>
            <button type="button" className={`fg-btn sm hxr-wide ${wide ? 'on' : ''}`} aria-pressed={wide} onClick={() => setRailW(wide ? RAIL_W : RAIL_WIDE)} title="Widen the rail for the conversation (or drag its edge)">{wide ? 'Narrow' : 'Wide'}</button>
            <button type="button" className="fg-btn sm fg-fold" onClick={() => fold('right')} aria-expanded={!rightFolded} aria-label={rightFolded ? 'Expand the Helix rail' : 'Collapse the Helix rail'}>{rightFolded ? '«' : '»'}</button>
            <button type="button" className="fg-btn sm hxr-sheetbtn" onClick={() => setSheet((x) => (x === 'open' ? 'peek' : 'open'))} aria-expanded={sheet === 'open'} aria-label={sheet === 'open' ? 'Lower Helix' : 'Raise Helix'}>{sheet === 'open' ? '▾' : '▴'}</button>
          </div>
          <div className="hxr-tabs" role="tablist" aria-label="Helix rail">
            <button type="button" role="tab" aria-selected={railTab === 'thread'} className={`fg-btn sm ${railTab === 'thread' ? 'on' : ''}`} onClick={() => setRailTab('thread')}>{present ? 'Helix' : 'Thread'}</button>
            <button type="button" role="tab" aria-selected={railTab === 'context'} className={`fg-btn sm ${railTab === 'context' ? 'on' : ''}`} onClick={() => setRailTab('context')}>Context</button>
          </div>
          <div className="hxr-main" hidden={railTab !== 'thread'}>
            {present ? (
              <div className="hxr-presentlog" aria-live="polite">
                {presentLog.length ? presentLog.map((l, i) => <p key={i} className={`hxr-pl ${l.role}`}><span className="fg-label">{l.role === 'user' ? 'You' : 'Helix'}</span>{l.text}</p>)
                  : <p className="hxr-pl helix">Presentation mode: Helix answers from what is on screen and saves nothing. Type a question, hide or show something (hide the magazine), or talk to him.</p>}
              </div>
            ) : null}
            {/* the conversation (staff) and the voice session, rendered by the console layout (HelixDock rail mode) */}
            <HelixRailSlot className="hxr-slot" />
            {pendingConfirm ? (
              <div className="hxr-card" role="group" aria-label="Confirm Helix’s change">
                <span className="fg-label">Needs your yes</span>
                <p>Show {pendingConfirm.target ?? 'that'} on the shared screen? It is an internal category.</p>
                <div className="hxr-row"><button type="button" className="fg-btn sm primary" onClick={() => { echo.current = 'Yes'; vis({ ...pendingConfirm, confirm: true }); }}>Yes, show it</button><button type="button" className="fg-btn sm" onClick={() => { setPendingConfirm(null); echo.current = 'Not now'; setHelixMsg('OK, nothing changed.'); }}>Not now</button></div>
              </div>
            ) : null}
            {helixMsg ? <p className="fg-response hxr-busy" aria-live="polite">{helixMsg}</p> : null}
            <form className="hxr-input" onSubmit={(e) => { e.preventDefault(); const f = inputRef.current; if (!f) return; run(f.value); f.value = ''; }}>
              <label className="fg-sr" htmlFor="fg-q">{present ? 'Ask Helix (presentation)' : 'Ask Helix or type a command'}</label>
              <button type="button" className={`hxr-mic ${voiceLive ? 'live' : ''} ${voice.micOn ? 'on' : ''}`} aria-label={micLabel} title={micLabel} aria-pressed={voiceLive && voice.micOn}
                onClick={() => { if (!voiceLive) voiceCmd('start'); else if (!voice.ptt) voiceCmd('mute'); }}
                onPointerDown={(e) => { if (voiceLive && voice.ptt) { e.preventDefault(); voiceCmd('hold'); } }}
                onPointerUp={() => { if (voice.ptt) voiceCmd('release'); }} onPointerLeave={() => { if (voice.ptt) voiceCmd('release'); }}>
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" fill="currentColor" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" /></svg>
              </button>
              <input id="fg-q" ref={inputRef} name="q" autoComplete="off" placeholder={present ? 'Ask, or hide / show something' : 'Ask Helix, or open swis · inspect cp.orders'} onFocus={() => { if (narrow()) setSheet('open'); }} />
              <button type="submit" className="fg-btn sm primary">Send</button>
            </form>
            <div className="fg-chips">
              {[['open agents', 'Agent Universe'], ['open swis', 'Engineering'], ['open helix', 'Helix core'], ['open client', 'Client rooms']].map(([c, l]) => (
                <button key={c} type="button" className="fg-btn sm" onClick={() => run(c)}>{l}</button>
              ))}
            </div>
          </div>
          <div className="hxr-ctx" hidden={railTab !== 'context'}>
            <div className="fg-context">
              <span className="fg-label">Workspace context</span>
              <b>{cur.name}</b>
              <p>{sel ? `Selected: ${swis.data?.components.find((c) => c.id === sel)?.name ?? sel}` : 'Nothing selected.'}</p>
            </div>
            <div className="fg-context">
              <span className="fg-label">Release contract</span>
              <p>Operational lights only for parts that are deployed, answer their gate check and have evidence. Everything else says what it is.</p>
            </div>
            <div className="fg-context">
              <span className="fg-label">Helix</span>
              <p>{present ? 'Presentation mode: answers come from the presentation view only, and nothing is saved.' : 'One thread: typed questions, commands and voice land here and continue on any device. Ctrl+J opens or folds the rail; hold Space to talk when push-to-talk is on.'}</p>
            </div>
          </div>
        </aside>
      </div>
      <footer className="fg-foot fg-metal"><span>Genovus Intelliware · precision intelligence</span><span>{swis.data ? `SWIS checked ${ago(swis.data.generated_at, now)}` : ''}</span></footer>
    </div>
  );
}

function Instrument({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="fg-instrument">
      <header><span className="fg-label">{title}</span>{aside ? <span className="fg-label">{aside}</span> : null}</header>
      <div className="fg-well">{children}</div>
    </section>
  );
}

function MissionRoom({ m, s, present, now, go }: { m: MissionState | null; s: Swis | null; present: boolean; now: number; go: (id: string) => void }) {
  if (!m) return <div className="fg-state">Loading the live mission state…</div>;
  const running = m.orders.filter((o) => o.state === 'running');
  const prods = m.projects.filter((p) => present || p.sample !== false);
  const counts = s ? RANK.map((k) => [k, s.components.filter((c) => c.state === k).length] as const).filter(([, n]) => n) : [];
  const showMs = presentShows(m, present, 'milestones');
  const decisions = s?.decisions ?? [];   // operator decisions come from the private snapshot, never this public file
  return (
    <>
    {!present ? <PresentationSets /> : null}
    {present && !m.projects.length ? <p className="fg-state ps-empty">Nothing to show here right now.</p> : null}
    <ProductionCatalog m={m} present={present} now={now} links={present ? undefined : s?.links} />
    <div className="fg-grid2">
      <Instrument title="Mission table" aside={`${prods.length} productions`}>
        <table className="fg-table">
          <thead><tr><th>Production</th><th>Stage</th>{showMs ? <th>Evidence</th> : null}<th>Last verified</th></tr></thead>
          <tbody>
            {prods.map((p) => (
              <tr key={p.slug} data-helix-item={p.title} data-helix-facts={`${p.client}; stage ${p.stage ?? 'n/a'}; ${showMs ? `${p.milestones.filter((x) => x.status === 'evidence').length}/${p.milestones.length} milestones with evidence; ` : ''}last verified ${ago(p.last_verified_at, now)}`}>
                <td><b>{p.title}</b><span>{p.client}</span></td>
                <td>{p.stage ?? '—'}</td>
                {showMs ? <td className="num">{p.milestones.filter((x) => x.status === 'evidence').length} of {p.milestones.length || '—'}</td> : null}
                <td className="num">{ago(p.last_verified_at, now)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="fg-row"><Link className="fg-btn" href="/console/mission">Open full Mission Control</Link></div>
      </Instrument>
      <Instrument title="Release readiness" aside="SWIS">
        <div className="fg-pad fg-lamps">{counts.map(([k, n]) => <span key={k}><Lamp state={k} small /> <b className="num">{n}</b></span>)}</div>
        <div className="fg-row"><button type="button" className="fg-btn" onClick={() => go('swis')}>Open the Engineering Chamber</button></div>
      </Instrument>
      <Instrument title="Work in motion" aside={`${running.length} running`}>
        {running.length ? running.map((o) => <OrderLine key={o.order} o={o} now={now} present={present} />) : <p className="fg-pad">No order is running right now.</p>}
        <div className="fg-row"><button type="button" className="fg-btn" onClick={() => go('agents')}>Open Agent Universe</button></div>
      </Instrument>
      {!present && m.nodes ? <MachinesPanel n={m.nodes} now={now} /> : null}
      {!present ? (
        <Instrument title="Decision inbox" aside="operator">
          {decisions.length ? decisions.map((d) => <div key={d.title} className="fg-line"><Lamp state="blocked" small /><div><b>{d.title}</b><span>{d.why}</span></div></div>) : <p className="fg-pad">No open operator decisions.</p>}
        </Instrument>
      ) : (
        <Instrument title="Capacity" aside="actual">
          {m.capacity.workers.map((w) => <div key={w.name} className="fg-line"><Lamp state={w.state.startsWith('busy') ? 'building' : 'operational'} small /><div><b>{w.name}</b><span>{w.state}</span></div></div>)}
        </Instrument>
      )}
    </div>
    </>
  );
}

// Both Genovus machines (staff only): online until 1.5 beats are missed, late until 3, then offline (60 s beats: 90 s /
// 180 s; a machine on the old client keeps the 12-minute window); live status
// comes with each heartbeat. Read live from the shared task list (lib/nodes-live.ts), falling back to the published
// snapshot, so its source and age are shown and a failed read says so.
const NODE_LABEL: Record<string, string> = { 'node:lenovo-genesisarch': 'Laptop · Lenovo', 'node:desktop-sovi': 'Desktop · Sovi' };
function MachinesPanel({ n, now }: { n: NonNullable<MissionState['nodes']>; now: number }) {
  const online = n.nodes.filter((x) => x.online).length;
  const open = (n.tasks.counts.queued ?? 0) + (n.tasks.counts.running ?? 0);
  return (
    <Instrument title="Machines" aside={`${online} of 2 online`}>
      {(['node:lenovo-genesisarch', 'node:desktop-sovi'] as const).map((id) => {
        const x = n.nodes.find((y) => y.id === id);
        const s = x?.status;
        const facts = x ? [
          x.gpu ? `${x.gpu.name.replace(/^NVIDIA GeForce /, '')} ${Math.round(x.gpu.vramMb / 1024)} GB` : 'no GPU',
          s?.gpuUtilPct != null ? `GPU ${s.gpuUtilPct}%` : null,
          s?.gpuTempC != null ? `${s.gpuTempC}°C` : null,
          s?.diskFreeGb != null ? `${s.diskFreeGb} GB free` : null,
          s?.busyKind ? `running ${s.busyKind}` : null,
        ].filter(Boolean).join(' · ') : 'not joined yet';
        return (
          <div key={id} className="fg-line">
            {x?.health === 'late' ? <Lamp state="validating" label="Late" small /> : <Lamp state={!x ? 'planned' : x.online ? (s?.busyTask ? 'building' : 'operational') : 'stale'} small />}
            <div><b>{NODE_LABEL[id]}</b><span>{x ? `${x.health ?? (x.online ? 'online' : 'offline')} · last heartbeat ${ago(x.lastBeat, now)} · ${facts}` : facts}</span></div>
          </div>
        );
      })}
      <p className="fg-pad">{open ? `${open} machine task${open === 1 ? '' : 's'} open` : 'No machine tasks open.'}{n.source === 'live' ? ' Machines live.' : ''}{n.stale ? ` Snapshot from ${ago(n.observedAt, now)}: the last read failed.` : ''}</p>
    </Instrument>
  );
}

function OrderLine({ o, now, present }: { o: MOrder; now: number; present: boolean }) {
  const a = o.attempts[o.attempts.length - 1];
  return (
    <div className="fg-line">
      <Lamp state={o.state === 'running' ? 'building' : o.state === 'completed' ? 'operational' : o.state === 'stale' ? 'stale' : o.state === 'failed' ? 'blocked' : 'planned'} small />
      <div><b>{present ? o.title : o.title ?? o.order}</b><span>{a ? `${a.worker ?? 'worker'} · claimed ${et(a.claimed_at)} · last heartbeat ${ago(a.last_beat, now)}` : 'queued'}</span></div>
    </div>
  );
}

// Digital twin: one plate per layer and, on each plate's front half, one block per component in its real state.
// Blocks are buttons (click / Enter / Space select the component; the inspector and the blueprint list follow), and the
// selected component lights up here when picked from the list, so selection runs both ways (GEN-SWIS-005 twin parity).
function Twin({ s, layerSel, filter, exploded, onPick, sel, onSelect }: { s: Swis; layerSel: number | null; filter: 'all' | 'backend' | 'frontend'; exploded: boolean; onPick: (l: number) => void; sel?: string | null; onSelect?: (id: string) => void }) {
  const layers = s.layers.map((name, i) => {
    const cs = s.components.filter((c) => c.layer === i);
    const worst = RANK.find((k) => cs.some((c) => c.state === k)) ?? 'planned';
    const allOp = cs.length > 0 && cs.every((c) => c.state === 'operational');
    const side = cs.every((c) => c.side === 'backend') ? 'backend' : cs.every((c) => c.side === 'frontend') ? 'frontend' : 'mixed';
    return { name, i, cs, worst, allOp, side };
  });
  const step = exploded ? 47 : 27, base = exploded ? 300 : 236;
  const color: Record<string, string> = { operational: '#8ED0B4', building: '#F58C36', integrated: '#8CB7CF', validating: '#F3C476', planned: '#77858D', blocked: '#F0A09A', failed: '#E5484D', rolled_back: '#F0A09A', stale: '#A1AAB4', unknown: '#A1AAB4' };
  return (
    <svg viewBox="0 0 400 360" role="img" aria-label={`Digital twin: ${layers.map((l) => `${l.name} ${l.allOp ? 'operational' : l.worst}`).join(', ')}`}>
      <defs>
        <linearGradient id="fgm" x2="1" y2="1"><stop stopColor="#b2bec6" /><stop offset=".26" stopColor="#5e6b75" /><stop offset=".48" stopColor="#939da4" /><stop offset="1" stopColor="#34424c" /></linearGradient>
        <linearGradient id="fgs" x2="1"><stop stopColor="#18242c" /><stop offset=".5" stopColor="#101a21" /><stop offset="1" stopColor="#69757c" /></linearGradient>
      </defs>
      <ellipse cx="200" cy="340" rx="158" ry="16" fill="#000" opacity=".45" />
      {layers.map((l) => {
        const y = base - l.i * step;
        const lit = l.allOp || l.cs.some((c) => c.state === 'operational' || c.state === 'integrated');
        const dim = filter !== 'all' && l.side !== 'mixed' && l.side !== filter;
        const on = layerSel === l.i;
        return (
          <g key={l.i} opacity={dim ? 0.18 : 1} onClick={() => onPick(l.i)} style={{ cursor: 'pointer' }}>
            <path d={`M40 ${y}L200 ${y - 34}L360 ${y}L200 ${y + 34}Z`} fill={lit ? 'url(#fgm)' : '#1b2b36'} fillOpacity={lit ? 1 : 0.4} stroke={on ? '#FFC58C' : '#899da9'} strokeWidth={on ? 2 : 1} strokeDasharray={lit ? undefined : '5 4'} />
            <path d={`M40 ${y}v12L200 ${y + 46}L360 ${y + 12}v-12L200 ${y + 34}Z`} fill="url(#fgs)" opacity={lit ? 1 : 0.4} />
            <path d={`M68 ${y}L200 ${y - 25}L332 ${y}L200 ${y + 25}Z`} fill="#101e28" stroke="#6e8795" opacity={lit ? 1 : 0.45} />
            <path d={`M50 ${y + 8}L200 ${y + 40}L350 ${y + 8}`} stroke={color[l.allOp ? 'operational' : l.worst]} fill="none" strokeWidth={1.6} opacity={0.9} />
            <rect x="112" y={y - 10} width="176" height="21" rx="3" fill="#111a21" stroke="#798d99" strokeWidth=".7" />
            <text x="200" y={y + 4} fill="#E8EDF1" fontSize="11" textAnchor="middle" fontFamily="Inter, system-ui">{String(l.i + 1).padStart(2, '0')} · {l.name}</text>
            {l.cs.map((c, k) => {
              const n = l.cs.length, gap = Math.min(30, 140 / Math.max(1, n - 1)), cx = 200 + (k - (n - 1) / 2) * (n > 1 ? gap : 0), cy = y + 19;
              const hot = sel === c.id, col = color[c.state] ?? '#A1AAB4', solid = c.state !== 'planned';
              const act = (e: React.SyntheticEvent) => { e.stopPropagation(); onSelect?.(c.id); };
              return (
                <g key={c.id} className="fg-tw-c" data-comp={c.id} data-s={c.state} role="button" tabIndex={dim ? -1 : 0} aria-pressed={hot}
                  aria-label={`${c.name} (${c.id}): ${STATE[c.state]?.label ?? c.state}`} onClick={act}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(e); } }}>
                  <title>{`${c.name} · ${STATE[c.state]?.label ?? c.state}`}</title>
                  <path d={`M${cx - 9} ${cy}l9 -4.5l9 4.5v5l-9 4.5l-9 -4.5z`} fill={solid ? col : '#0d161d'} fillOpacity={solid ? 0.85 : 1} stroke={hot ? '#FFC58C' : col} strokeWidth={hot ? 2 : 1} strokeDasharray={solid ? undefined : '2 2'} />
                  <path d={`M${cx - 9} ${cy}l9 4.5l9 -4.5M${cx} ${cy + 4.5}v5`} stroke="#0008" fill="none" strokeWidth=".8" />
                  {hot ? <circle cx={cx} cy={cy - 9} r="2.4" fill="#FFC58C" /> : null}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

function SwisRoom({ s, err, present, sel, setSel, now }: { s: Swis | null; err: string | null; present: boolean; sel: string | null; setSel: (id: string | null) => void; now: number }) {
  const [filter, setFilter] = useState<'all' | 'backend' | 'frontend'>('all');
  const [exploded, setExploded] = useState(false);
  const [layerSel, setLayerSel] = useState<number | null>(null);
  const selC = s?.components.find((c) => c.id === sel) ?? null;
  useEffect(() => { if (selC) setLayerSel(selC.layer); }, [selC]);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const comps = useMemo(() => (s?.components ?? []).filter((c) => (filter === 'all' || c.side === filter) && (layerSel == null || c.layer === layerSel)), [s, filter, layerSel]);
  if (!s) return <div className="fg-state">{err ?? 'Loading the blueprint…'}</div>;
  const pick = (id: string) => { setSel(id); requestAnimationFrame(() => inspectorRef.current?.focus()); };
  return (
    <>
      <Instrument title="SWIS / synchronized architecture" aside={`checked ${ago(s.generated_at, now)} · real state`}>
        <div className="fg-split">
          <div className="fg-blueprint" aria-label="Master plan">
            <span className="fg-label">A / Master plan</span>
            {s.layers.map((name, i) => (
              <div key={name} className="fg-layer">
                <button type="button" className="fg-layerbtn" aria-pressed={layerSel === i} onClick={() => setLayerSel(layerSel === i ? null : i)}>{String(i + 1).padStart(2, '0')} · {name}</button>
                {(layerSel === i || layerSel == null) ? s.components.filter((c) => c.layer === i && (filter === 'all' || c.side === filter)).map((c) => (
                  <button key={c.id} type="button" className="fg-comp" aria-pressed={sel === c.id} onClick={() => pick(c.id)} data-helix-item={`${c.name} (${c.id})`} data-helix-facts={`${STATE[c.state].label}${c.why && !present ? `: ${c.why}` : ''}`}>
                    <Lamp state={c.state} small /><span>{c.name}</span><code>{c.id}</code>
                  </button>
                )) : null}
              </div>
            ))}
          </div>
          <div className="fg-twin">
            <span className="fg-label">B / Digital twin</span>
            <Twin s={s} layerSel={layerSel} filter={filter} exploded={exploded} onPick={(l) => setLayerSel(layerSel === l ? null : l)} sel={sel} onSelect={(id) => setSel(sel === id ? null : id)} />
            <div className="fg-controls">
              {(['all', 'backend', 'frontend'] as const).map((f) => <button key={f} type="button" className={`fg-btn sm ${filter === f ? 'on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'backend' ? 'Backend' : 'Frontend'}</button>)}
              <button type="button" className={`fg-btn sm ${exploded ? 'on' : ''}`} aria-pressed={exploded} onClick={() => setExploded(!exploded)}>{exploded ? 'Assemble' : 'Explode'}</button>
            </div>
            <div className="fg-legend">{RANK.slice().reverse().map((k) => <Lamp key={k} state={k} small />)}</div>
          </div>
        </div>
        <div className="fg-inspector" tabIndex={-1} ref={inspectorRef} aria-live="polite">
          {selC ? <Inspector c={selC} present={present} now={now} /> : <p>Select a component on the plan to see its state, why it has that state, its gate check and its evidence. {comps.length} shown.</p>}
        </div>
      </Instrument>
    </>
  );
}

function Inspector({ c, present, now }: { c: SwisComponent; present: boolean; now: number }) {
  return (
    <div className="fg-insp">
      <div className="fg-insp-head"><div><span className="fg-label">{c.id} · {c.side} · layer {c.layer + 1}</span><h2>{c.name}</h2><p>{c.what}</p></div><Lamp state={c.state} /></div>
      {!present ? <p className="fg-why"><b>Why:</b> {c.why}</p> : null}
      <div className="fg-insp-grid">
        <div>
          <span className="fg-label">Gate check</span>
          {c.health ? (
            <p>{c.health.ok ? 'Answered as expected' : 'Did not answer as expected'}{c.health.proves ? `: ${c.health.proves}` : ''}{!present ? ` · HTTP ${c.health.status ?? '—'} in ${c.health.ms} ms · ${ago(c.health.at, now)}` : ''}</p>
          ) : c.check ? <p>{c.check}</p> : <p>No production signal for this part.</p>}
          {!present && c.health?.ok ? <a className="fg-btn sm" href={c.health.url} target="_blank" rel="noreferrer">Open verified route ↗</a> : null}
        </div>
        <div>
          <span className="fg-label">Linked work</span>
          {c.orders?.length ? c.orders.map((o) => <p key={o.order}><Lamp state={o.state === 'running' ? 'building' : o.state === 'completed' ? 'operational' : 'planned'} small /> {o.order}{!present && o.worker ? ` · ${o.worker} · ${ago(o.last_beat, now)}` : ''}</p>) : <p>None.</p>}
        </div>
      </div>
      {!present ? (
        <div>
          <span className="fg-label">Evidence ({c.evidence?.length ?? 0})</span>
          <ul className="fg-ev">{(c.evidence ?? []).map((e, i) => <li key={i}><span className="fg-lvl" data-l={e.level}>{e.level}</span> {e.title}{e.ref ? <code> {e.ref}</code> : null} <em>{ago(e.at, now)}</em></li>)}</ul>
        </div>
      ) : <p className="fg-why">{c.evidence_count ?? 0} evidence records on file.</p>}
    </div>
  );
}

function AgentsUniverse({ m, now, present, roomHref }: { m: MissionState | null; now: number; present: boolean; roomHref: (r: string) => string | undefined }) {
  const [tab, setTab] = useState<'mind' | 'proof'>('mind');
  return (
    <>
      <div className="fg-tabs" role="tablist" aria-label="Agent Universe views">
        <button type="button" role="tab" aria-selected={tab === 'mind'} className={`fg-btn sm ${tab === 'mind' ? 'on' : ''}`} onClick={() => setTab('mind')}>The mind</button>
        <button type="button" role="tab" aria-selected={tab === 'proof'} className={`fg-btn sm ${tab === 'proof' ? 'on' : ''}`} onClick={() => setTab('proof')}>Proof · worker leases</button>
      </div>
      {tab === 'mind' ? <EnterpriseBrain m={m} present={present} now={now} roomHref={roomHref} /> : <AgentsRoom m={m} now={now} />}
    </>
  );
}

function AgentsRoom({ m, now }: { m: MissionState | null; now: number }) {
  if (!m) return <div className="fg-state">Loading leases…</div>;
  const atts = m.orders.flatMap((o) => o.attempts.map((a, i) => ({ o, a, i }))).filter(({ a }) => a.claimed_at);
  const recent = atts.filter(({ a }) => now - Date.parse(a.claimed_at) < 12 * 3600 * 1000);
  const t0 = Math.min(...recent.map(({ a }) => Date.parse(a.claimed_at)), now - 3600 * 1000);
  const t1 = now;
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * 100;
  const end = (a: (typeof atts)[number]['a']) => (a.ended_at ? Date.parse(a.ended_at) : Math.max(Date.parse(a.last_beat), Date.parse(a.claimed_at)));
  // overlap: moments when two or more distinct workers held live attempts at once
  const pts = recent.flatMap(({ a }) => [[Date.parse(a.claimed_at), 1, a.worker], [end(a), -1, a.worker]] as [number, number, string | undefined][]).sort((p, q) => p[0] - q[0]);
  let live = 0, maxLive = 0, overlapMs = 0, last = 0;
  for (const [t, d] of pts) { if (live >= 2) overlapMs += t - last; live += d; maxLive = Math.max(maxLive, live); last = t; }
  const workers = [...new Set(recent.map(({ a }) => a.worker ?? 'worker'))];
  return (
    <>
      <Instrument title="Worker leases" aside={`last ${Math.round((t1 - t0) / 60000)} min · ${workers.length} identities`}>
        <div className="fg-gantt" role="table" aria-label="Attempts by worker over time">
          {recent.map(({ o, a, i }) => (
            <div key={`${o.order}-${i}`} className="fg-gline" role="row">
              <span role="cell" className="fg-gname"><b>{a.worker ?? 'worker'}</b><em>{o.order} · attempt {i + 1}</em></span>
              <span role="cell" className="fg-gtrack">
                <i data-r={a.result ?? (o.state === 'running' && i === o.attempts.length - 1 ? 'running' : 'open')} style={{ left: `${x(Date.parse(a.claimed_at))}%`, width: `${Math.max(0.6, x(end(a)) - x(Date.parse(a.claimed_at)))}%` }} title={`${et(a.claimed_at)} → ${a.ended_at ? et(a.ended_at) : 'running'}`} />
              </span>
            </div>
          ))}
        </div>
        <p className="fg-pad">Peak concurrent workers: <b>{maxLive}</b> · time with two or more workers live: <b>{Math.round(overlapMs / 60000)} min</b>. Bars run from claim to completion (or last heartbeat while running). Claimed times are written by each worker into the ledger.</p>
      </Instrument>
    </>
  );
}

function RouteRoom({ r, href }: { r: Room; href?: string }) {
  return (
    <Instrument title={r.kind === 'none' ? 'Not built yet' : 'Room'} aside={r.character}>
      <div className="fg-pad">
        <Lamp state={r.kind === 'none' ? 'planned' : 'operational'} />
        <p className="fg-big">{r.status}</p>
        <ul className="fg-mods">{r.modules.map((m) => <li key={m}>{m}</li>)}</ul>
        {href ? (r.kind === 'external' ? <a className="fg-btn primary" href={href} target="_blank" rel="noreferrer">Open {r.name} ↗</a> : <Link className="fg-btn primary" href={href}>Open {r.name}</Link>) : <p>This room appears here when it has a real working surface. Nothing in it is simulated.</p>}
      </div>
    </Instrument>
  );
}
