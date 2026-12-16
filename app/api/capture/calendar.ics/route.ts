// GSS Capture calendar subscription (iCalendar). No session: phones' calendar apps can't sign in, so the URL carries a
// secret token (lib/capture-ics.ts); a wrong or missing token is a 404. Titles and dates only.
import { loadCapture, loadSam, opToday } from '@/lib/capture';
import { buildIcs, icsTokenOk } from '@/lib/capture-ics';
import type { CaptureRecord } from '@/lib/capture-edit';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!icsTokenOk(new URL(req.url).searchParams.get('k'))) return new Response('Not found', { status: 404 });
  const [c, sam] = await Promise.all([loadCapture(), loadSam().catch(() => null)]);
  if (!c) return new Response('Not found', { status: 404 });
  const today = opToday();
  const body = buildIcs(c as CaptureRecord, (sam?.rows ?? []).filter((b) => (b.due ?? '') >= today && (c as CaptureRecord).decisions?.[b.id]));
  return new Response(body, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=900', 'content-disposition': 'inline; filename="gss-capture.ics"' } });
}
