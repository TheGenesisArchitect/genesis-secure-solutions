// Streams a commission's private media (bible plates, teaser, motion probes) from private Blob storage, to staff
// only. The file must be on the commission's allowlist, so no other Blob path can be read through this route.
// Supports Range requests so video can seek.
import { get } from '@vercel/blob';
import { getViewer } from '@/lib/session';
import { getCommission, commissionMedia } from '@/lib/commissions';

export const dynamic = 'force-dynamic';

const NO = (status: number) => new Response(status === 404 ? 'Not found' : 'Sign in required', { status, headers: { 'Cache-Control': 'no-store' } });
const TYPE: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4', webm: 'video/webm' };

export async function GET(req: Request, ctx: { params: Promise<{ slug: string; file: string[] }> }) {
  const { slug, file } = await ctx.params;
  const viewer = await getViewer();
  if (!viewer?.staff) return NO(401);
  const c = getCommission(slug);
  const rel = (file ?? []).join('/');
  if (!c || !commissionMedia(c).has(rel)) return NO(404);
  const range = req.headers.get('range');
  const res = await get(`commissions/${slug}/${rel}`, { access: 'private', useCache: false, ...(range ? { headers: { range } } : {}) });
  if (!res || res.statusCode !== 200 || !res.stream) return NO(404);
  const partial = Boolean(range && res.headers.get('content-range'));
  const headers = new Headers({ 'Content-Type': TYPE[rel.split('.').pop() ?? ''] ?? 'application/octet-stream', 'Cache-Control': 'private, max-age=300', 'Accept-Ranges': 'bytes' });
  for (const h of ['content-length', 'content-range']) { const v = res.headers.get(h); if (v) headers.set(h, v); }
  return new Response(res.stream, { status: partial ? 206 : 200, headers });
}
