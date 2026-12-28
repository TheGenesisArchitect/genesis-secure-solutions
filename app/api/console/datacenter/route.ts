// Data Center snapshot for the Enterprise console's Data Center room: the 3D Hall (published summary merged with the
// live project registry) and the headline execution figures. Staff only. Operator decision 2026-12-11: the room shows
// the same figures while presenting (costs included), so there is no separate presentation view.
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { loadIntel, hallData, hallNodes } from '@/lib/datacenter';
import { loadMission } from '@/lib/mission';
import { listMotionProjects } from '@/lib/motion-projects';
import { withLiveNodes } from '@/lib/nodes-live';

export const dynamic = 'force-dynamic';

export async function GET() {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401 });
  const [d, registry, mission] = await Promise.all([loadIntel(), listMotionProjects(), loadMission('staff').then(withLiveNodes).catch(() => null)]);
  if (!d) return NextResponse.json({ error: 'Nothing published yet: run genovus-studio-intel/publish.py' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  const g = d.global;
  const hall = d.hall ? hallData(d.hall, registry) : null;
  return NextResponse.json({
    generated_at: d.generated_at,
    hallKey: hall ? `${d.generated_at}|${registry.map((r) => `${r.slug}:${r.status}:${r.updated_at}`).join(',')}` : null,
    hall,
    nodes: hallNodes(mission),
    global: {
      cacs: g.cacs, total_usd: g.total_usd, gpu_usd: g.gpu_usd, other_usd: g.other_usd, approved_s: g.approved_s, sessions: g.sessions, gpu_hours: g.gpu_hours,
      keep_rate: g.keep_rate, first_pass_yield: g.first_pass_yield, judged: g.judged, clips: g.clips, recipes: g.recipes, lessons: g.lessons,
      projects_active: g.projects_active, projects_intake: g.projects_intake, scorecards: g.scorecards, standing_usd_month: g.standing_usd_month,
    },
  }, { headers: { 'cache-control': 'no-store' } });
}
