// Client-scoped media stream: GET ?asset=<portfolio asset id>[&as=<account>]. The asset must belong to the caller's own
// account AND be client-visible (hidden, internal, other accounts: 404). Streams the private Blob object behind it with
// Range passed through (206 + Content-Range) so the player can seek; the Blob URL and token never reach the browser.
// Sound Suite media goes through the Sound Listen manifest adapter (no sealed, internal-control or blind file, ever).
// Fixture mode (local render checks only) answers synthetic audio for the synthetic fixture accounts.
import { get } from '@vercel/blob';
import { visibleAsset } from '@/lib/client-workspace';
import { clientContext, fixtureMode, loadState } from '@/lib/client-workspace-server';
import { loadManifest } from '@/lib/sound-listen-store';
import { isRegistryReviewKey, rangeOk, SOUND_MEDIA, soundListenAllows } from '@/lib/creative-studio-media';

export const dynamic = 'force-dynamic';
const NO = (s: number) => new Response(s === 401 ? 'sign in' : 'not found', { status: s, headers: { 'cache-control': 'no-store' } });

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const { viewer, pf, ctx } = await clientContext(q.get('as'));
  if (!viewer) return NO(401);
  if (!ctx) return NO(404);
  const a = visibleAsset(pf, ctx, await loadState(ctx.account.key), q.get('asset'));
  if (!a?.media) return NO(404);
  if (fixtureMode() && ctx.account.fixture) return a.media.type === 'audio' ? tone() : NO(404);   // synthetic accounts never touch Blob
  const sm = SOUND_MEDIA.exec(a.media.key);
  if (sm && !isRegistryReviewKey(a.media.key) && !soundListenAllows(await loadManifest(sm[1]).catch(() => null), a.media.key)) return NO(404);
  const range = rangeOk(req.headers.get('range'));
  const res = await get(a.media.key, { access: 'private', useCache: false, ...(range ? { headers: { range } } : {}) }).catch(() => null);
  if (!res || res.statusCode !== 200 || !res.stream) return NO(404);
  const partial = Boolean(range && res.headers.get('content-range'));
  const headers = new Headers({ 'content-type': a.media.mime, 'cache-control': 'private, max-age=300', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' });
  for (const h of ['content-length', 'content-range']) { const x = res.headers.get(h); if (x) headers.set(h, x); }
  return new Response(res.stream, { status: partial ? 206 : 200, headers });
}

/** 12 s synthetic two-note bed (fixture only): enough for the player, waveform and timecodes to render. */
function tone() {
  const sr = 8000, n = sr * 12, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const t = i / sr, f = t % 3 < 1.5 ? 220 : 330, env = Math.min(1, (t % 1.5) * 8) * Math.exp(-(t % 1.5) * 1.6); v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * f * t) * 9000 * env, true); }
  return new Response(buf, { headers: { 'content-type': 'audio/wav', 'cache-control': 'no-store', 'content-length': String(44 + n * 2) } });
}
