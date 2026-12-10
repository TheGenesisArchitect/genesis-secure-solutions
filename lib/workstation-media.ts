// Asset workstation media stream (staff only): GET|HEAD /api/console/workstation/media?p=<production>&asset=<registry id>.
// Plays a registry asset's private review copy (audio or video) inside the staff workstation hero. Pure handler with its
// I/O injected, so the plain-Node test (scripts/test-asset-workstation.mts) runs the real auth, key, presentation and
// Range paths against synthetic data; app/api/console/workstation/media/route.ts only wires session + private Blob.
//   - staff session required (401)
//   - the Blob key comes ONLY from the registry entry for that production + asset (the query never names a key), and
//     must sit under missioncontrol/media/<production>/ (no traversal, no blind letters, nothing else reachable)
//   - presentation (`view=present`) is always 404: the presentation workstation never plays media (fail closed)
//   - Range is passed through (206 + Content-Range); an open-ended range is capped to a window so one request never
//     streams a feature-length file end to end; the Blob URL and token never reach the browser
import type { Registry, RegAsset } from './production-registry.ts';
import { rangeOk } from './creative-studio-media.ts';

export const WS_MEDIA_ROUTE = '/api/console/workstation/media';
export const SLUG = /^[a-z0-9-]{1,40}$/;
export const ASSET_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
/** Open-ended ranges ("bytes=N-", what a player sends first) are served this many bytes at a time. */
export const RANGE_WINDOW = 8 * 1024 * 1024;

type Viewer = { staff: unknown } | null;
type BlobRes = { statusCode: number; stream: ReadableStream<Uint8Array> | null; headers: Headers } | null;
export type WsMediaDeps = {
  viewer: () => Promise<Viewer>;
  registry: () => Promise<Registry | null>;
  blob: (key: string, range: string | null) => Promise<BlobRes>;
};

/** The in-console src for a registry asset's media (null = not playable here). Same rules the route enforces. */
export function wsMediaSrc(slug: string, a: Pick<RegAsset, 'id' | 'media'>): string | null {
  return mediaKeyOk(slug, a) ? `${WS_MEDIA_ROUTE}?p=${encodeURIComponent(slug)}&asset=${encodeURIComponent(a.id)}` : null;
}

/** May this asset's media key be streamed for this production? Only keys under missioncontrol/media/<slug>/. */
export function mediaKeyOk(slug: string, a: Pick<RegAsset, 'id' | 'media'> | null | undefined): boolean {
  const m = a?.media;
  if (!m || (m.type !== 'audio' && m.type !== 'video') || typeof m.key !== 'string') return false;
  if (!SLUG.test(slug) || !ASSET_ID.test(a!.id)) return false;
  const pre = `missioncontrol/media/${slug}/`;
  if (!m.key.startsWith(pre)) return false;
  const rest = m.key.slice(pre.length);
  return /^[A-Za-z0-9._/-]{1,200}$/.test(rest) && !rest.includes('..') && !rest.includes('//') && !rest.startsWith('/') && !/(^|\/)blind\//.test(rest);
}

/** "bytes=N-" → "bytes=N-(N+window-1)"; closed and suffix ranges pass unchanged. Null for anything malformed. */
export function capRange(h: string | null, window = RANGE_WINDOW): string | null {
  const r = rangeOk(h);
  if (!r) return null;
  const open = /^bytes=(\d+)-$/.exec(r);
  return open ? `bytes=${open[1]}-${Number(open[1]) + window - 1}` : r;
}

/** Byte slice for a capped range over an object of `size` bytes (the dev fixture's stand-in for Blob). */
export function sliceRange(range: string | null, size: number): { start: number; end: number } | null {
  if (!range) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!m || (!m[1] && !m[2])) return null;
  let start: number, end: number;
  if (!m[1]) { const n = Number(m[2]); start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
  return start <= end && start < size ? { start, end } : null;
}

const NO = (status: number) => new Response(status === 401 ? 'staff only' : status === 400 ? 'bad request' : 'not found', { status, headers: { 'cache-control': 'no-store' } });

export async function wsMediaHandler(req: Request, d: WsMediaDeps): Promise<Response> {
  const v = await d.viewer();
  if (!v?.staff) return NO(401);
  const q = new URL(req.url).searchParams;
  if (q.get('view') === 'present') return NO(404);
  const slug = q.get('p') ?? '', id = q.get('asset') ?? '';
  if (!SLUG.test(slug) || !ASSET_ID.test(id)) return NO(400);
  const reg = await d.registry().catch(() => null);
  const a = reg?.productions?.[slug]?.assets?.find((x) => x.id === id);
  if (!a || !mediaKeyOk(slug, a)) return NO(404);
  const m = a.media!;
  const range = capRange(req.headers.get('range'));
  const res = await d.blob(m.key, range).catch(() => null);
  if (!res || res.statusCode !== 200 || !res.stream) return NO(404);
  const partial = Boolean(range && res.headers.get('content-range'));
  const type = m.mime ?? res.headers.get('content-type') ?? (m.type === 'audio' ? 'audio/mp4' : 'video/mp4');
  const headers = new Headers({ 'content-type': type, 'cache-control': 'private, max-age=300', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' });
  for (const h of ['content-length', 'content-range']) { const x = res.headers.get(h); if (x) headers.set(h, x); }
  if (req.method === 'HEAD') { await res.stream.cancel().catch(() => {}); return new Response(null, { status: partial ? 206 : 200, headers }); }
  return new Response(res.stream, { status: partial ? 206 : 200, headers });
}
