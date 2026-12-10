// Local render checks only: stand a small local file in for one registry asset's review copy before the real object is
// uploaded. WS_MEDIA_FIXTURE="<production>/<asset id>=<absolute path to a local mp4>". Ignored in production and on any
// Vercel deployment (same gate as the Client Workspace fixture mode). Server only.
import { open, stat } from 'node:fs/promises';
import type { Registry } from './production-registry.ts';
import { sliceRange } from './workstation-media.ts';

type Fixture = { slug: string; asset: string; file: string; key: string };
export function wsMediaFixture(): Fixture | null {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV) return null;
  const m = /^([a-z0-9-]{1,40})\/([A-Za-z0-9._-]{1,80})=(.+)$/.exec(process.env.WS_MEDIA_FIXTURE ?? '');
  return m ? { slug: m[1], asset: m[2], file: m[3], key: `missioncontrol/media/${m[1]}/${m[2]}/dev-fixture.mp4` } : null;
}

/** The registry with the fixture asset given a video media entry (only when that asset has none on record). */
export function withFixture(reg: Registry | null, f: Fixture | null): Registry | null {
  const p = f ? reg?.productions?.[f.slug] : null;
  if (!f || !reg || !p) return reg;
  return { ...reg, productions: { ...reg.productions, [f.slug]: { ...p, assets: (p.assets ?? []).map((a) => (a.id === f.asset && !a.media ? { ...a, media: { type: 'video' as const, key: f.key, mime: 'video/mp4' } } : a)) } } };
}

/** Serve the fixture file like Blob would: 200, or Range → content-range + the slice. */
export async function fixtureBlob(f: Fixture, range: string | null) {
  const size = (await stat(f.file)).size;
  const r = sliceRange(range, size);
  const start = r?.start ?? 0, end = r?.end ?? size - 1;
  const fh = await open(f.file, 'r');
  const buf = Buffer.alloc(end - start + 1);
  await fh.read(buf, 0, buf.length, start); await fh.close();
  const headers = new Headers({ 'content-type': 'video/mp4', 'content-length': String(buf.length) });
  if (r) headers.set('content-range', `bytes ${start}-${end}/${size}`);
  return { statusCode: 200, stream: new Blob([buf]).stream(), headers };
}
