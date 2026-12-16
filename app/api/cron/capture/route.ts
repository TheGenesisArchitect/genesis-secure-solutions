// Daily: rebuild the Capture room's USAspending re-compete feed (public award data, scored for GSS fit) and store it
// privately in Blob. Read-only against USAspending; nothing is bid, sent or submitted.
import { cronAuthorized } from '@/lib/cron';
import { buildUsaspendingFeed } from '@/lib/capture-feed';
import { saveFeed, saveSam } from '@/lib/capture';
import { buildSamFeed } from '@/lib/capture-sam';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return new Response('Unauthorized', { status: 401 });
  // the two sources are independent: one failing never blanks the other
  const [u, s] = await Promise.allSettled([buildUsaspendingFeed(), buildSamFeed()]);
  if (u.status === 'fulfilled') { await saveFeed(u.value); console.log(`[capture] USAspending: scanned ${u.value.scanned}, in window ${u.value.in_window}, kept ${u.value.kept}`); }
  else console.error(`[capture] USAspending failed: ${u.reason instanceof Error ? u.reason.message : u.reason}`);
  if (s.status === 'fulfilled') { await saveSam(s.value); console.log(`[capture] SAM.gov: ${s.value.state}, scanned ${s.value.scanned}, kept ${s.value.kept}`); }
  else console.error(`[capture] SAM.gov failed: ${s.reason instanceof Error ? s.reason.message : s.reason}`);
  return Response.json({
    usaspending: u.status === 'fulfilled' ? { scanned: u.value.scanned, in_window: u.value.in_window, kept: u.value.kept } : { error: String(u.reason) },
    sam: s.status === 'fulfilled' ? { state: s.value.state, scanned: s.value.scanned, kept: s.value.kept } : { error: String(s.reason) },
  }, { status: u.status === 'fulfilled' ? 200 : 502 });
}
