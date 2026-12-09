// Sonic Mastery workbench snapshot for the Sound Suite (GEN-SWIS-LIVE-018 step A). Staff only, read-only.
//   GET                 -> index of productions with a workbench
//   GET ?p=<slug>       -> one production's workbench (versions, lines, stages, contract events)
//   GET ?view=present   -> nothing about any production (the room shows a privacy notice)
// The browser never writes here: proposals stay local drafts; producers publish through the studio PC's scoped upload.
import { NextResponse } from 'next/server';
import { get } from '@vercel/blob';
import { getViewer } from '@/lib/session';
import { workbenchAccess, workbenchScopeOk, type Workbench } from '@/lib/sonic-workbench';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'no-store' };

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const a = workbenchAccess(await getViewer(), params);
  if (!a.ok) return NextResponse.json(a.body, { status: a.status, headers: H });
  try {
    const res = await get(a.key, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) throw new Error('missing');
    const doc = JSON.parse(await new Response(res.stream).text()) as Workbench;
    const slug = params.get('p');
    if (slug && !workbenchScopeOk(doc, slug)) return NextResponse.json({ error: 'scope mismatch' }, { status: 409, headers: H });
    // the listening media manifest rides in the snapshot for the record; the browser gets it only through
    // /api/console/sonicforge/listen, which withholds sealed versions until their blind set is scored
    const { media: _media, ...rest } = doc as Workbench & { media?: unknown };
    void _media;
    return NextResponse.json(rest, { headers: H });
  } catch {
    return NextResponse.json({ error: 'no workbench yet' }, { status: params.get('p') ? 404 : 503, headers: H });
  }
}
