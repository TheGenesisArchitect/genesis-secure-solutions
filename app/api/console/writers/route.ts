// Staff door of the Enterprise room "Writer's Room" (Writers Console v2). Genovus staff only; never in presentation.
//   GET                 the registry (every writer and room: access list + accounts), the Needs-you queue, KPI rollup
//   GET ?room=<key>     one room's cockpit (key = roomId, or p:<projectId> before a room exists)
//   GET ?writer=<key>   one writer (tenant): rooms, activity, cost
// Release itself stays on POST /api/writers/accounts {action:'release', ..., waivers} (guarded in writers-accounts.ts).
// Costs are internal (lib/writers-kpis.ts, server-only). No email, storage path or token is ever returned.
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { kpisAll, loadRegistry, loadRoomDetail, loadWriterDetail } from '@/lib/writers-registry-server';
import { costsRollup } from '@/lib/writers-ear-server';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'no-store' };
const KEY = /^(?:[a-z0-9]{10,32}|p:[a-z0-9]{16})$/;
const TENANT = /^(?:w:[a-z0-9-]{1,60}|a:[a-z0-9]{20}|r:[a-z0-9]{10,32})$/;

export async function GET(req: Request) {
  const v = await getViewer().catch(() => null);
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401, headers: H });
  const q = new URL(req.url).searchParams;
  const room = q.get('room'), writer = q.get('writer');
  if (room !== null) {
    if (!KEY.test(room)) return NextResponse.json({ error: 'bad room' }, { status: 400, headers: H });
    const d = await loadRoomDetail(room);
    return d ? NextResponse.json(d, { headers: H }) : NextResponse.json({ error: 'not found' }, { status: 404, headers: H });
  }
  if (writer !== null) {
    if (!TENANT.test(writer)) return NextResponse.json({ error: 'bad writer' }, { status: 400, headers: H });
    const d = await loadWriterDetail(writer);
    return d ? NextResponse.json(d, { headers: H }) : NextResponse.json({ error: 'not found' }, { status: 404, headers: H });
  }
  const [{ registry }, costs] = await Promise.all([loadRegistry(), costsRollup()]);
  return NextResponse.json({ generated_at: new Date().toISOString(), registry, kpis: kpisAll(), costs }, { headers: H });
}
