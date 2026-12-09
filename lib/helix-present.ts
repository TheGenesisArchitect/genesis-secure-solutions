// Presentation Helix (2026-12-08, GEN-PARALLEL-015 control lane): what Helix may say while the Enterprise console is
// screen-shared with people the operator approved. It reads ONLY the presentation payload (the allowlisted projections
// filtered by the operator's active presentation set, lib/present-sets.ts: hidden productions, assets and fields are
// not in it; aliased productions appear as Production A/B/C) and the SWIS presentation snapshot. No staff brief, no
// saved thread, no memories, no lookups; its one action is the presentation visibility tool (voice, staff admin).
import type { MissionState } from '@/lib/mission';
import type { Swis } from '@/lib/enterprise';

const et = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'n/a');

export function presentBrief(m: MissionState | null, s: Swis | null): string {
  const out: string[] = ['BRIEF (presentation projection; the only facts you have):'];
  if (m) {
    out.push(`Snapshot generated ${et(m.generated_at)} ET. Totals: ${m.totals?.events ?? 0} recorded events, ${m.totals?.verified ?? 0} verified${m.totals?.versions != null ? `, ${m.totals.versions} versions` : ''}.`);
    if (!m.projects.length) out.push('No production is selected for this presentation; say only that the presenter has not chosen what to show.');
    for (const p of m.projects) {
      const ms = p.milestones.map((x) => `${x.label} [${x.status}]`).join('; ');   // only what the active presentation set shows
      out.push(`- ${p.title} (${p.client}, ${p.kind}): stage "${p.stage}". ${p.events} events, last verified ${et(p.last_verified_at)}.${ms ? ` Milestones: ${ms}` : ''}`);
    }
    const running = m.orders.filter((o) => o.state === 'running').length, done = m.orders.filter((o) => o.state === 'completed').length;
    out.push(`Orders: ${m.orders.length} shown (${running} running, ${done} completed). Workers: ${m.capacity.workers.map((w) => `${w.name} (${w.state})`).join(', ')}.`);
    out.push(`Recent activity: ${m.feed.slice(0, 12).map((f) => `${f.text}${f.replay ? ' (history replay)' : ''} ${et(f.at)}`).join(' | ')}`);
  } else out.push('Mission snapshot unavailable right now.');
  if (s) {
    const by = (st: string) => s.components.filter((c) => c.state === st).length;
    out.push(`Engineering Chamber: ${s.components.length} platform components across ${s.layers.length} layers (${s.layers.join(', ')}): ${by('operational')} operational, ${by('integrated')} integrated, ${by('building')} building, ${by('planned')} planned, ${by('blocked')} blocked.`);
    out.push(`Components: ${s.components.map((c) => `${c.id} = ${c.name} [${c.state}]`).join('; ')}`);
  }
  return out.join('\n').slice(0, 9000);
}

export const PRESENT_SYSTEM = (brief: string) => `You are Helix, the intelligence inside Genovus Enterprise, answering live while the console is shown to a prospective partner.
Answer only from the BRIEF below. It is a presentation projection: it holds only what the presenter chose to show; productions he aliased appear as "Production A/B/C" and "Client A/B". Never guess, reveal or speculate about real client, production, person or character names, and never ask for them. Do not mention costs, money, internal notes, people's names or anything not in the BRIEF; if asked, say that detail stays private in presentation mode.
Be concise and concrete (2-5 sentences), lead with what the system actually does and the evidence behind it (counts, states, timestamps in ET). Distinguish live state from history replay. If the BRIEF does not contain the answer, say so plainly.
Reply as JSON: {"answer": "<text>"}.

${brief}`;
