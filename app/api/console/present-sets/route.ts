// Presentation sets for the signed-in operator (staff only). GET returns the operator's sets plus the productions that
// can appear in a presentation (real title, the alias the "Alias name" toggle switches to, asset tags and which tags
// are surprises). PUT saves the whole document (validated; a stale `rev` is refused so two tabs can't
// silently overwrite each other). The presentation payload is filtered server-side by the active set (mission route).
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { loadMission } from '@/lib/mission';
import { cleanDoc, presentMap } from '@/lib/present-sets';
import { loadSets, saveSets } from '@/lib/present-sets-store';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'no-store' };

export async function GET() {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401, headers: H });
  const [doc, staff] = await Promise.all([loadSets(v.userId), loadMission('staff')]);
  const map = presentMap(staff);
  const productions = (staff?.projects ?? []).filter((p) => map[p.slug]).map((p) => ({ ...map[p.slug], present_slug: map[p.slug].slug, slug: p.slug, title: p.title, client: p.client, accent: p.accent ?? null }));
  return NextResponse.json({ doc, productions }, { headers: H });
}

export async function PUT(req: Request) {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401, headers: H });
  const doc = cleanDoc(await req.json().catch(() => null));
  if (!doc) return NextResponse.json({ error: 'not a valid presentation-set document' }, { status: 400, headers: H });
  const cur = await loadSets(v.userId);
  if (doc.rev !== cur.rev) return NextResponse.json({ error: 'changed in another tab; reloaded', doc: cur }, { status: 409, headers: H });
  try {
    return NextResponse.json({ doc: await saveSets(v.userId, doc) }, { headers: H });
  } catch {
    return NextResponse.json({ error: 'could not save just now' }, { status: 502, headers: H });
  }
}
