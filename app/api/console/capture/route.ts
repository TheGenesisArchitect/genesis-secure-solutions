// Capture room snapshot for the Enterprise console: the curated record (private Blob, published from the operator's
// machine) merged with the daily USAspending feed (private Blob, written by /api/cron/capture). Staff only; the room is
// never mounted while presenting because it carries registration details and reference names.
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { loadCapture, loadFeed } from '@/lib/capture';
import type { CaptureRecord } from '@/lib/capture-edit';

export const dynamic = 'force-dynamic';

export async function GET() {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401 });
  const [c0, feed] = await Promise.all([loadCapture(), loadFeed()]);
  // the room shows the latest few changes (who, what, when, undone); the full history stays in the record
  const c = c0 ? { ...(c0 as CaptureRecord), history: ((c0 as CaptureRecord).history ?? []).slice(0, 8).map(({ before: _b, ...h }) => (void _b, h)) } : null;
  if (!c) return NextResponse.json({ error: 'No capture record published yet: run scripts/publish-capture.mjs' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  const curated = new Set(c.opportunities.map((o) => o.award));
  const live = (feed?.rows ?? []).filter((o) => !curated.has(o.award));
  const sources = c.feed.map((f) => (/USAspending/i.test(f.source) && feed
    ? { ...f, state: 'live' as const, note: `Daily refresh: ${feed.scanned} Georgia IT awards scanned, ${feed.in_window} end within 18 months, top ${feed.kept} scored for fit. Last run ${feed.generated_at.slice(0, 16).replace('T', ' ')} UTC.` }
    : f));
  return NextResponse.json({ ...c, feed: sources, live, live_at: feed?.generated_at ?? null }, { headers: { 'cache-control': 'no-store' } });
}
