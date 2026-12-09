// Presentation Helix: POST { question, room?, selected? } from Genovus staff while the Enterprise console is in
// presentation mode. Answers ONLY from the presentation projections (lib/helix-present.ts): no staff brief, no saved
// thread or history, no memories, no lookups or actions, and nothing is saved. Room/selection give it context.
import { getViewer } from '@/lib/session';
import { askHelix } from '@/lib/helix-agency';
import { loadMission } from '@/lib/mission';
import { presentPayload } from '@/lib/present-apply';
import { loadSwis } from '@/lib/enterprise';
import { PRESENT_SYSTEM, presentBrief } from '@/lib/helix-present';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: Request) {
  const viewer = await getViewer().catch(() => null);
  if (!viewer?.staff) return Response.json({ error: 'Enterprise Helix is for the Genovus team.' }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { question?: string; room?: string; selected?: string };
  const question = String(b.question ?? '').trim().slice(0, 600);
  if (!question) return Response.json({ error: 'Ask Helix something.' }, { status: 400 });
  const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/[^\w .·:/()+-]/g, '').slice(0, 120) : '');
  const room = clean(b.room), selected = clean(b.selected);
  try {
    const [raw, s] = await Promise.all([loadMission('present'), loadSwis('present')]);
    const m = raw ? (await presentPayload(raw, viewer.userId)).data : null;   // the same set-filtered projection the screen shows
    const context = [room && `the ${room} room`, selected && `selected: ${selected}`].filter(Boolean).join('; ') || undefined;
    const r = await askHelix(presentBrief(m, s), [], question, context, PRESENT_SYSTEM);
    return Response.json({ answer: r.answer }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    console.error(`[helix-present] ${e instanceof Error ? e.message : e}`);
    return Response.json({ error: 'Helix couldn’t answer just now.' }, { status: 502 });
  }
}
