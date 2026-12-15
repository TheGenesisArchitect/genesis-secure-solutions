'use client';
// Enterprise FORGED room "Writer's Room" (Writers Console v2, operator 2026-12-14): one multi-tenant view of every writer
// and every room (access-list rooms and account rooms in one registry), a Needs-you queue, a page per writer, a cockpit
// per room with the guarded release (non-hold verdict + full room + a recorded waiver per open flag), and the staff-only
// room KPIs (true cost, challenges, improvements, actions). Data: /api/console/writers (staff only). Never mounted while
// presenting. Views live in the URL (?writer=, ?room=, ?view=kpis) so every view can be linked and reopened.
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { STAGES, STAGE_LABEL, type NeedItem, type Registry, type RegistryRoom, type Tenant } from '@/lib/writers-registry';
import type { RoomKpi, RoomKpis } from '@/lib/writers-kpis-core';
import type { Rollup, RoomRollup } from '@/lib/writers-costs';
import { WritersEar, type EarView } from '@/components/enterprise/WritersEar';

type Overview = { generated_at: string; registry: Registry; kpis: RoomKpis; costs: Rollup | null };
type ReleaseFacts = { verdict: string | null; reasons: string[]; preview: { scenes_ready: number; scenes_total: number } | null };
type RoomDetail = {
  room: RegistryRoom;
  manifest: { title: string; kind: string; pages: number; generated_at: string; tier: string; version: string | null; minutes: number; scenes: number; preview: ReleaseFacts['preview'];
    revision: { version: string; summary: string; at: string } | null; cast: { id: string; name: string; lines: number; note: string }[]; covers: { id: string; label: string }[];
    corrections: { line: number; scene: number; who: string[]; why: string; writer_to_confirm: boolean; answer: string | null }[] } | null;
  job: { status: string; verdict: string | null; attempt: number; step: string | null; error: string | null; updatedAt: string | null; history: { at: string; event: string; detail: string }[]; direct: { model: string; usd_est: number } | null } | null;
  review: { verdict: string | null; reasons: string[]; checks: { id: string; status: string }[]; rerender: number; at: string | null } | null;
  release: { facts: ReleaseFacts; open: string[]; record: { releasedBy: string; at: string; reviewVerdict?: string | null; waivers?: { flag: string; note: string; by: string; at: string }[] } | null; releasable: boolean };
  state: { notes: { id: string; text: string; scene?: number; at: string }[]; requests: { item: string; at: string | null }[] } | null;
  sharing: { people: number; invites: number; downloads: boolean; log: { at: string; what: string }[] } | null;
  bible: { versions: number; building: boolean; builds: number; usd: number } | null;
  revisions: { live: string; staged: string | null; history: number } | null;
  kpi: RoomKpi | null;
  ear: EarView | null;
  cost: RoomRollup | null;
};
type WriterDetail = { tenant: Tenant; activity: { at: string; title: string; roomKey: string; event: string }[]; cost: { recorded_usd: number; with_estimate_usd: number; rooms: number }; needs: NeedItem[] };

const ET = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'n/a');
const usd = (n: number | null | undefined, dp = 2) => (n == null ? 'not recorded' : `$${n.toFixed(dp)}`);
const LAMP: Record<string, string> = { done: 'operational', 'in progress': 'building', planned: 'planned' };
const verdictLamp = (v: string | null) => (v === 'release' ? 'operational' : v === 'hold' ? 'blocked' : v ? 'validating' : 'unknown');
const roomLamp = (r: RegistryRoom) => (r.held ? ['blocked', 'Held'] : r.released ? ['operational', r.source === 'access' ? `${r.people} on the list` : 'Released'] : r.stage === 'review' ? ['validating', 'In review'] : ['building', STAGE_LABEL[r.stage]]);

function Inst({ title, aside, children, pad }: { title: string; aside?: React.ReactNode; children: React.ReactNode; pad?: boolean }) {
  return (
    <section className="fg-instrument">
      <header><span className="fg-label">{title}</span>{aside ? <span className="fg-label">{aside}</span> : null}</header>
      <div className={`fg-well${pad ? ' fg-pad' : ''}`}>{children}</div>
    </section>
  );
}
function Tile({ label, value, hint, tone }: { label: string; value: string; hint: string; tone?: 'amber' | 'fail' }) {
  return <div className="dcr-tile"><span className="fg-label">{label}</span><b className={`num ${tone ? `wr-${tone}` : ''}`}>{value}</b><span className="dcr-hint">{hint}</span></div>;
}
function Stages({ r }: { r: RegistryRoom }) {
  const at = STAGES.indexOf(r.stage);
  return (
    <ul className="pg-stages" aria-label={`Stage: ${STAGE_LABEL[r.stage]}`}>
      {STAGES.map((s, i) => <li key={s} data-s={i < at || (i === at && r.released) ? 'done' : i === at ? (r.held ? 'hold' : 'now') : undefined}>{STAGE_LABEL[s]}</li>)}
    </ul>
  );
}

export function WritersRoom() {
  const router = useRouter();
  const q = useSearchParams();
  const roomKey = q.get('room'), writerKey = q.get('writer'), view = roomKey ? 'room' : writerKey ? 'writer' : q.get('view') === 'kpis' ? 'kpis' : 'overview';
  const [ov, setOv] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const go = useCallback((qs: string) => router.push(`/console/enterprise/writers${qs ? `?${qs}` : ''}`, { scroll: false }), [router]);
  const load = useCallback(() => fetch('/api/console/writers', { cache: 'no-store' }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`); setOv(j); setErr(null); })
    .catch((e: Error) => setErr(e.message || 'The Writer’s Room could not be read just now.')), []);
  useEffect(() => { void load(); }, [load]);

  const tabs: [string, string, string][] = [['overview', 'Overview', ''], ['kpis', 'KPIs & learnings', 'view=kpis']];
  return (
    <div className="wr">
      <div className="fg-tabs" role="tablist" aria-label="Writer's Room views">
        {tabs.map(([id, label, qs]) => <button key={id} type="button" role="tab" aria-selected={view === id} className={`fg-btn sm ${view === id ? 'on' : ''}`} onClick={() => go(qs)}>{label}</button>)}
        {view === 'writer' || view === 'room' ? <span className="fg-btn sm on" aria-current="page">{view === 'room' ? 'Room cockpit' : 'Writer'}</span> : null}
        <Link className="fg-btn sm ghost" href="/console/writers">Classic view</Link>
      </div>
      {err && !ov ? <div className="fg-state" role="alert">{err}</div> : null}
      {!ov && !err ? <div className="fg-state" aria-busy="true">Reading every writer and room…</div> : null}
      {ov && view === 'overview' ? <OverviewView ov={ov} go={go} /> : null}
      {ov && view === 'kpis' ? <KpisView k={ov.kpis} costs={ov.costs} /> : null}
      {view === 'writer' && writerKey ? <WriterView k={writerKey} go={go} /> : null}
      {view === 'room' && roomKey ? <RoomView k={roomKey} go={go} onChanged={load} /> : null}
    </div>
  );
}

function RoomCard({ r, go }: { r: RegistryRoom; go: (qs: string) => void }) {
  const [s, label] = roomLamp(r);
  return (
    <button type="button" className="pg-card wr-card" onClick={() => go(`room=${encodeURIComponent(r.key)}`)}>
      <span className="wr-tt">{r.title}</span>
      <span>{r.version ?? 'no version yet'}{r.minutes ? ` · ${r.minutes} min` : ''}{r.verdict ? ` · verdict ${r.verdict}` : ''}{r.source === 'access' ? ' · access list' : ''}</span>
      <Stages r={r} />
      <span className="wr-cardfoot"><span>{r.lastAt ? `${ET(r.lastAt)} ET` : 'no activity'}{r.lastWhat ? ` · ${r.lastWhat}` : ''}</span><span className="fg-lamp sm" data-s={s}><i aria-hidden />{label}</span></span>
    </button>
  );
}

function OverviewView({ ov, go }: { ov: Overview; go: (qs: string) => void }) {
  const c = ov.registry.counts;
  return (
    <>
      <div className="dcr-tiles">
        <Tile label="Writers" value={String(c.writers)} hint="tenants, one workspace each" />
        <Tile label="Released" value={String(c.released)} hint="open to the writer or their list" tone="amber" />
        <Tile label="In review" value={String(c.review)} hint="built, waiting on staff" />
        <Tile label="Held" value={String(c.held)} hint="hold verdict or failed job" tone={c.held ? 'fail' : undefined} />
        <Tile label="Waiting on staff" value={String(c.waiting)} hint="see Needs you" tone={c.waiting ? 'fail' : undefined} />
        <Tile label="MVP cost to date" value={usd(ov.kpis.mvp.recorded_usd)} hint={`recorded · about ${usd(ov.kpis.mvp.with_estimate_usd)} with estimate`} tone="amber" />
      </div>
      <div className="wr-two">
        <Inst title="Needs you" aside="most urgent first">
          {ov.registry.needs.length ? ov.registry.needs.map((n, i) => (
            <div key={i} className="fg-line"><span className="fg-lamp" data-s={n.level}><i aria-hidden /></span><div><b>{n.title} · {n.what}</b><span>{n.detail}</span></div>
              <button type="button" className="fg-btn sm" onClick={() => go(`room=${encodeURIComponent(n.roomKey)}`)}>Open</button></div>
          )) : <p className="fg-pad">Nothing is waiting on staff.</p>}
        </Inst>
        <Inst title="Writers and their rooms" aside="one registry · access list + accounts">
          {ov.registry.tenants.length ? ov.registry.tenants.map((t) => (
            <div key={t.key} className="wr-tenant">
              <div className="wr-who"><button type="button" onClick={() => go(`writer=${encodeURIComponent(t.key)}`)}>{t.name}</button>
                <span className="fg-label">{t.rooms.length} room{t.rooms.length === 1 ? '' : 's'}{t.slots ? ` · ${t.slots.used}/${t.slots.quota} slots` : ''}{t.source === 'access' ? ' · access list' : ''}</span></div>
              <div className="wr-rooms">{t.rooms.map((r) => <RoomCard key={r.key} r={r} go={go} />)}</div>
            </div>
          )) : <p className="fg-pad">No writers yet. Accounts appear when writers sign up at /writers/join.</p>}
        </Inst>
      </div>
      <p className="wr-note">Read {ET(ov.generated_at)} ET. Writer names come from each room&rsquo;s studio-set name; contact details are never shown here.</p>
    </>
  );
}

function WriterView({ k, go }: { k: string; go: (qs: string) => void }) {
  const [d, setD] = useState<WriterDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setD(null); fetch(`/api/console/writers?writer=${encodeURIComponent(k)}`, { cache: 'no-store' }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setD(j); }).catch(() => setErr('That writer could not be read just now.')); }, [k]);
  if (err) return <div className="fg-state" role="alert">{err}</div>;
  if (!d) return <div className="fg-state" aria-busy="true">Reading the writer…</div>;
  const t = d.tenant;
  return (
    <>
      <div className="wr-head"><div><span className="fg-label">Writer{t.plan ? ` · ${t.plan === 'tier1' ? 'Tier 1' : t.plan} workspace` : ' · access-list rooms'}</span><h2>{t.name}</h2></div></div>
      <div className="dcr-tiles">
        <Tile label="Rooms" value={String(t.rooms.length)} hint="one per script" />
        {t.slots ? <Tile label="Slots" value={`${t.slots.used}/${t.slots.quota}`} hint="upgrade after the last" /> : null}
        <Tile label="Released" value={String(t.rooms.filter((r) => r.released).length)} hint="open to the writer" tone="amber" />
        <Tile label="Waiting on staff" value={String(d.needs.length)} hint="in this writer's rooms" tone={d.needs.length ? 'fail' : undefined} />
        <Tile label="Cost, recorded" value={usd(d.cost.recorded_usd)} hint={`${d.cost.rooms} room${d.cost.rooms === 1 ? '' : 's'} with KPIs`} tone="amber" />
      </div>
      <Inst title="Projects" aside="never folded together" pad><div className="wr-rooms">{t.rooms.map((r) => <RoomCard key={r.key} r={r} go={go} />)}</div></Inst>
      <div className="wr-three">
        <Inst title="Activity">{d.activity.length ? <ul className="wr-ev">{d.activity.map((a, i) => <li key={i}><time>{ET(a.at)}</time><span>{a.title}: {a.event}</span></li>)}</ul> : <p className="fg-pad">No job activity on record.</p>}</Inst>
        <Inst title="Needs you">{d.needs.length ? d.needs.map((n, i) => <div key={i} className="fg-line"><span className="fg-lamp sm" data-s={n.level}><i aria-hidden /></span><div><b>{n.title} · {n.what}</b><span>{n.detail}</span></div></div>) : <p className="fg-pad">Nothing waiting.</p>}</Inst>
        <Inst title="Sharing and contact" pad><div className="pg-kv"><dl>
          <dt>Shared with</dt><dd>{t.rooms.reduce((s, r) => s + (r.source === 'account' ? r.people : 0), 0)} reviewer{t.rooms.reduce((s, r) => s + (r.source === 'account' ? r.people : 0), 0) === 1 ? '' : 's'} across rooms</dd>
          <dt>Emails</dt><dd>Sent copies live in the email kit outbox; not shown here</dd>
          <dt>Contact</dt><dd>Never shown on the console (address and phone stay off)</dd>
        </dl></div></Inst>
      </div>
    </>
  );
}

function RoomView({ k, go, onChanged }: { k: string; go: (qs: string) => void; onChanged: () => void }) {
  const [d, setD] = useState<RoomDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const read = useCallback(() => fetch(`/api/console/writers?room=${encodeURIComponent(k)}`, { cache: 'no-store' }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setD(j); setErr(null); }).catch(() => setErr('That room could not be read just now.')), [k]);
  useEffect(() => { setD(null); void read(); }, [read]);
  if (err) return <div className="fg-state" role="alert">{err}</div>;
  if (!d) return <div className="fg-state" aria-busy="true">Reading the room…</div>;
  const r = d.room, m = d.manifest;
  const [ls, ll] = roomLamp(r);
  return (
    <>
      <div className="wr-head">
        <div><span className="fg-label">{r.writer} · {m?.kind ?? 'room'}{r.roomId ? ` · room ${r.roomId.slice(0, 8)}…` : ''}{r.jobId ? ` · job ${r.jobId.slice(0, 8)}…` : ''}</span><h2>{r.title}</h2></div>
        <span className="fg-lamp" data-s={ls}><i aria-hidden />{ll}</span>
      </div>
      <Stages r={r} />
      {d.ear && r.roomId ? <WritersEar roomId={r.roomId} jobId={r.jobId} ear={d.ear} onChanged={() => void read()} /> : <div className="fg-state">No read in this room yet: the player opens once the table read is uploaded.</div>}
      <div className="wr-two">
        <Inst title="Reviewer verdict" aside={d.review?.at ? `${ET(d.review.at)} ET` : undefined}>
          {d.review ? (
            <>
              <div className="fg-line"><span className="fg-lamp" data-s={verdictLamp(d.review.verdict)}><i aria-hidden />{d.review.verdict ?? 'none'}</span><div><b>{d.review.rerender} line{d.review.rerender === 1 ? '' : 's'} suggested for re-render</b><span>{d.review.checks.map((c) => `${c.id} ${c.status}`).join(' · ')}</span></div></div>
              {d.review.reasons.map((x, i) => <div key={i} className="fg-line"><span className="fg-lamp sm" data-s="validating"><i aria-hidden /></span><div><span>{x}</span></div></div>)}
            </>
          ) : <p className="fg-pad">{r.source === 'access' ? 'Access-list room: built before the Reviewer Agent; no verdict on record.' : 'No reviewer report on record yet.'}</p>}
          {r.roomId ? <div className="fg-line"><div><span>Flagged lines play in the room itself (staff see every line).</span></div><Link className="fg-btn sm" href={`/writers/${r.roomId}`} target="_blank">Open the room ↗</Link></div> : null}
        </Inst>
        <Inst title="Job and versions" aside={d.revisions ? `live ${d.revisions.live}${d.revisions.staged ? ` · staged ${d.revisions.staged}` : ''}` : m?.version ?? undefined}>
          {d.job ? (
            <>
              <div className="fg-line"><span className="fg-lamp" data-s={d.job.status === 'failed' ? 'blocked' : d.job.status === 'running' ? 'building' : d.job.status === 'review' ? 'validating' : 'unknown'}><i aria-hidden />{d.job.status}</span>
                <div><b>attempt {d.job.attempt}{d.job.step ? ` · step ${d.job.step}` : ''}</b><span>{d.job.error ?? (d.job.direct ? `Director ${d.job.direct.model} · ${usd(d.job.direct.usd_est)}` : 'no Director call on record')}</span></div></div>
              <ul className="wr-ev">{d.job.history.slice(0, 14).map((h, i) => <li key={i}><time>{ET(h.at)}</time><span>{h.event}{h.detail ? ` · ${h.detail}` : ''}</span></li>)}</ul>
            </>
          ) : <p className="fg-pad">No job on record (access-list room or not queued yet).</p>}
        </Inst>
      </div>
      <div className="wr-three">
        <Inst title="Writer to confirm" aside={m ? `${m.corrections.filter((c) => c.writer_to_confirm).length} flagged` : undefined}>
          {m && m.corrections.some((c) => c.writer_to_confirm) ? m.corrections.filter((c) => c.writer_to_confirm).map((c) => (
            <div key={c.line} className="fg-line"><span className="fg-lamp sm" data-s={c.answer ? 'operational' : 'planned'}><i aria-hidden /></span><div><b>Line {c.line} · scene {c.scene}</b><span>{c.why}{c.answer ? ` · writer: ${c.answer}` : ' · waiting'}</span></div></div>
          )) : <p className="fg-pad">No lines flagged for the writer.</p>}
        </Inst>
        <Inst title="Covers" aside={m ? `${m.covers.length}` : undefined} pad>{m?.covers.length ? <div className="wr-chips">{m.covers.map((c) => <span key={c.id} className="wr-chip">{c.label}</span>)}</div> : <p>No covers in the package.</p>}</Inst>
        <Inst title="Character Bible" pad>{d.bible && d.bible.versions ? <p>{d.bible.versions} version{d.bible.versions === 1 ? '' : 's'}{d.bible.building ? ' · building now' : ''} · {d.bible.builds} build{d.bible.builds === 1 ? '' : 's'} · {usd(d.bible.usd)}</p> : <p>Not built yet. The writer builds it on demand once the room is released.</p>}</Inst>
      </div>
      <Inst title="Cast and voice map" aside={m ? `${m.cast.length} characters` : undefined}>
        {m?.cast.length ? <div className="wr-cast">{m.cast.map((c) => <div key={c.id}><b>{c.name}</b><span>{c.lines} line{c.lines === 1 ? '' : 's'}{c.note ? ` · ${c.note}` : ''}</span></div>)}</div> : <p className="fg-pad">No cast in the package yet.</p>}
      </Inst>
      <div className="wr-three">
        <Inst title="Writer notes · requests">{d.state && (d.state.notes.length || d.state.requests.length) ? (
          <>{d.state.requests.map((x) => <div key={x.item} className="fg-line"><div><b>Request · {x.item}</b><span>{ET(x.at)}</span></div></div>)}
            {d.state.notes.map((n) => <div key={n.id} className="fg-line"><div><b>{n.scene !== undefined ? `Scene ${n.scene}` : 'Note'}</b><span>{n.text}</span><span>{ET(n.at)}</span></div></div>)}</>
        ) : <p className="fg-pad">Nothing from the writer yet.</p>}</Inst>
        <Inst title="Sharing" pad>{d.sharing ? <p>{d.sharing.people} reviewer{d.sharing.people === 1 ? '' : 's'} · {d.sharing.invites} pending · downloads {d.sharing.downloads ? 'on' : 'off'}</p> : <p>{r.source === 'access' ? `${r.people} on the access list.` : 'Not shared.'}</p>}</Inst>
        <Inst title="Room cost" aside="staff only" pad>{d.kpi ? <div className="pg-kv"><dl>
          <dt>Recorded</dt><dd className="num">{usd(d.kpi.recorded_usd)}</dd><dt>With estimate</dt><dd className="num">{usd(d.kpi.with_estimate_usd)}</dd>
          <dt>Per finished min</dt><dd className="num">{d.kpi.per_finished_min == null ? 'none finished' : usd(d.kpi.per_finished_min, 3)}</dd>
          <dt>GPU · Runway</dt><dd className="num">{usd(d.kpi.gpu_usd)} · {d.kpi.runway_credits.toLocaleString()} cr</dd></dl>
          <button type="button" className="fg-btn sm" onClick={() => go('view=kpis')}>All KPIs</button></div> : <p>No KPI record for this room yet.</p>}</Inst>
      </div>
      <Release d={d} onDone={() => { void read(); onChanged(); }} />
    </>
  );
}

function Release({ d, onDone }: { d: RoomDetail; onDone: () => void }) {
  const r = d.room, f = d.release.facts;
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [arm, setArm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [still, setStill] = useState<string[] | null>(null);
  const partial = !!f.preview && !(f.preview.scenes_total > 0 && f.preview.scenes_ready >= f.preview.scenes_total);
  const hold = f.verdict === 'hold';
  const missing = d.release.open.filter((x) => (notes[x] ?? '').trim().length < 3);
  const warnOnly = (d.ear?.releaseLines ?? []).filter((l) => !l.resolved && l.level === 'warn').length;
  if (r.released || d.release.record) {
    const rec = d.release.record;
    return (
      <Inst title="Release" aside="recorded">
        <div className="fg-line"><span className="fg-lamp" data-s="operational"><i aria-hidden />Released</span><div><b>{rec ? `${ET(rec.at)} ET · ${rec.releasedBy.replace(/^(staff|agent):/, '')}` : 'open to the people on the access list'}</b><span>{rec?.reviewVerdict !== undefined ? `verdict at release: ${rec.reviewVerdict ?? 'none on record'}` : 'released before the guard (no verdict recorded)'}</span></div></div>
        {rec?.waivers?.map((w, i) => <div key={i} className="fg-line"><span className="fg-lamp sm" data-s="validating"><i aria-hidden /></span><div><b>Waived · {w.flag}</b><span>{w.note} · {w.by.replace(/^staff:/, '')} · {ET(w.at)}</span></div></div>)}
      </Inst>
    );
  }
  async function release() {
    setBusy(true); setMsg(null); setStill(null);
    const res = await fetch('/api/writers/accounts', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'release', accountId: r.accountId, projectId: r.projectId, roomId: r.roomId, waivers: d.release.open.map((flag) => ({ flag, note: notes[flag] ?? '' })) }) });
    const j = await res.json().catch(() => ({}));
    setBusy(false); setArm(false);
    if (!res.ok) { setMsg(j.error ?? `Not released (HTTP ${res.status}).`); if (Array.isArray(j.open)) setStill(j.open); return; }
    setMsg('Released. The writer can open the room now.'); onDone();
  }
  return (
    <Inst title="Release to the writer" aside="guarded">
      <ul className="wr-guard">
        <li><span className="fg-lamp sm" data-s={hold ? 'blocked' : f.verdict ? 'operational' : 'validating'}><i aria-hidden />{hold ? 'Verdict is hold: fix and re-review first' : f.verdict ? `Verdict ${f.verdict} (not hold)` : 'No reviewer verdict on record: waiver needed'}</span></li>
        <li><span className="fg-lamp sm" data-s={partial ? 'blocked' : 'operational'}><i aria-hidden />{partial ? `Partial scene preview (${f.preview!.scenes_ready} of ${f.preview!.scenes_total}): never released` : 'Full room, not a scene preview'}</span></li>
        <li><span className="fg-lamp sm" data-s={d.release.open.length ? 'validating' : 'operational'}><i aria-hidden />{d.release.open.length ? `${d.release.open.length} open flag${d.release.open.length === 1 ? '' : 's'}: a recorded waiver each` : 'No open flags'}</span></li>
        {warnOnly ? <li><span className="fg-lamp sm" data-s="validating"><i aria-hidden />{warnOnly} of the open line flags are warnings only (folded in the player): each still needs a Keep or a waiver</span></li> : null}
      </ul>
      {d.release.open.length && !hold && !partial ? (
        <div className="wr-waivers">
          {d.release.open.map((flag) => (
            <label key={flag} className="wr-waiver"><span className="fg-label">Waive: {flag}</span>
              <input value={notes[flag] ?? ''} maxLength={300} placeholder="Why this is OK to release (recorded with your name)" onChange={(e) => setNotes((n) => ({ ...n, [flag]: e.target.value }))} aria-invalid={still?.includes(flag) || undefined} />
            </label>
          ))}
        </div>
      ) : null}
      <div className="fg-line wr-actions">
        {!d.release.releasable ? <span className="dcr-hint">{r.source === 'access' ? 'Access-list rooms open to the people on the list; nothing to release here.' : 'Release needs a built room linked to the project.'}</span>
          : arm ? <><button type="button" className="fg-btn primary" disabled={busy} onClick={release}>{busy ? 'Releasing…' : 'Confirm release to the writer'}</button><button type="button" className="fg-btn ghost" onClick={() => setArm(false)}>Cancel</button></>
          : <button type="button" className="fg-btn primary" disabled={hold || partial || missing.length > 0} onClick={() => setArm(true)}>Release {d.manifest?.version ?? ''}…</button>}
        {r.roomId ? <Link className="fg-btn" href={`/writers/${r.roomId}`} target="_blank">View the room ↗</Link> : null}
        {msg ? <span role="status" className="dcr-hint">{msg}</span> : null}
      </div>
    </Inst>
  );
}

function Budget({ c }: { c: Rollup }) {
  return (
    <Inst title="Budget vs actual" aside={`live after ${ET(c.backfill_through)} ET · overrun flag over 20%`}>
      <div className="wr-scroll"><table className="fg-table">
        <thead><tr><th>Room</th><th>Source</th><th>Budget</th><th>Actual</th><th>Overrun</th><th>Cost by stage (live)</th><th>$ / finished min</th></tr></thead>
        <tbody>{c.rooms.map((r) => (
          <tr key={r.roomId}><td><b>{r.title}</b><span>{r.jobs.length ? `${r.jobs.filter((j) => j.counted).length} live run(s)${r.jobs.some((j) => !j.counted) ? `, ${r.jobs.filter((j) => !j.counted).length} already in the backfill` : ''}` : 'no live runs yet'}</span></td>
            <td><span className="wr-src" data-s={r.label === 'live' ? 'retake' : 'reviewer'}>{r.label}</span></td>
            <td className="num">{r.budget.credits === null ? <span>{r.budget.source}</span> : <>{r.budget.credits.toLocaleString()} cr<span>{r.budget.source}</span></>}</td>
            <td className="num">{r.actual.credits.toLocaleString()} cr · ${r.actual.usd.toFixed(2)}<span>backfilled ${r.actual.backfilled_usd.toFixed(2)} · live ${r.actual.live_usd.toFixed(2)}</span></td>
            <td className="num">{r.overrun_pct === null ? 'n/a' : <span className="fg-lamp sm" data-s={r.flagged ? 'blocked' : 'operational'}><i aria-hidden />{r.overrun_pct > 0 ? '+' : ''}{r.overrun_pct}%</span>}</td>
            <td>{r.byStage ? Object.entries(r.byStage).map(([s, x]) => <span key={s}>{s}: {x!.credits} cr · ${x!.usd.toFixed(2)} · {Math.round(x!.wall_s / 60)} min</span>) : <span>backfill has no stage split</span>}</td>
            <td className="num">{r.per_finished_min === null ? 'none finished' : `$${r.per_finished_min.toFixed(3)}`}</td></tr>
        ))}</tbody>
      </table></div>
      <p className="wr-note">MVP: backfilled ${c.mvp.backfilled_usd.toFixed(2)} + live ${c.mvp.live_usd.toFixed(2)} = <b>${c.mvp.total_usd.toFixed(2)}</b>. Live = the worker&rsquo;s COSTS.json per job (every stage); a job that started before the backfill cut-off is shown but never added twice.</p>
    </Inst>
  );
}

function KpisView({ k, costs }: { k: RoomKpis; costs: Rollup | null }) {
  const max = Math.max(1, ...k.rooms.map((r) => r.with_estimate_usd), k.shared_rnd.usd);
  const pct = (v: number) => `${Math.max(0, (v / max) * 100).toFixed(2)}%`;
  return (
    <>
      <div className="wr-two">
        <div className="wr-mvp"><span className="fg-label">MVP cost to date · recorded</span><b className="num">{usd(k.mvp.recorded_usd)}</b>
          <p>About {usd(k.mvp.with_estimate_usd)} with the labelled estimate. Excludes: {k.mvp.excluded.join('; ')}.</p>
          {costs ? <p>Self-updating: + {usd(costs.mvp.live_usd)} live since the backfill = <b>{usd(costs.mvp.total_usd)}</b> recorded to date.</p> : null}</div>
        <Inst title="Cost per room" aside="USD">
          <div className="wr-bars">
            {[...k.rooms.map((r) => ({ t: r.title, rec: r.recorded_usd, est: r.with_estimate_usd, gpu: r.gpu_usd, rw: r.runway_credits * k.runway_credit_usd, llm: r.llm_usd ?? 0 })),
              { t: 'Shared R&D', rec: k.shared_rnd.usd, est: k.shared_rnd.usd, gpu: k.shared_rnd.gpu_usd, rw: k.shared_rnd.runway_credits * k.runway_credit_usd, llm: 0 }].map((x) => (
              <div key={x.t} className="wr-brow"><span>{x.t}</span>
                <span className="wr-track"><i style={{ width: pct(x.rw), background: 'var(--amber)' }} /><i style={{ width: pct(x.gpu), background: '#8CB7CF' }} /><i style={{ width: pct(x.llm), background: 'var(--healthy)' }} /><i className="wr-hatch" style={{ width: pct(x.est - x.rec) }} /></span>
                <span className="v num">{usd(x.rec)}{x.est > x.rec ? '+' : ''}</span></div>
            ))}
          </div>
          <div className="wr-legend"><span><i style={{ background: 'var(--amber)' }} />Runway (recorded)</span><span><i style={{ background: '#8CB7CF' }} />GPU</span><span><i style={{ background: 'var(--healthy)' }} />Director LLM</span><span><i className="wr-hatch" />Estimate</span></div>
        </Inst>
      </div>
      {costs ? <Budget c={costs} /> : null}
      <Inst title="Room KPIs" aside={`as of ${k.as_of}`}>
        <div className="wr-scroll"><table className="fg-table">
          <thead><tr><th>Room</th><th>State</th><th>Recorded</th><th>With est.</th><th>GPU</th><th>Runway cr</th><th>Rows · min</th><th>$ / finished min</th><th>Reviewer</th></tr></thead>
          <tbody>{k.rooms.map((r) => (
            <tr key={r.roomId}><td><b>{r.title}</b><span>{r.writer}</span></td><td>{r.state}</td><td className="num">{usd(r.recorded_usd)}</td><td className="num">{usd(r.with_estimate_usd)}</td><td className="num">{usd(r.gpu_usd)}</td>
              <td className="num">{r.runway_credits.toLocaleString()}{r.runway_not_recorded.length ? <span>+ not recorded: {r.runway_not_recorded.join('; ')}</span> : null}</td>
              <td className="num">{r.rows.toLocaleString()} · {r.minutes}</td><td className="num">{r.per_finished_min == null ? 'none finished' : usd(r.per_finished_min, 3)}{r.per_finished_min_est && r.per_finished_min_est !== r.per_finished_min ? <span>est. {usd(r.per_finished_min_est, 3)}</span> : null}</td><td>{r.reviewer}</td></tr>
          ))}</tbody>
        </table></div>
        <p className="wr-note">Human review time: {k.rooms.every((r) => r.human_review_time === 'not recorded') ? 'not recorded for any room' : 'see each room'}. Source: {k.source}.</p>
      </Inst>
      <Inst title="Projected cost per 150-minute script">
        {k.projection.map((p) => <div key={p.path} className="fg-line"><span className="fg-lamp sm" data-s={p.kind.startsWith('estimate') ? 'planned' : 'operational'}><i aria-hidden />{p.kind}</span><div><b>{p.path} · {p.usd}</b><span>{p.wall} · {p.basis}</span></div></div>)}
      </Inst>
      <Inst title="What went wrong · what improves · what we are doing">
        <div className="wr-learn">{k.rooms.map((r) => (
          <div key={r.roomId} className="wr-learnroom"><h3>{r.title}</h3>
            <h4>Challenges</h4><ul>{r.challenges.map((x, i) => <li key={i}>{x}</li>)}</ul>
            <h4>What can be improved</h4><ul>{r.improve.map((x, i) => <li key={i}>{x}</li>)}</ul>
            <h4>What we are doing</h4>{r.actions.map((a, i) => <div key={i} className="wr-act"><span>{a.what}<small>{a.when}</small></span><span className="fg-lamp sm" data-s={LAMP[a.status] ?? 'unknown'}><i aria-hidden />{a.status}</span></div>)}
          </div>
        ))}</div>
      </Inst>
      <Inst title="Across every room">{k.cross_cutting.map((c, i) => <div key={i} className="wr-act"><span>{c.c}<small>{c.doing}</small></span><span className="fg-lamp sm" data-s={c.status.startsWith('done') ? 'operational' : c.status.startsWith('in progress') ? 'building' : 'planned'}><i aria-hidden />{c.status}</span></div>)}</Inst>
      <Inst title="Method" pad><ul className="wr-method">{k.method.map((x, i) => <li key={i}>{x}</li>)}</ul></Inst>
    </>
  );
}
