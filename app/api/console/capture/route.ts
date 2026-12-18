// Capture room snapshot for the Enterprise console: the curated record (private Blob, published from the operator's
// machine) merged with the daily USAspending feed (private Blob, written by /api/cron/capture). Staff only; the room is
// never mounted while presenting because it carries registration details and reference names.
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { loadCapture, loadFeed, loadSam, opToday } from '@/lib/capture';
import { learnFit, type CaptureRecord } from '@/lib/capture-edit';
import { icsToken } from '@/lib/capture-ics';
import { buildBrief } from '@/lib/capture-brief';
import { captureKpi } from '@/lib/capture-kpi';
import { loadMission } from '@/lib/mission';
import { loadSwis } from '@/lib/enterprise';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401 });
  // the brief reads the other rooms too (lanes and solicitations from the staff Mission Control snapshot, the Engineering
  // Chamber's checks), so one brief covers the enterprise; any that can't be read are simply left out
  const [c0, feed, sam, mission, swis] = await Promise.all([loadCapture(), loadFeed(), loadSam().catch(() => null), loadMission('staff').catch(() => null), loadSwis('staff').catch(() => null)]);
  // the room shows the latest few changes (who, what, when, undone); the full history stays in the record
  const c = c0 ? { ...(c0 as CaptureRecord), history: ((c0 as CaptureRecord).history ?? []).slice(0, 8).map(({ before: _b, ...h }) => (void _b, h)) } : null;
  if (!c) return NextResponse.json({ error: 'No capture record published yet: run scripts/publish-capture.mjs' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  const curated = new Set(c.opportunities.map((o) => o.award));
  const decisions = (c0 as CaptureRecord).decisions ?? {};
  const today = opToday();
  // re-ranked by the operator's own Bid / Team / Watch / Pass history (lib/capture-edit.ts learnFit)
  const live = learnFit((feed?.rows ?? []).filter((o) => !curated.has(o.award)), decisions);
  const bids = learnFit([...((c0 as CaptureRecord).bids ?? []), ...(sam?.rows ?? [])].filter((b) => (b.due ?? '') >= today), decisions);
  const sources = c.feed.map((f) => (/USAspending/i.test(f.source) && feed
    ? { ...f, state: 'live' as const, note: `Daily refresh: ${feed.scanned} Georgia IT awards scanned, ${feed.in_window} end within 18 months, top ${feed.kept} scored for fit (incumbent size checked). Last run ${feed.generated_at.slice(0, 16).replace('T', ' ')} UTC.` }
    : /SAM/i.test(f.source) && sam ? { ...f, state: sam.state === 'live' ? 'live' as const : 'needs-key' as const, note: sam.note } : f));
  const brief = buildBrief(c0 as CaptureRecord, live, sam?.rows ?? [], today, { rfps: mission?.rfps, lanes: mission?.lanes, chamber: swis?.components });
  const kpi = captureKpi(c0 as CaptureRecord, live, sam?.rows ?? [], today);
  const k = icsToken();
  return NextResponse.json({ ...c, feed: sources, live, bids, decisions, brief, kpi, ics: k ? `${new URL(req.url).origin}/api/capture/calendar.ics?k=${k}` : null, sam_at: sam?.generated_at ?? null, live_at: feed?.generated_at ?? null }, { headers: { 'cache-control': 'no-store' } });
}
