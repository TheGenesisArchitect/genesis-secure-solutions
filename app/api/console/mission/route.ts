// Mission Control snapshot for the staff console (polled every few seconds by the page). Staff only. `?view=present`
// returns the presentation projection: a separate allowlisted file, never the staff state with fields hidden.
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { loadMission } from '@/lib/mission';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401 });
  const view = new URL(req.url).searchParams.get('view') === 'present' ? 'present' : 'staff';
  const data = await loadMission(view);
  if (!data) return NextResponse.json({ error: 'no snapshot yet' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  return NextResponse.json(data, { headers: { 'cache-control': 'no-store' } });
}
