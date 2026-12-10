// A Sonic Forge audition take, streamed to Genovus staff from private Blob (never public; client rooms get only what
// the operator releases). GET ?id=ES02A. HTTP Range is passed through so the Sound Suite transport can seek.
import { get } from '@vercel/blob';
import { getViewer } from '@/lib/session';
import { cleanRange } from '@/lib/sound-listen';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const v = await getViewer();
  if (!v?.staff) return new Response('staff only', { status: 401 });
  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!/^[A-Z0-9]{3,8}$/.test(id)) return new Response('bad id', { status: 400 });
  const range = cleanRange(req.headers.get('range'));
  const res = await get(`missioncontrol/sonicforge/audio/${id}.mp3`, { access: 'private', useCache: false, ...(range ? { headers: { range } } : {}) }).catch(() => null);
  if (!res || res.statusCode !== 200 || !res.stream) return new Response('not found', { status: 404 });
  const partial = Boolean(range && res.headers.get('content-range'));
  const headers = new Headers({ 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=3600', 'accept-ranges': 'bytes' });
  for (const h of ['content-length', 'content-range']) { const x = res.headers.get(h); if (x) headers.set(h, x); }
  return new Response(res.stream, { status: partial ? 206 : 200, headers });
}
