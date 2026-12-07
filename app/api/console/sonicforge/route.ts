// Sonic Forge snapshot (Score Map + audition library) for the Sound Suite room. Staff only. `?view=present` strips the
// turning-point lines so a shared screen shows places, music and briefs but no dialogue.
import { NextResponse } from 'next/server';
import { get } from '@vercel/blob';
import { getViewer } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401 });
  try {
    const res = await get('missioncontrol/sonicforge.json', { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) throw new Error('missing');
    const doc = JSON.parse(await new Response(res.stream).text());
    if (new URL(req.url).searchParams.get('view') === 'present') {
      for (const s of doc.map?.sections ?? []) delete s.turning_points;
      delete doc.budget;
    }
    return NextResponse.json(doc, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'no snapshot yet' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}
