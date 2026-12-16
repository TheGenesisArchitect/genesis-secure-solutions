// Daily: rebuild the Capture room's USAspending re-compete feed (public award data, scored for GSS fit) and store it
// privately in Blob. Read-only against USAspending; nothing is bid, sent or submitted.
import { cronAuthorized } from '@/lib/cron';
import { buildUsaspendingFeed } from '@/lib/capture-feed';
import { saveFeed } from '@/lib/capture';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return new Response('Unauthorized', { status: 401 });
  const feed = await buildUsaspendingFeed();
  await saveFeed(feed);
  console.log(`[capture] USAspending: scanned ${feed.scanned}, in window ${feed.in_window}, kept ${feed.kept}`);
  return Response.json({ scanned: feed.scanned, in_window: feed.in_window, kept: feed.kept, generated_at: feed.generated_at });
}
