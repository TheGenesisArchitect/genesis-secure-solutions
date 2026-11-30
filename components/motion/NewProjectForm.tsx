// New project, from the Data Center or Genovus Motion. The server frames it everywhere it will need service.
import { ActionForm } from '@/components/ActionForm';
import { motionCreate } from '@/lib/actions';
import { KINDS } from '@/lib/motion-projects';

export function NewProjectForm({ from, preset }: { from: 'datacenter' | 'motion' | 'import'; preset?: { title?: string; slug?: string; kind?: string } }) {
  const id = (k: string) => `np-${from}-${k}`;
  return (
    <ActionForm action={motionCreate} resetOnOk className="mp-form">
      <input type="hidden" name="from" value={from} />
      {preset?.slug ? <input type="hidden" name="slug" value={preset.slug} /> : null}
      <label htmlFor={id('title')}>Title</label>
      <input id={id('title')} name="title" required minLength={2} maxLength={120} defaultValue={preset?.title} placeholder="e.g. Sundance short: working title" />
      <label htmlFor={id('kind')}>Type</label>
      <select id={id('kind')} name="kind" defaultValue={preset?.kind ?? 'animation'}>
        {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <label htmlFor={id('client')}>Client</label>
      <input id={id('client')} name="client" maxLength={120} placeholder="Who it is for (stays private)" />
      <div className="mp-form-row">
        <span><label htmlFor={id('runtime')}>Runtime (min)</label><input id={id('runtime')} name="runtime_min" inputMode="decimal" placeholder="12" /></span>
        <span><label htmlFor={id('deadline')}>Deadline</label><input id={id('deadline')} name="deadline" type="date" /></span>
        <span><label htmlFor={id('budget')}>GPU cap ($)</label><input id={id('budget')} name="budget" inputMode="decimal" placeholder="150" /></span>
      </div>
      <label htmlFor={id('logline')}>Logline</label>
      <textarea id={id('logline')} name="logline" rows={2} maxLength={600} placeholder="One or two sentences" />
      <button className="btn primary" type="submit">{from === 'motion' ? 'Create and launch' : 'Create project'}</button>
      <p className="soft">Frames it for the Data Center, Genovus Motion, the vault, Sovi's bridge, the scope and the review bay.</p>
    </ActionForm>
  );
}
