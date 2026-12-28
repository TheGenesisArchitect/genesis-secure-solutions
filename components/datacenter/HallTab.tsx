'use client';
// The Data Center Hall: a 3D room (Map + Walk) that knows our projects. The engine and its interactive layer are plain
// modules (lib/hall); this component gives them a container, mounts them in the browser only, and keeps the lens in
// step with the page: picking a project in the left drawer lights its racks without reloading the room, and picking
// one inside the Hall updates the address so the drawer follows.
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

type HallApp = { setLens: (slug: string | null) => void; setMode: (m: 'map' | 'walk') => void; setNodes: (n: unknown) => void; dispose: () => void };

// onProject: when given (the Enterprise room), a pick inside the Hall is handed back instead of changing the address.
// nodes: the Studio Edge bench's machine status (laptop + desktop); applied in place, so a refresh never remounts the room.
// pollNodes: the standalone page (server-rendered once) re-reads /api/console/nodes every 15 s while visible; the
// Enterprise room already polls its own snapshot and passes nodes down.
export function HallTab({ data, dataKey, project, onProject, nodes: initial, pollNodes }: { data: unknown; dataKey: string; project?: string | null; onProject?: (slug: string | null) => void; nodes?: unknown; pollNodes?: boolean }) {
  const [polled, setPolled] = useState<unknown>(undefined);
  // presenting (pollNodes off) always shows what the parent passes (null), never a staff read polled earlier
  const nodes = pollNodes && polled !== undefined ? polled : initial;
  const root = useRef<HTMLDivElement>(null);
  const app = useRef<HallApp | null>(null);
  const router = useRouter();
  const first = useRef(project ?? null); first.current = project ?? null;
  const latest = useRef(data); latest.current = data;
  const pick = useRef(onProject); pick.current = onProject;
  const live = useRef(nodes ?? null); live.current = nodes ?? null;

  useEffect(() => {
    let alive = true;
    import('@/lib/hall/hall-app.js').then(({ mountHallApp }) => {
      if (!alive || !root.current) return;
      app.current = mountHallApp(root.current, latest.current, {
        project: first.current,
        nodes: live.current,
        onProject: (slug: string | null) => pick.current ? pick.current(slug) : router.replace(slug ? `/console/datacenter?tab=hall&project=${slug}` : '/console/datacenter?tab=hall', { scroll: false }),
      }) as HallApp;
    });
    return () => { alive = false; app.current?.dispose(); app.current = null; };
    // remount only when the published data or the registry actually changes; lens changes apply below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataKey]);

  useEffect(() => { app.current?.setLens(project ?? null); }, [project]);
  useEffect(() => { app.current?.setNodes(nodes ?? null); }, [nodes]);
  useEffect(() => {
    if (!pollNodes) return;
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const r = await fetch('/api/console/nodes', { cache: 'no-store' });
        if (r.ok) { const j = (await r.json()) as { nodes: unknown }; if (alive && j.nodes) setPolled(j.nodes); }
      } catch { /* keep what is on screen */ }
    };
    const t = setInterval(load, 15_000);
    return () => { alive = false; clearInterval(t); };
  }, [pollNodes]);

  return (
    <div className="hall-root" ref={root}>
      <div className="hall-canvas" />
      <div className="hall-top">
        <div className="seg" role="group" aria-label="View"><button type="button" data-mode="map" className="on">Map</button><button type="button" data-mode="walk">Walk</button></div>
        <button type="button" id="exp" data-on="1">Expansion bay: on</button>
        <span id="stamp" />
        <div className="kpis" id="kpis" />
      </div>
      <aside id="card" hidden />
      <div className="legend" id="legend">
        <b>Rack tops</b>
        <span><i style={{ background: '#ffa31a' }} />GPU</span><span><i style={{ background: '#6aa8ff' }} />Model Vault</span>
        <span><i style={{ background: '#8fb4e8' }} />Archive</span><span><i style={{ background: '#3dd691' }} />Network</span>
        <span><i style={{ background: '#b18cff' }} />QC gate</span><span><i style={{ background: '#ff7a45' }} />Review</span>
        <span><i style={{ background: '#ff5a20' }} />R&amp;D</span><span><i style={{ background: '#6b7280' }} />Legacy</span><span><i style={{ background: '#e8ecf2' }} />Studio machines</span>
        <span className="soft">Click any rack · pick a project on the left</span>
      </div>
      <div className="askbar">
        <div className="suggest">
          <button type="button">What does the Broadway musical need?</button>
          <button type="button">Mesiah &amp; Zion</button>
          <button type="button">H200</button>
          <button type="button">Studio machines</button>
          <button type="button">How full is the vault?</button>
          <button type="button">Expansion</button>
        </div>
        <div id="answer" hidden />
        <form id="ask"><input id="q" autoComplete="off" placeholder="Ask the Data Center about a project, GPU, scope, recipe or cost" aria-label="Ask the Data Center" /><button className="go" type="submit">Ask</button></form>
      </div>
    </div>
  );
}
