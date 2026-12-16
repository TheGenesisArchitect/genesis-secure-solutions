// Each morning: the Capture brief (lib/capture-brief.ts) by email to CAPTURE_BRIEF_TO, when that is set. Off otherwise.
// The address is the operator's own; nothing goes to anyone else, and nothing is bid or submitted.
import { cronAuthorized } from '@/lib/cron';
import { loadCapture, loadFeed, loadSam, opToday } from '@/lib/capture';
import { buildBrief, briefEmail } from '@/lib/capture-brief';
import { sendEmail } from '@/lib/email';
import type { CaptureRecord } from '@/lib/capture-edit';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return new Response('Unauthorized', { status: 401 });
  const to = process.env.CAPTURE_BRIEF_TO;
  if (!to) return Response.json({ sent: false, reason: 'CAPTURE_BRIEF_TO not set' });
  const [c, feed, sam] = await Promise.all([loadCapture(), loadFeed().catch(() => null), loadSam().catch(() => null)]);
  if (!c) return Response.json({ sent: false, reason: 'no capture record' }, { status: 503 });
  const b = buildBrief(c as CaptureRecord, feed?.rows ?? [], sam?.rows ?? [], opToday());
  const m = briefEmail(b, `${new URL(req.url).origin}/console/enterprise/capture`);
  const r = await sendEmail({ to, subject: m.subject, html: m.html, text: m.text, from: 'Genovus Capture <hello@genovus.io>' });
  console.log(`[capture-brief] ${r.ok ? 'sent' : `failed: ${r.error}`}: ${b.headline}`);
  return Response.json({ sent: r.ok, headline: b.headline }, { status: r.ok ? 200 : 502 });
}
