// Genovus IT Data Center: the studio's production intelligence. Every build runs through the same system, so this
// page answers, per project and across the studio: what did it cost, what was approved, what is our cost per
// approved cinematic second (CACS), how did the Director Mastery scorecards land, which recipes work, and what
// got better. The numbers are published from the studio brain (genovus-studio-intel/publish.py) to private Blob;
// staff only. The 3D Hall (vision JmPLcs99) joins this page as its own tab.
import Link from 'next/link';
import { ConsoleShell } from '@/components/ConsoleShell';
import { Panel, Chip, Tile, Empty } from '@/components/ui';
import { requireStaff } from '@/lib/session';
import { listMotionProjects, KINDS, STATUS_LABEL, type MotionProject } from '@/lib/motion-projects';
import { ProjectDrawer } from '@/components/motion/ProjectDrawer';
import { HallTab } from '@/components/datacenter/HallTab';
import type { HallData, HallProject } from '@/lib/datacenter';
import { ProjectFrame } from '@/components/motion/ProjectFrame';
import { loadIntel, usd, pct, type DataCenterIntel, type DCProject, type Recipe, type Scorecard, type ScopeResult } from '@/lib/datacenter';

export const metadata = { title: 'Data Center' };
export const dynamic = 'force-dynamic';

const TABS = [
  { key: 'intelligence', label: 'Intelligence' },
  { key: 'hall', label: 'Hall' },
  { key: 'projects', label: 'Projects' },
  { key: 'recipes', label: 'Recipes' },
  { key: 'scorecards', label: 'Scorecards' },
  { key: 'scopes', label: 'Scopes & capacity' },
  { key: 'ledger', label: 'Ledger' },
] as const;
type Tab = (typeof TABS)[number]['key'];
const STATUS_CHIP: Record<string, string> = { active: 'info', intake: 'pending', paused: 'pending', done: 'done', gold: 'done', production: 'info', candidate: 'pending', retired: 'pending' };
const sec = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s)} s`);

function TabBar({ tab, project }: { tab: Tab; project?: string }) {
  return (
    <nav className="dc-tabs" aria-label="Data Center sections">
      {TABS.map((t) => (
        <Link key={t.key} href={`/console/datacenter?tab=${t.key}${project ? `&project=${project}` : ''}`} className={t.key === tab ? 'on' : ''} aria-current={t.key === tab ? 'page' : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

function Dmi({ s }: { s: Scorecard }) {
  if (s.error) return <Chip kind="pending">invalid: {s.error}</Chip>;
  return (
    <span className="row" style={{ gap: 6, alignItems: 'center' }}>
      <Chip kind={s.disposition === 'HOLD' ? 'pending' : 'done'}>{s.disposition === 'HOLD' ? 'Hold' : 'Eligible for release review'}</Chip>
      <b>{s.score == null ? 'DMI not scored' : `DMI ${s.score.toFixed(0)}`}</b>
      <span className="soft">{s.verified_weight ?? 0}% verified{s.classification ? ` · ${s.classification}` : ''}{s.gold_candidate ? ' · gold candidate' : ''}</span>
    </span>
  );
}

function ProjectsTable({ rows }: { rows: DCProject[] }) {
  return (
    <div className="table-wrap">
      <table className="t">
        <thead><tr><th>Project</th><th>Status</th><th>Spend</th><th>Approved</th><th>CACS</th><th>Keep rate</th><th>1st pass</th><th>DMI</th><th>Budget</th><th>Last</th></tr></thead>
        <tbody>
          {rows.map((p) => {
            const card = p.scorecards[p.scorecards.length - 1];
            return (
              <tr key={p.slug}>
                <td><Link href={`/console/datacenter?tab=projects&project=${p.slug}`}><b>{p.title}</b></Link><div className="soft">{p.kind}</div></td>
                <td><Chip kind={STATUS_CHIP[p.status] ?? 'info'}>{p.status}</Chip></td>
                <td className="num">{usd(p.total_usd)}<div className="soft">{p.sessions} {p.sessions === 1 ? 'session' : 'sessions'}</div></td>
                <td className="num">{p.approved_s ? sec(p.approved_s) : '-'}</td>
                <td className="num"><b>{p.cacs == null ? '-' : `${usd(p.cacs)}/s`}</b></td>
                <td className="num">{pct(p.keep_rate)}</td>
                <td className="num">{pct(p.first_pass_yield)}</td>
                <td>{card ? (card.score == null ? <span className="soft">hold</span> : card.score.toFixed(0)) : <span className="soft">-</span>}</td>
                <td className="num">{p.budget_cap_usd ? `${pct(p.budget_used)} of ${usd(p.budget_cap_usd, 0)}` : '-'}</td>
                <td className="soft">{p.last_activity ?? '-'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RecipeCards({ rows }: { rows: Recipe[] }) {
  return (
    <div className="dc-recipes">
      {rows.map((r) => (
        <article key={r.id} className="dc-recipe" data-status={r.status}>
          <header>
            <code>{r.id} v{r.version}</code>
            <Chip kind={STATUS_CHIP[r.status]}>{r.status}</Chip>
          </header>
          <b>{r.name}</b>
          <span className="soft">{r.stage} · {r.role} · {r.engine}</span>
          {r.settings ? <span className="soft">{r.settings}</span> : null}
          <dl>
            <div><dt>Takes</dt><dd>{r.stats.clips || '-'}</dd></div>
            <div><dt>Keep</dt><dd>{pct(r.stats.keep_rate)}</dd></div>
            <div><dt>GPU s/take</dt><dd>{r.stats.mean_gpu_s ?? '-'}</dd></div>
            <div><dt>$/take</dt><dd>{usd(r.stats.usd_per_clip, 3)}</dd></div>
          </dl>
          {r.speed ? <span className="soft">Measured: {r.speed}</span> : null}
          {r.techniques?.length ? <span className="dc-tags">{r.techniques.map((t) => <span key={t}>{t}</span>)}</span> : null}
          {r.known_failure ? <span className="dc-warn">Fails: {r.known_failure}</span> : null}
          {r.stats.top_failures.length ? <span className="soft">Observed: {r.stats.top_failures.join(', ')}</span> : null}
          {r.superseded_by ? <span className="soft">Being replaced by {r.superseded_by}</span> : null}
          <span className="soft">{r.licence ?? 'licence: verify'}{r.stats.projects.length ? ` · used on ${r.stats.projects.join(', ')}` : ''}</span>
        </article>
      ))}
    </div>
  );
}

function ScopeCard({ r }: { r: ScopeResult }) {
  return (
    <Panel title={r.title ?? r.project} sub={`${r.pipeline} pipeline · ${sec(r.runtime_s)} finished · deadline ${r.deadline_days ?? '-'} days`}
      actions={<Chip kind={r.expansions.length ? 'pending' : 'done'}>{r.verdict}</Chip>}>
      <div className="grid g4">
        <Tile label="GPU cost" value={`${usd(r.cost.gpu_usd, 0)}–${usd(r.cost.gpu_usd_high, 0)}`} hint="+25% contingency band" />
        <Tile label="Price (cost × 1.5)" value={`${usd(r.cost.price_usd, 0)}–${usd(r.cost.price_usd_high, 0)}`} hint="GPU only; APIs and labour quoted separately" />
        <Tile label="CACS forecast" value={r.cost.cacs_forecast == null ? '-' : `${usd(r.cost.cacs_forecast, 3)}/s`} hint="before approvals" />
        <Tile label="Vault after job" value={`${Math.round(r.storage.vault_after_gb)} / ${r.storage.vault_size_gb} GB`}
          hint={r.storage.fits ? 'fits under the 85% ceiling' : `resize +${r.storage.resize_gb} GB (${usd(r.storage.resize_usd_month, 0)}/mo)`} />
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead><tr><th>Equipment</th><th>VRAM</th><th>GPU-hours</th><th>Cost</th><th>At once</th><th>Work-days on one</th></tr></thead>
          <tbody>{r.equipment.map((e) => (
            <tr key={e.gpu}><td><b>{e.gpu}</b></td><td className="num">{e.vram_gb} GB</td><td className="num">{e.gpu_hours.toFixed(1)}</td><td className="num">{usd(e.usd)}</td>
              <td><Chip kind={e.fits ? 'done' : 'pending'}>{e.concurrent_needed} of {e.concurrent_available}</Chip></td><td className="num">{e.work_days_on_one}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <div className="table-wrap">
        <table className="t">
          <thead><tr><th>Recipe</th><th>Units</th><th>GPU</th><th>Hours</th><th>Cost</th></tr></thead>
          <tbody>{r.work.map((w) => <tr key={w.recipe}><td><code>{w.recipe}</code></td><td className="num">{w.units} {w.unit}</td><td>{w.gpu}</td><td className="num">{w.gpu_hours.toFixed(2)}</td><td className="num">{usd(w.usd)}</td></tr>)}</tbody>
        </table>
      </div>
      {r.expansions.length ? (
        <ul className="dc-lessons">{r.expansions.map((x) => (
          <li key={x.id}><b>{x.id}</b> {x.what} · <span className="soft">{x.trigger}{x.standing_usd_month != null ? ` · ${usd(x.standing_usd_month, 0)}/mo standing` : ''}</span></li>
        ))}</ul>
      ) : null}
      <details>
        <summary className="soft">{r.assumptions.length} assumptions to benchmark before this becomes a firm quote</summary>
        <ul className="dc-lessons">{r.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
      </details>
    </Panel>
  );
}

function Scopes({ d }: { d: DataCenterIntel }) {
  const c = d.catalog;
  const scopes = d.scopes ?? [];
  return (
    <>
      {c ? (
        <Panel title="Built for expansion" sub="What we run today, and the steps the center takes when a scope outgrows it">
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>GPU class</th><th>VRAM</th><th>$/hr</th><th>Speed vs H100</th><th>At once today</th><th>Role</th></tr></thead>
              <tbody>{c.gpus.map((g) => (
                <tr key={g.class}><td><b>{g.class}</b></td><td className="num">{g.vram_gb} GB</td><td className="num">{usd(g.usd_hr)}</td>
                  <td className="num">{g.speed_vs_h100}× {g.measured ? null : <Chip kind="pending">assumed</Chip>}</td>
                  <td className="num">{g.high_perf ? c.limits.concurrent_high_perf_gpus : c.limits.concurrent_other_gpus_assumed}</td><td className="soft">{g.role}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <p className="soft">Vault {c.storage.vault.id} · {c.storage.vault.dc} · {c.storage.vault.size_gb} GB · ~{c.storage.vault.used_gb_est} GB used · ceiling {Math.round(c.storage.vault.ceiling_pct * 100)}%</p>
          <ul className="dc-lessons">{c.expansion.map((x) => (
            <li key={x.id}><b>{x.id}</b> {x.what} · <span className="soft">when: {x.trigger}
              {x.standing_usd_month != null ? ` · ${usd(x.standing_usd_month, 0)}/mo` : x.standing_usd_month_per_100gb ? ` · ${usd(x.standing_usd_month_per_100gb, 0)}/mo per 100 GB` : ''}
              {x.note ? ` · ${x.note}` : ''}</span></li>
          ))}</ul>
        </Panel>
      ) : null}
      {scopes.length ? scopes.map((r) => <ScopeCard key={`${r.project}-${r.title}`} r={r} />)
        : <Empty title="No scopes yet">Write a scope file and run <code>python scope.py</code>, then publish.</Empty>}
    </>
  );
}

function Intelligence({ d }: { d: DataCenterIntel }) {
  const g = d.global;
  const trend = d.trend.slice(-14);
  return (
    <>
      <div className="grid g4">
        <Tile label="Cost per approved second (CACS)" value={g.cacs == null ? 'n/a' : `${usd(g.cacs)}/s`} hint={`${usd(g.total_usd)} all-in over ${sec(g.approved_s)} approved`} />
        <Tile label="GPU spend" value={usd(g.gpu_usd)} hint={`${g.sessions} sessions · ${g.gpu_hours} GPU-h · + ${usd(g.other_usd)} paid APIs`} />
        <Tile label="Keep rate · first pass" value={`${pct(g.keep_rate)} · ${pct(g.first_pass_yield)}`} hint={`${g.judged} of ${g.clips} takes judged by the operator`} />
        <Tile label="Recipes" value={`${g.recipes.production ?? 0} production`} hint={`${g.recipes.candidate ?? 0} candidates · ${g.recipes.gold ?? 0} gold · ${g.lessons} lessons`} />
      </div>
      <div className="grid g4">
        <Tile label="Projects" value={`${g.projects_active} active`} hint={`${g.projects_intake} in intake`} />
        <Tile label="Scorecards" value={String(g.scorecards)} hint="Director Mastery Index v1.0 reviews" />
        <Tile label="Standing charges" value={`${usd(g.standing_usd_month, 0)}/mo`} hint={g.standing.map((s) => s.what).join(' · ')} />
        <Tile label="Untagged GPU sessions" value={String(g.untagged_sessions)} hint="Attributed by registry rules; new sessions carry [project=]" />
      </div>
      <Panel title="Projects" sub="Every build, one system: spend, approvals, CACS and scorecards per project">
        <ProjectsTable rows={d.projects} />
      </Panel>
      <Panel title="What got better" sub="Day by day: spend, takes, operator keep rate, approved seconds and lessons learned">
        <div className="table-wrap">
          <table className="t">
            <thead><tr><th>Day</th><th>GPU</th><th>APIs</th><th>Takes</th><th>Keep rate</th><th>Approved</th><th>Lessons</th></tr></thead>
            <tbody>
              {trend.map((t) => (
                <tr key={t.date}>
                  <td>{t.date}</td><td className="num">{usd(t.gpu_usd)}</td><td className="num">{t.other_usd ? usd(t.other_usd) : '-'}</td>
                  <td className="num">{t.clips || '-'}</td><td className="num">{pct(t.keep_rate)}</td>
                  <td className="num">{t.approved_s ? sec(t.approved_s) : '-'}</td><td className="num">{t.lessons || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Latest lessons" sub="Rules learned the hard way; every recipe change cites them">
        <ul className="dc-lessons">
          {d.lessons.slice(0, 8).map((l) => <li key={l.id}><code>{l.id}</code> <Chip kind="info">{l.area}</Chip> {l.rule}</li>)}
        </ul>
      </Panel>
    </>
  );
}

function ProjectDetail({ p, d, hideHeader }: { p: DCProject; d: DataCenterIntel; hideHeader?: boolean }) {
  const recipes = d.recipes.filter((r) => r.stats.projects.includes(p.slug));
  const sessions = d.sessions.filter((s) => s.project === p.slug);
  return (
    <>
      {hideHeader ? null : (
      <header className="studio-hero">
        <span className="v-eyebrow">{p.client} · {p.kind}</span>
        <h2>{p.title}</h2>
        <p className="soft"><Chip kind={STATUS_CHIP[p.status] ?? 'info'}>{p.status}</Chip> started {p.started ?? 'not yet'} · last activity {p.last_activity ?? '-'}</p>
      </header>
      )}
      <div className="grid g4">
        <Tile label="CACS" value={p.cacs == null ? 'n/a' : `${usd(p.cacs)}/s`} hint={p.approved_s ? `${sec(p.approved_s)} approved` : 'No approved seconds yet'} />
        <Tile label="All-in spend" value={usd(p.total_usd)} hint={`GPU ${usd(p.gpu_usd)} (${p.sessions} sessions, ${p.gpu_hours} h) + other ${usd(p.other_usd)}`} />
        <Tile label="Keep rate · first pass" value={`${pct(p.keep_rate)} · ${pct(p.first_pass_yield)}`} hint={`${p.judged}/${p.clips} takes judged`} />
        <Tile label="Budget" value={p.budget_cap_usd ? `${pct(p.budget_used)} used` : 'No cap set'} hint={p.budget_cap_usd ? `cap ${usd(p.budget_cap_usd)}` : 'Set budget_cap_usd in the registry'} />
      </div>
      <Panel title="Deliveries" sub="Approved finished pieces; the latest version of each piece counts toward CACS">
        {p.deliveries.length ? (
          <ul className="dc-lessons">{p.deliveries.map((x) => <li key={x.piece}><b>{x.piece} {x.version}</b> · {sec(x.approved_s)} · {x.date}</li>)}</ul>
        ) : <Empty title="Nothing approved yet">CACS starts when the operator approves a finished piece.</Empty>}
      </Panel>
      <Panel title="Scorecards" sub="Director Mastery Index v1.0; advisory, never offsets a failed gate">
        {p.scorecards.length ? (
          <ul className="dc-lessons">{p.scorecards.map((s) => <li key={s.file}><b>{s.piece} {s.version}</b> <Dmi s={s} /> <span className="soft">{s.reviewer}</span></li>)}</ul>
        ) : <Empty title="No scorecards yet">Sovi's reviews land here once scored.</Empty>}
      </Panel>
      <Panel title="Recipes used" sub="Measured on this project's takes">
        {recipes.length ? <RecipeCards rows={recipes} /> : <Empty title="No measured recipe runs yet" />}
      </Panel>
      <Panel title="Costs" sub="GPU sessions and other attributable costs (estimates are marked)">
        <ul className="dc-lessons">
          {sessions.map((s, i) => <li key={`s${i}`}>{s.date} · {s.gpu} · {s.hours} h · <b>{usd(s.usd)}</b></li>)}
          {p.costs.map((c, i) => <li key={`c${i}`}>{c.at.slice(0, 10)} · <b>{usd(c.usd)}</b> {c.est ? <Chip kind="pending">estimate</Chip> : null}{c.baseline ? <Chip kind="info">baseline</Chip> : null} {c.what}</li>)}
        </ul>
      </Panel>
    </>
  );
}

const HALL_STATUS: Record<string, string> = { intake: 'intake', scoping: 'intake', launched: 'active', production: 'active', delivered: 'done', paused: 'paused', archived: 'archived' };
function hallData(h: HallData, registry: MotionProject[]): HallData {
  const bySlug = new Map(h.projects.map((p) => [p.slug, p]));
  const projects: HallProject[] = h.projects.map((p) => {
    const r = registry.find((x) => x.slug === p.slug);
    return r ? { ...p, title: r.title, status: HALL_STATUS[r.status] ?? p.status, budget_cap_usd: r.budget_cap_usd ?? p.budget_cap_usd } : p;
  });
  for (const r of registry) if (!bySlug.has(r.slug)) projects.push({ slug: r.slug, title: r.title, kind: r.kind, status: HALL_STATUS[r.status] ?? 'intake', started: r.launched_at?.slice(0, 10) ?? null,
    budget_cap_usd: r.budget_cap_usd, sessions: 0, gpu_hours: 0, gpu_usd: 0, other_usd: 0, total_usd: 0, budget_used: 0, clips: 0, judged: 0, keep_rate: null, first_pass_yield: null,
    approved_s: 0, cacs: null, last_activity: r.updated_at.slice(0, 10), deliveries: [], gpu_classes: [], recipes: r.frame?.recipes ?? [], scorecards: [], scopes: [] });
  return { ...h, projects: projects.filter((p) => p.status !== 'archived') };
}

function RegistryHeader({ r }: { r: MotionProject }) {
  return (
    <header className="studio-hero">
      <span className="v-eyebrow">{KINDS[r.kind]}{r.client ? ` · ${r.client}` : ''} · {STATUS_LABEL[r.status]}</span>
      <h2>{r.title}</h2>
      {r.logline ? <p>{r.logline}</p> : null}
      <p className="soft">{r.runtime_s ? `${Math.round(r.runtime_s / 60)} min · ` : ''}{r.deadline ? `deadline ${r.deadline} · ` : ''}{r.budget_cap_usd ? `GPU cap $${Number(r.budget_cap_usd).toFixed(0)} · ` : ''}registered {r.created_at.slice(0, 10)}</p>
    </header>
  );
}

export default async function DataCenter({ searchParams }: { searchParams: Promise<{ tab?: string; project?: string }> }) {
  await requireStaff();
  const sp = await searchParams;
  const tab = (TABS.some((t) => t.key === sp.tab) ? sp.tab : 'intelligence') as Tab;
  const [d, registry] = await Promise.all([loadIntel(), listMotionProjects()]);
  const project = d?.projects.find((p) => p.slug === sp.project);
  const reg = registry.find((p) => p.slug === sp.project);
  const title = reg?.title ?? project?.title;
  const brain = (d?.projects ?? []).map((p) => ({ slug: p.slug, title: p.title, status: p.status, cacs: p.cacs, total_usd: p.total_usd }));
  return (
    <ConsoleShell title="Data Center" crumbs={[{ href: '/console', label: 'Enterprise' }, { href: '/console/datacenter', label: 'Data Center' }, ...(title ? [{ label: title }] : [])]}>
      <div className="dc-layout">
      <ProjectDrawer projects={registry} brain={brain} current={sp.project} tab={tab} />
      <div className="dc-main">
      {reg || project || tab === 'hall' ? null : (
      <header className="studio-hero">
        <span className="v-eyebrow">Genovus IT Data Center · production intelligence</span>
        <h2>Every build, measured</h2>
        <p>Director Mastery scorecards, cost per approved cinematic second and the recipe library, per project and across the studio.</p>
        {d ? <p className="soft">Published {d.generated_at} · CACS = all attributable cost ÷ approved finished seconds (failures, retries and idle included)</p> : null}
      </header>
      )}
      <TabBar tab={tab} project={sp.project} />
      {tab === 'hall' ? (
        d?.hall ? <HallTab data={hallData(d.hall, registry)} dataKey={`${d.generated_at}|${registry.map((r) => `${r.slug}:${r.status}:${r.updated_at}`).join(',')}`} project={sp.project ?? null} />
          : <Empty title="The Hall has no data yet">Run <code>python publish.py --upload</code> in genovus-studio-intel; the Hall reads the same private summary as the other tabs.</Empty>
      ) : reg ? (
        <>
          <RegistryHeader r={reg} />
          {d && project ? <ProjectDetail p={project} d={d} hideHeader /> : <Empty title="No builds measured yet">Its first GPU session, approval or scorecard reports here. Tag sessions with <code>{reg.frame.ledger_tag}</code>.</Empty>}
          <ProjectFrame p={reg} where="datacenter" />
        </>
      ) : !d ? (
        <Empty title="No intelligence published yet">
          Run <code>python publish.py --upload</code> in genovus-studio-intel to publish the latest scorecards, CACS and recipes.
        </Empty>
      ) : project ? (
        <ProjectDetail p={project} d={d} />
      ) : tab === 'intelligence' ? (
        <Intelligence d={d} />
      ) : tab === 'projects' ? (
        <Panel title="Projects" sub="Pick a project for its scorecards, deliveries, recipes and costs"><ProjectsTable rows={d.projects} /></Panel>
      ) : tab === 'recipes' ? (
        (['gold', 'production', 'candidate', 'retired'] as const).map((s) => {
          const rows = d.recipes.filter((r) => r.status === s);
          return rows.length ? <Panel key={s} title={`${s[0].toUpperCase()}${s.slice(1)} recipes`} sub={s === 'candidate' ? 'Installing or under benchmark; not for client finals yet' : 'Measured on real takes'}><RecipeCards rows={rows} /></Panel> : null;
        })
      ) : tab === 'scopes' ? (
        <Scopes d={d} />
      ) : tab === 'scorecards' ? (
        <Panel title="Scorecards" sub="Director Mastery Index v1.0 (D01–D08 over T01–T19). Null until every recipe is verified; human release review always decides.">
          {d.scorecards.length ? (
            <ul className="dc-lessons">{d.scorecards.map((s) => <li key={s.file}><b>{s.project} · {s.piece} {s.version}</b> <Dmi s={s} /> <span className="soft">{s.date} · {s.reviewer}</span></li>)}</ul>
          ) : <Empty title="No scorecards yet" />}
        </Panel>
      ) : (
        <Panel title="GPU session ledger" sub="Billing truth from the bridge, newest first; each session is tagged to a project">
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Date</th><th>Project</th><th>GPU</th><th>Hours</th><th>Cost</th></tr></thead>
              <tbody>{d.sessions.map((s, i) => <tr key={i}><td>{s.date}</td><td>{s.project}</td><td>{s.gpu}</td><td className="num">{s.hours}</td><td className="num">{usd(s.usd)}</td></tr>)}</tbody>
            </table>
          </div>
        </Panel>
      )}
      </div>
      </div>
    </ConsoleShell>
  );
}
