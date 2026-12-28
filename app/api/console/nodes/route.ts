// Live machine status for the Data Center Hall's Studio Edge bench (laptop + desktop), polled by the Hall page so the
// bench follows a machine joining or dropping without a reload. Staff only; same trimmed fields as the Hall payload.
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { hallNodes } from '@/lib/datacenter';
import { loadMission } from '@/lib/mission';
import { withLiveNodes } from '@/lib/nodes-live';

export const dynamic = 'force-dynamic';

export async function GET() {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401 });
  const m = await loadMission('staff').then(withLiveNodes).catch(() => null);
  return NextResponse.json({ nodes: hallNodes(m) }, { headers: { 'cache-control': 'no-store' } });
}
