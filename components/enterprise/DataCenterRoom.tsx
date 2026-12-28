'use client';
// Data Center room in the FORGED Enterprise console: the headline execution figures on machined tiles and the 3D Hall
// (Map + Walk) as the room's centerpiece. Picking a project lights its racks in place (no navigation). The full
// Data Center (projects, recipes, scorecards, scopes, ledger) stays one click away in the classic console.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { HallTab } from '@/components/datacenter/HallTab';
import type { HallData, HallNodes } from '@/lib/datacenter';

type G = {
  cacs: number | null; total_usd: number; gpu_usd: number; other_usd: number; approved_s: number; sessions: number; gpu_hours: number;
  keep_rate: number | null; first_pass_yield: number | null; judged: number; clips: number; recipes: Record<string, number>; lessons: number;
  projects_active: number; projects_intake: number; scorecards: number; standing_usd_month: number;
};
type Snap = { generated_at: string; hallKey: string | null; hall: HallData | null; nodes?: HallNodes | null; global: G };

const usd = (n: number | null | undefined, dp = 2) => (n == null ? 'n/a' : `$${n.toFixed(dp)}`);
const pct = (r: number | null | undefined) => (r == null ? 'n/a' : `${Math.round(r * 100)}%`);
const sec = (s: number) => (!s ? '0 s' : s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s)} s`);

function Tile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="dcr-tile">
      <span className="fg-label">{label}</span>
      <b className="num">{value}</b>
      <span className="dcr-hint">{hint}</span>
    </div>
  );
}

export function DataCenterRoom({ present }: { present: boolean }) {
  const [snap, setSnap] = useState<Snap | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [lens, setLens] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => fetch('/api/console/datacenter', { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!alive) return; if (!r.ok) setErr(j.error ?? `HTTP ${r.status}`); else { setSnap(j); setErr(null); } })
      .catch(() => { if (alive) setErr('The Data Center is unreachable right now.'); });
    void load();
    const t = setInterval(load, 60000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  if (!snap) return <div className="fg-state">{err ?? 'Loading the Data Center…'}</div>;
  const g = snap.global;
  return (
    <div className="dcr">
      <div className="dcr-tiles">
        <Tile label="Cost per approved second" value={g.cacs == null ? 'n/a' : `${usd(g.cacs)}/s`} hint={`${usd(g.total_usd)} all-in over ${sec(g.approved_s)} approved`} />
        <Tile label="GPU sessions" value={String(g.sessions)} hint={`${g.gpu_hours} GPU-h · ${usd(g.gpu_usd)} GPU + ${usd(g.other_usd)} APIs`} />
        <Tile label="Keep rate · first pass" value={`${pct(g.keep_rate)} · ${pct(g.first_pass_yield)}`} hint={`${g.judged} of ${g.clips} takes judged by the operator`} />
        <Tile label="Recipes" value={`${g.recipes.production ?? 0} production`} hint={`${g.recipes.candidate ?? 0} candidates · ${g.recipes.gold ?? 0} gold · ${g.lessons} lessons`} />
        <Tile label="Productions" value={`${g.projects_active} active`} hint={`${g.projects_intake} in intake · ${g.scorecards} scorecards`} />
      </div>
      <section className="fg-instrument dcr-hall">
        <header>
          <span className="fg-label">The Hall · Map and Walk</span>
          <span className="fg-label">published {snap.generated_at.slice(0, 16).replace('T', ' ')} UTC</span>
        </header>
        <div className="fg-well">
          {snap.hall && snap.hallKey
            ? <HallTab data={snap.hall} dataKey={snap.hallKey} project={lens} onProject={setLens} nodes={present ? null : snap.nodes ?? null} pollNodes={!present} />
            : <p className="fg-state">The Hall has not been published yet.</p>}
        </div>
        {!present ? <div className="fg-row"><Link className="fg-btn" href="/console/datacenter">Open the full Data Center</Link></div> : null}
      </section>
    </div>
  );
}
