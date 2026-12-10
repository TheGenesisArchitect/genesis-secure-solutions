// Staff asset workstation media: GET|HEAD ?p=<production>&asset=<registry asset id>. Streams the registry asset's
// private review copy (missioncontrol/media/<production>/...) with Range, staff only, never in presentation.
// Logic + tests: lib/workstation-media.ts (scripts/test-asset-workstation.mts). This file only wires session + Blob.
import { get } from '@vercel/blob';
import { getViewer } from '@/lib/session';
import { isRegistry } from '@/lib/production-registry';
import { wsMediaHandler, type WsMediaDeps } from '@/lib/workstation-media';
import { fixtureBlob, withFixture, wsMediaFixture } from '@/lib/workstation-media-dev';

export const dynamic = 'force-dynamic';

async function registry() {
  try {
    const res = await get('missioncontrol/registry.json', { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const j: unknown = JSON.parse(await new Response(res.stream).text());
    return isRegistry(j) ? j : null;
  } catch { return null; }
}

const deps: WsMediaDeps = {
  viewer: async () => { const v = await getViewer(); return v ? { staff: v.staff } : null; },
  registry: async () => withFixture(await registry(), wsMediaFixture()),
  blob: async (key, range) => {
    const f = wsMediaFixture();
    if (f && key === f.key) return fixtureBlob(f, range);
    return (await get(key, { access: 'private', useCache: false, ...(range ? { headers: { range } } : {}) })) as never;
  },
};

export const GET = (req: Request) => wsMediaHandler(req, deps);
export const HEAD = (req: Request) => wsMediaHandler(req, deps);
