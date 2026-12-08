// Sonic Forge snapshot (Score Map + audition library) for the Sound Suite room. Staff only.
// `?view=present` returns NOTHING about the film: the Sound Suite is built around one client's film, so in presentation
// mode the room shows only a privacy notice (SonicForge.tsx). Fail closed instead of stripping fields one by one
// (the old strip left character-named motifs in the response; ARCH_GAP_AUDIT v1.0 item 11).
import { NextResponse } from 'next/server';
import { get } from '@vercel/blob';
import { getViewer } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401 });
  if (new URL(req.url).searchParams.get('view') === 'present') return NextResponse.json({ mode: 'presentation', withheld: true }, { headers: { 'cache-control': 'no-store' } });
  try {
    const res = await get('missioncontrol/sonicforge.json', { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) throw new Error('missing');
    const doc = JSON.parse(await new Response(res.stream).text());
    return NextResponse.json(doc, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'no snapshot yet' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}
