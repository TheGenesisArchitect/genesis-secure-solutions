// A Genovus Motion commission, start to finish, in one place: the brief and format, where the project is on the
// stage track, the approval gates, the bible plates, the teaser cut, the episode shot board, the engines and the
// measured GPU ledger behind the quote. Staff only; the art streams from private storage.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ConsoleShell } from '@/components/ConsoleShell';
import { Panel, Chip, Tile, money } from '@/components/ui';
import { requireStaff } from '@/lib/session';
import { getCommission, gpuCost } from '@/lib/commissions';
import { listMotionProjects, KINDS, STATUS_LABEL } from '@/lib/motion-projects';
import { ProjectFrame } from '@/components/motion/ProjectFrame';

export const dynamic = 'force-dynamic';

const STAGE_CHIP: Record<string, string> = { done: 'done', in_progress: 'info', next: 'pending' };
const STAGE_WORD: Record<string, string> = { done: 'Done', in_progress: 'In production', next: 'Next' };
const mmss = (s: number | null) => (s == null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug; const c = getCommission(slug);
  const r = c ? null : (await listMotionProjects()).find((p) => p.slug === slug);
  return { title: c ? `${c.title} · Studio` : r ? `${r.title} · Studio` : 'Project · Studio' };
}

export default async function CommissionPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireStaff();
  const slug = (await params).slug;
  const c = getCommission(slug);
  if (!c) {
    const r = (await listMotionProjects()).find((p) => p.slug === slug);
    if (!r) notFound();
    return (
      <ConsoleShell title={r.title} crumbs={[{ href: '/console', label: 'Enterprise' }, { href: '/console/studio', label: 'Studio' }, { label: 'Projects' }, { label: r.title }]}>
        <header className="studio-hero">
          <span className="v-eyebrow">Genovus Motion · {KINDS[r.kind]}{r.client ? ` · ${r.client}` : ''} · {STATUS_LABEL[r.status]}</span>
          <h2>{r.title}</h2>
          {r.logline ? <p>{r.logline}</p> : null}
          <p className="soft">{r.runtime_s ? `${Math.round(r.runtime_s / 60)} min · ` : ''}{r.deadline ? `deadline ${r.deadline} · ` : ''}<Link href={`/console/datacenter?tab=projects&project=${r.slug}`}>Cost, scorecards and capacity in the Data Center</Link></p>
        </header>
        <ProjectFrame p={r} where="motion" />
      </ConsoleShell>
    );
  }
  const media = (f: string) => `/api/studio/commission-media/${c.slug}/${f}`;
  const cost = gpuCost(c);
  const done = c.stages.filter((s) => s.status === 'done').length;
  const gatesOk = c.gates.filter((g) => g.status === 'approved').length;
  const shotsDone = c.shots.filter((s) => s.status !== 'planned').length;
  return (
    <ConsoleShell title={c.title} crumbs={[{ href: '/console', label: 'Enterprise' }, { href: '/console/studio', label: 'Studio' }, { label: 'Commissions' }, { label: c.title }]}>
      <header className="studio-hero">
        <span className="v-eyebrow">{c.studio} · {c.client}</span>
        <h2>{c.title}</h2>
        <p>{c.logline}</p>
        <p className="soft">{c.format.aspect} · {c.format.resolution} · {c.format.fps} fps · episode {mmss(c.format.episode_runtime_s)} · teaser {c.format.teaser_runtime_s} s</p>
      </header>

      <div className="grid g4">
        <Tile label="Stages complete" value={`${done} / ${c.stages.length}`} hint={c.stages.find((s) => s.status === 'in_progress')?.label ?? 'All done'} />
        <Tile label="Approval gates" value={`${gatesOk} / ${c.gates.length}`} hint="G1 identity signed" />
        <Tile label="Episode shots in work" value={`${shotsDone} / ${c.shots.length}`} hint="Keyframes, then motion" />
        <Tile label="GPU cost to date" value={money(Math.round(cost.usd * 100))} hint={`${cost.sessions} sessions · ${cost.hours.toFixed(1)} GPU-hours`} />
      </div>

      {c.pieces ? (
        <Panel title="Pieces" sub="What this commission delivers, piece by piece">
          <div className="grid" style={{ gap: 6 }}>
            {c.pieces.map((p) => (
              <div key={p.key} className="row" style={{ gap: 10, alignItems: 'center' }}>
                <Chip kind={p.status === 'delivered' ? 'done' : p.status === 'planned' ? 'pending' : 'info'}>{p.status}{p.version ? ` ${p.version}` : ''}</Chip>
                <b>{p.title}</b>
                <span className="soft">{p.runtime_s ? `${mmss(p.runtime_s)} · ` : ''}{p.note}</span>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      <Panel title="Where the project is" sub="The turnkey track every commission follows">
        <ol className="commission-track">
          {c.stages.map((s) => (
            <li key={s.key} data-status={s.status}>
              <Chip kind={STAGE_CHIP[s.status]}>{STAGE_WORD[s.status]}</Chip>
              <b>{s.label}</b>
              <span className="soft">{s.note}</span>
            </li>
          ))}
        </ol>
      </Panel>

      <Panel title="Teaser" sub={`${c.teaser.length} shots · ${c.format.teaser_runtime_s} s · original score`}>
        <video className="commission-video" src={media(`teaser/${c.media.teaser}`)} poster={media('teaser/poster.jpg')} controls playsInline preload="metadata" />
        <div className="commission-strip">
          {c.teaser.map((t) => (
            <figure key={t.id}>
              <img src={media(`teaser/keys/${t.id}.jpg`)} alt={`${t.id}: ${t.beat}`} loading="lazy" />
              <figcaption><b>{t.id}</b> {t.beat}</figcaption>
            </figure>
          ))}
        </div>
      </Panel>

      <Panel title="Character bible" sub="Master Bible v2.0 · every image is a registered asset with its recipe">
        <div className="commission-plates">
          {c.media.plates.map((p) => (
            <a key={p} href={media(`plates/${p}.jpg`)} target="_blank" rel="noreferrer"><img src={media(`plates/${p}.jpg`)} alt={`Bible plate ${p.replace('_', ' ')}`} loading="lazy" /></a>
          ))}
        </div>
      </Panel>

      <Panel title="Motion probes" sub="Consistency tests on the locked characters before episode production">
        <div className="commission-strip">
          {c.media.probes.map((p) => (
            <figure key={p}><video src={media(`motion/${p}.mp4`)} controls muted loop playsInline preload="metadata" /><figcaption>{p.replace(/_/g, ' ')}</figcaption></figure>
          ))}
        </div>
      </Panel>

      <Panel title="Approval gates" sub="Nothing moves to the next gate without a signature">
        <div className="grid" style={{ gap: 6 }}>
          {c.gates.map((g) => (
            <div key={g.g} className="row" style={{ gap: 10, alignItems: 'center' }}>
              <Chip kind={g.status === 'approved' ? 'done' : 'pending'}>{g.g}</Chip>
              <span>{g.label}</span>
              <span className="soft">{g.status === 'approved' ? `Approved ${g.date}` : 'Open'}</span>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Episode 01 shot board" sub={`${c.shots.length} shots · ${mmss(c.format.episode_runtime_s)}`}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Shot</th><th>Time</th><th>Picture</th><th>Line</th><th>Status</th></tr></thead>
            <tbody>
              {c.shots.map((s) => (
                <tr key={s.id}>
                  <td><b>{s.id.replace('E01-', '')}</b>{s.benchmark ? <> <Chip kind="info">Bench {s.benchmark}</Chip></> : null}</td>
                  <td className="soft">{mmss(s.in)}–{mmss(s.out)}</td>
                  <td>{s.visual}</td>
                  <td className="soft">{s.line}</td>
                  <td><Chip kind={s.status === 'planned' ? 'pending' : 'info'}>{s.status}</Chip></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {c.folder ? (
        <Panel title="Project folder" sub={`${c.folder.volume} · ${c.folder.path}`}>
          <table className="table"><tbody>{c.folder.tree.map((f) => <tr key={f.dir}><td><code>{f.dir}/</code></td><td className="soft">{f.holds}</td></tr>)}</tbody></table>
          <p className="soft" style={{ margin: 0 }}>Standard {c.folder.standard}: every commission gets this layout, so new episodes, edits and versions slot straight in.</p>
        </Panel>
      ) : null}

      <div className="grid g2">
        <Panel title="Engines" sub="Open, commercially licensed, run on our own GPU bridge">
          <ul className="bible-list">{c.engines.map((e) => <li key={e.name}><b>{e.name}</b>: {e.use} <span className="soft">({e.license})</span></li>)}</ul>
        </Panel>
        <Panel title="GPU ledger" sub="Measured cost behind the cost-plus quote">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Date</th><th>GPU</th><th>Hours</th><th>Cost</th></tr></thead>
              <tbody>{c.ledger.map((l, i) => <tr key={i}><td>{l.date}</td><td>{l.gpu.replace('NVIDIA ', '')}</td><td>{l.hours.toFixed(2)}</td><td>{money(Math.round(l.usd * 100))}</td></tr>)}</tbody>
            </table>
          </div>
        </Panel>
      </div>
      <p className="soft" style={{ margin: 0 }}>{c.privacy} <Link href="/console/studio">Back to Studio</Link></p>
    </ConsoleShell>
  );
}
