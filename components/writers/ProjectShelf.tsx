// The writer's project shelf: one card per script, each treated as a production being prepared. Title, format,
// status with its five steps (Received -> Reading the script -> Casting -> Table read -> Room ready), version and
// last update. A card opens its room only after the team releases it; before that it reads "In production".
import Link from 'next/link';
import { FORMAT_LABEL, JOB_LABEL, type WriterProjectView } from '@/lib/writers-accounts';
import { formatET } from '@/lib/writers-handlers';


export function StepTrack({ steps, id }: { steps: WriterProjectView['steps']; id: string }) {
  const cur = steps.find((s) => s.state === 'current');
  return (
    <>
    <ol className="wr-track" aria-label="Production steps" aria-describedby={`${id}-now`}>
      {steps.map((s) => (
        <li key={s.id} className={s.state} aria-current={s.state === 'current' ? 'step' : undefined}>
          <span className="pip" aria-hidden="true" />
          <span className="lbl">{s.label}</span>
          <span className="sr-only">{s.state === 'done' ? ' (done)' : s.state === 'current' ? ' (in progress)' : ' (to come)'}</span>
        </li>
      ))}
    </ol>
    <span id={`${id}-now`} hidden>{cur ? `Now: ${cur.label}` : 'All steps complete'}</span>
    </>
  );
}

export function ProjectCard({ p, job, cover = null, team = false, asks = 0 }: { asks?: number; p: WriterProjectView; job: string | null; cover?: string | null; /** staff may open a room before its release */ team?: boolean }) {
  const id = `wr-p-${p.projectId}`;
  const updated = formatET(Date.parse(p.updatedAt));
  const body = (
    <>
      {cover ? <img className="wr-proj-art" src={cover} alt="" loading="lazy" /> : null}
      <div className="wr-proj-top">
        <span className="wr-tier">{FORMAT_LABEL[p.format]}</span>
        {p.released ? <span className="wr-badge ready">Room open</span> : <span className="wr-badge">In production</span>}
      </div>
      <h3 id={`${id}-t`}>{p.title}</h3>
      {asks ? <span><span className="wr-badge ask">{asks} {asks === 1 ? 'question' : 'questions'} for you</span></span> : null}
      <StepTrack steps={p.steps} id={id} />
      <dl className="wr-proj-meta">
        <div><dt>Version</dt><dd>v{p.version}</dd></div>
        <div><dt>Last update</dt><dd>{updated}</dd></div>
        {!p.released && job ? <div className="wide"><dt>Status</dt><dd>{(JOB_LABEL as Record<string, string>)[job] ?? 'In production'}</dd></div> : null}
      </dl>
      {p.released || (team && p.roomId) ? <span className="wr-proj-cta">Open the room <span aria-hidden="true">→</span></span> : null}
    </>
  );
  return (p.released || team) && p.roomId ? (
    <Link href={`/writers/${p.roomId}`} className="wr-proj open" aria-labelledby={`${id}-t`} aria-describedby={`${id}-now`}>{body}</Link>
  ) : (
    <article className="wr-proj" aria-labelledby={`${id}-t`}>{body}</article>
  );
}

export function PlanMeter({ used, quota, label }: { used: number; quota: number; label: string }) {
  return (
    <div className="wr-plan" role="group" aria-label={`${label}: ${used} of ${quota} submissions used`}>
      <span className="wr-plan-name">{label}</span>
      <span className="wr-plan-slots" aria-hidden="true">
        {Array.from({ length: quota }, (_, k) => <span key={k} className={k < used ? 'on' : ''} />)}
      </span>
      <span className="wr-plan-count">{used} of {quota} submissions</span>
    </div>
  );
}
