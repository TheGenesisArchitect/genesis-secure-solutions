// A Sonic Forge audition take, streamed to Genovus staff from private Blob (never public; client rooms get only what
// the operator releases). GET ?id=ES02A
import { get } from '@vercel/blob';
import { getViewer } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const v = await getViewer();
  if (!v?.staff) return new Response('staff only', { status: 401 });
  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!/^[A-Z0-9]{3,8}$/.test(id)) return new Response('bad id', { status: 400 });
  const res = await get(`missioncontrol/sonicforge/audio/${id}.mp3`, { access: 'private', useCache: false }).catch(() => null);
  if (!res || res.statusCode !== 200 || !res.stream) return new Response('not found', { status: 404 });
  return new Response(res.stream, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=3600' } });
}
