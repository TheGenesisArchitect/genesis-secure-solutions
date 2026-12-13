// POST /api/writers/events: the landing's first-party funnel beacon (landing_view, hero_play, audition_play, cta_click).
// Same-origin JSON only, 1 KB cap, best-effort per-IP throttle; the body is reduced to an allowlisted event by
// lib/writers-events-core.ts before anything is stored. No third parties, no cookies set here, never an error page.
import { sameOrigin } from '@/lib/writers-handlers';
import { EVENT_MAX_BYTES, makeThrottle, sanitizeClientEvent } from '@/lib/writers-events-core';
import { storeEvent } from '@/lib/writers-events';

export const dynamic = 'force-dynamic';
const allow = makeThrottle(60, 10 * 60_000);
const NO = (status: number) => new Response(null, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NO(403);
  if (!/^(application\/json|text\/plain)\b/i.test(req.headers.get('content-type') ?? '')) return NO(415);
  if (Number(req.headers.get('content-length') || 0) > EVENT_MAX_BYTES) return NO(413);
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  const now = Date.now();
  if (!allow(ip, now)) return NO(429);
  const text = await req.text().catch(() => '');
  const e = sanitizeClientEvent(text, now);
  if (!e) return NO(400);
  await storeEvent(e);
  return NO(204);
}
