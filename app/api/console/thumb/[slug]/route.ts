// Production thumbnails for the Mission Control catalog. Staff only, read from the private Blob store
// (missioncontrol/thumbs/<slug>.jpg, uploaded outside this public repository); client artwork never lives in public/.
// Presentation mode never calls this route: it renders a generated cover instead. A missing image answers 404 and the
// card falls back to the generated cover.
import { get } from '@vercel/blob';
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { missionConfigured } from '@/lib/mission';

export const dynamic = 'force-dynamic';
const SLUG = /^[a-z0-9-]{1,40}$/;

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401, headers: { 'cache-control': 'no-store' } });
  const { slug } = await ctx.params;
  if (!SLUG.test(slug)) return NextResponse.json({ error: 'not found' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  if (!missionConfigured()) return NextResponse.json({ error: 'not found' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  try {
    const res = await get(`missioncontrol/thumbs/${slug}.jpg`, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return NextResponse.json({ error: 'not found' }, { status: 404, headers: { 'cache-control': 'no-store' } });
    return new Response(res.stream, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' } });
  } catch {
    return NextResponse.json({ error: 'not found' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  }
}
