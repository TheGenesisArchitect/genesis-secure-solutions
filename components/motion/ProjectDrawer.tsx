// The Data Center's left wall drawer: every Genovus Motion project in one place. Add, organize (up/down), launch,
// archive and progress-check projects; projects the studio brain already tracks but the registry does not yet hold can
// be added in one click, so the whole ecosystem works from one list.
import Link from 'next/link';
import { ActionForm } from '@/components/ActionForm';
import { Chip } from '@/components/ui';
import { motionCreate, motionMove } from '@/lib/actions';
import { progressOf, STATUS_LABEL, type MotionProject } from '@/lib/motion-projects';
import { NewProjectForm } from './NewProjectForm';

const CHIP: Record<string, string> = { intake: 'pending', scoping: 'pending', launched: 'info', production: 'info', delivered: 'done', paused: 'pending', archived: 'pending' };
const GUESS: Record<string, string> = { 'messy-king': 'series', 'mesiah-zion': 'series', 'clutch-doodle': 'trailer', 'public-appeal': 'feature-post', 'digital-actor': 'rnd', 'broadway-musical': 'musical', 'sundance-short': 'short', bench: 'rnd' };

export type BrainProject = { slug: string; title: string; status: string; cacs: number | null; total_usd: number };

export function ProjectDrawer({ projects, brain, current, tab }: { projects: MotionProject[]; brain: BrainProject[]; current?: string; tab?: string }) {
  const view = tab === 'hall' ? 'hall' : 'projects';
  const live = projects.filter((p) => p.status !== 'archived'), archived = projects.filter((p) => p.status === 'archived');
  const unregistered = brain.filter((b) => !projects.some((p) => p.slug === b.slug));
  const cacs = new Map(brain.map((b) => [b.slug, b]));
  const item = (p: MotionProject, i: number, list: MotionProject[]) => {
    const pr = progressOf(p), b = cacs.get(p.slug);
    return (
      <li key={p.slug} className={`mp-item${current === p.slug ? ' on' : ''}`}>
        <Link href={`/console/datacenter?tab=${view}&project=${p.slug}`} className="mp-link" scroll={false}>
          <span className="mp-title">{p.title}</span>
          <span className="mp-meta"><Chip kind={CHIP[p.status]}>{STATUS_LABEL[p.status]}</Chip><span className="soft">{pr.current}</span></span>
          <span className="mp-bar" aria-label={`${pr.done} of ${pr.total} stages done`}><i style={{ width: `${Math.round(pr.pct * 100)}%` }} /></span>
          <span className="soft mp-nums">{pr.done}/{pr.total} stages · gates {pr.gates}/{pr.gatesTotal}{b?.cacs != null ? ` · $${b.cacs.toFixed(2)}/s` : ''}</span>
        </Link>
        {p.status !== 'archived' ? (
          <span className="mp-move">
            {(['up', 'down'] as const).map((dir) => (
              <ActionForm action={motionMove} key={dir}>
                <input type="hidden" name="slug" value={p.slug} /><input type="hidden" name="dir" value={dir} />
                <button type="submit" className="mp-arrow" aria-label={`Move ${p.title} ${dir}`} disabled={dir === 'up' ? i === 0 : i === list.length - 1}>{dir === 'up' ? '▲' : '▼'}</button>
              </ActionForm>
            ))}
          </span>
        ) : null}
      </li>
    );
  };
  return (
    <aside className="mp-drawer" aria-label="Projects">
      <header><b>Projects</b><span className="soft">{live.length} active · {archived.length} archived</span></header>
      <details className="mp-new">
        <summary className="btn primary small">+ New project</summary>
        <NewProjectForm from="datacenter" />
      </details>
      {live.length ? <ul className="mp-list">{live.map(item)}</ul> : <p className="soft">No registered projects yet. Create one, or add the ones the studio brain already tracks below.</p>}
      {unregistered.length ? (
        <details className="mp-group" open={!projects.length}>
          <summary>Known to the studio brain · {unregistered.length}</summary>
          <ul className="mp-list">
            {unregistered.map((b) => (
              <li key={b.slug} className="mp-item ghost">
                <Link href={`/console/datacenter?tab=${view}&project=${b.slug}`} className="mp-link" scroll={false}><span className="mp-title">{b.title}</span><span className="soft">{b.status} · ${b.total_usd.toFixed(2)}</span></Link>
                <ActionForm action={motionCreate}>
                  <input type="hidden" name="from" value="import" /><input type="hidden" name="slug" value={b.slug} />
                  <input type="hidden" name="title" value={b.title} /><input type="hidden" name="kind" value={GUESS[b.slug] ?? 'animation'} />
                  <button className="btn small" type="submit">Add</button>
                </ActionForm>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {archived.length ? (
        <details className="mp-group">
          <summary>Archived · {archived.length}</summary>
          <ul className="mp-list">{archived.map(item)}</ul>
        </details>
      ) : null}
    </aside>
  );
}
