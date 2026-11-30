// A registry project's frame, the same in the Data Center and in Genovus Motion: stage track with progress checks,
// release gates, every service the project was framed for, and its life-cycle actions (launch, advance, pause, archive).
import Link from 'next/link';
import { ActionForm } from '@/components/ActionForm';
import { Panel, Chip } from '@/components/ui';
import { motionProgress, motionSetStatus } from '@/lib/actions';
import { progressOf, STATUS_LABEL, NEXT_STATUS, KINDS, type MotionProject } from '@/lib/motion-projects';

const STAGE_CHIP: Record<string, string> = { done: 'done', in_progress: 'info', next: 'pending' };
const STAGE_WORD: Record<string, string> = { done: 'Done', in_progress: 'In work', next: 'Next' };
const NEXT_STAGE: Record<string, [string, string]> = { next: ['in_progress', 'Start'], in_progress: ['done', 'Mark done'], done: ['in_progress', 'Reopen'] };

export function StatusActions({ p, compact }: { p: MotionProject; compact?: boolean }) {
  const next = NEXT_STATUS[p.status];
  const btn = (status: string, label: string, kind = 'btn') => (
    <ActionForm action={motionSetStatus} key={status}>
      <input type="hidden" name="slug" value={p.slug} /><input type="hidden" name="status" value={status} />
      <button className={`${kind}${compact ? ' small' : ''}`} type="submit">{label}</button>
    </ActionForm>
  );
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      {next ? btn(next, next === 'launched' ? 'Launch to Genovus Motion' : `Move to ${STATUS_LABEL[next]}`, 'btn primary') : null}
      {p.status === 'paused' || p.status === 'archived' ? btn(p.launched_at ? 'production' : 'intake', 'Restore') : null}
      {p.status !== 'paused' && p.status !== 'archived' && p.status !== 'delivered' ? btn('paused', 'Pause') : null}
      {p.status !== 'archived' ? btn('archived', 'Archive') : null}
    </div>
  );
}

export function ProjectFrame({ p, where }: { p: MotionProject; where: 'datacenter' | 'motion' }) {
  const pr = progressOf(p);
  return (
    <>
      <Panel title="Where the project is" sub={`${p.frame.standard} · ${pr.done} of ${pr.total} stages done · gates ${pr.gates}/${pr.gatesTotal}`} actions={<StatusActions p={p} />}>
        <div className="mp-bar" aria-label={`${Math.round(pr.pct * 100)}% of stages done`}><i style={{ width: `${Math.round(pr.pct * 100)}%` }} /></div>
        <ol className="commission-track">
          {p.frame.stages.map((s) => {
            const v = p.progress[s.key] ?? 'next'; const [to, label] = NEXT_STAGE[v] ?? NEXT_STAGE.next;
            return (
              <li key={s.key} data-status={v === 'in_progress' ? 'in_progress' : v}>
                <Chip kind={STAGE_CHIP[v] ?? 'pending'}>{STAGE_WORD[v] ?? 'Next'}</Chip>
                <b>{s.label}</b>
                <span className="soft">{s.holds}</span>
                <ActionForm action={motionProgress} className="mp-inline">
                  <input type="hidden" name="slug" value={p.slug} /><input type="hidden" name="key" value={s.key} /><input type="hidden" name="value" value={to} />
                  <button className="btn small" type="submit">{label}</button>
                </ActionForm>
              </li>
            );
          })}
        </ol>
      </Panel>
      <Panel title="Release gates" sub="G0–G5; a score never offsets a failed gate">
        <div className="mp-gates">
          {p.frame.gates.map((g) => {
            const ok = p.progress[g.g] === 'approved';
            return (
              <ActionForm action={motionProgress} key={g.g} className={`mp-gate${ok ? ' ok' : ''}`}>
                <input type="hidden" name="slug" value={p.slug} /><input type="hidden" name="key" value={g.g} /><input type="hidden" name="value" value={ok ? 'open' : 'approved'} />
                <b>{g.g}</b><span>{g.label}</span>
                <button className="btn small" type="submit">{ok ? 'Reopen' : 'Approve'}</button>
              </ActionForm>
            );
          })}
        </div>
      </Panel>
      <Panel title="Framed across the ecosystem" sub="Filled in when the project was created, so every service that will touch it already knows it">
        <ul className="mp-services">
          {p.frame.services.map((s) => (
            <li key={s.key}>
              <b>{s.href && !(where === 'datacenter' && s.key === 'datacenter') && !(where === 'motion' && s.key === 'motion') ? <Link href={s.href}>{s.name}</Link> : s.name}</b>
              <span className="soft">{s.key === 'motion' && !['launched', 'production', 'delivered'].includes(p.status) ? 'Workspace ready; listed in Genovus Motion when launched' : s.prepared}</span>
            </li>
          ))}
          <li><b>Ledger tag</b><code>{p.frame.ledger_tag}</code></li>
          <li><b>Starter recipes</b><span className="soft">{p.frame.recipes.length ? p.frame.recipes.join(' · ') : 'chosen by the benchmark'}</span></li>
          <li><b>Delivery spec</b><span className="soft">{p.frame.delivery}</span></li>
        </ul>
        <p className="soft">{KINDS[p.kind]} · created from {p.created_from === 'motion' ? 'Genovus Motion' : p.created_from === 'import' ? 'the studio brain' : 'the Data Center'} {p.created_at.slice(0, 10)}</p>
      </Panel>
    </>
  );
}
