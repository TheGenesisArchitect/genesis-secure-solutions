// SWIS snapshot for the Engineering Chamber (staff only). `?view=present` serves the separate presentation projection.
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { loadSwis } from '@/lib/enterprise';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401 });
  const data = await loadSwis(new URL(req.url).searchParams.get('view') === 'present' ? 'present' : 'staff');
  if (!data) return NextResponse.json({ error: 'no snapshot yet' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  return NextResponse.json(data, { headers: { 'cache-control': 'no-store' } });
}
