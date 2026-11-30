// The team's ops endpoint for client email: emails prepared in a working session (with Claude in the terminal) are
// previewed, scheduled, checked and canceled here, through the same code and checks as the client page's Client
// email panel (lib/client-email-core.ts). Bearer GENOVUS_OPS_KEY (server env; off when unset). Each email is
// approved by a person in that session before it's scheduled; the audit log names the ops key and who it acts for
// (GENOVUS_OPS_ACTOR, also where tests go unless test_to is given).
//   GET    ?slug=<client>[&delivery=1]  recent client emails: status, send time, sent time, error, Resend id
//                                        (delivery=1 also asks Resend for each sent one's last event)
//   POST   { slug, kind: "site_review" | "note" | "lifetime" | "social" | "announcement", dry?, ...fields }   dry renders only; otherwise schedules
//          fields as the panel's form: to, cc, when (Eastern "YYYY-MM-DDTHH:MM"), intent: "test", subject,
//          note, site, card, agency, sender, copy, copy_help, item: [...], help_<key>, reply, next | body (note)
//          | note, agency, sender, first (lifetime: rate, savings and features come from the agency's lifetime record)
//   POST   { kind: "motion", to, subject, html, text, from ("Name <x@genovus.io>"), reply_to?, cc?, bcc?, ref?, when?, dry?, test_to? }
//          a Genovus Motion client package (studio clients are not agency tenants): composed + approved in the session,
//          sent as-is through the outbox (template motion_premiere). dry previews only; test_to sends it there now.
//   GET    ?outbox=<id>                  one outbox row's status, send time, error and Resend id (+ delivery when the key may read it)
//   DELETE ?id=<outbox id>               cancel one that hasn't gone out
import { timingSafeEqual } from 'node:crypto';
import { adminDb } from '@/lib/supabase/admin';
import { scheduleNote, scheduleSiteReview, scheduleLifetime, scheduleSocial, scheduleAnnouncement, cancelClientEmail, listClientEmails, type Actor } from '@/lib/client-email-core';
import { genovusSender } from '@/lib/email';

export const dynamic = 'force-dynamic';

function authorized(req: Request) {
  const key = process.env.GENOVUS_OPS_KEY ?? '';
  const got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (key.length < 32 || got.length !== key.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(key));
}
const forWhom = () => process.env.GENOVUS_OPS_ACTOR || 'anthony@genovus.io';
const actor = (testTo?: string): Actor => ({ id: null, email: testTo || forWhom(), label: `ops key (for ${forWhom()})` });
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function tenantId(slug: string | null) {
  if (!slug) return null;
  const { data } = await adminDb().from('tenants').select('id').eq('slug', slug).maybeSingle();
  return (data?.id as string) ?? null;
}

/** Resend's last event for a sent email (delivered, bounced, opened…), when the key may read it. */
async function delivery(id: string): Promise<string> {
  const key = process.env.RESEND_API_KEY || process.env.RESEND_GENOVOUS_API_KEY;
  if (!key) return 'unknown (email not configured)';
  const res = await fetch(`https://api.resend.com/emails/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!res) return 'unknown (Resend unreachable)';
  if (res.status === 401 || res.status === 403) return 'unknown (the Resend key is send-only)';
  const body = (await res.json().catch(() => ({}))) as { last_event?: string };
  return res.ok ? body.last_event ?? 'unknown' : `unknown (Resend ${res.status})`;
}

export async function GET(req: Request) {
  if (!authorized(req)) return json({ error: 'unauthorized' }, 401);
  const url = new URL(req.url);
  const ob = Number(url.searchParams.get('outbox'));
  if (ob) {
    const { data: r } = await adminDb().from('outbox').select('id, template, to_email, status, send_after, sent_at, attempts, last_error, data').eq('id', ob).maybeSingle();
    if (!r) return json({ error: 'not found' }, 404);
    const d = (r.data ?? {}) as Record<string, string>;
    return json({ id: r.id, template: r.template, to: r.to_email, subject: d.subject ?? '', status: r.status, sendAfter: r.send_after, sentAt: r.sent_at, attempts: r.attempts,
      error: r.last_error, providerId: d.provider_id ?? null, delivery: d.provider_id ? await delivery(d.provider_id) : null });
  }
  const id = await tenantId(url.searchParams.get('slug'));
  if (!id) return json({ error: 'client not found' }, 404);
  const rows = await listClientEmails(id);
  if (url.searchParams.get('delivery') === '1') {
    await Promise.all(rows.map(async (r) => { if (r.providerId) (r as typeof r & { delivery?: string }).delivery = await delivery(r.providerId); }));
  }
  return json({ now: new Date().toISOString(), emails: rows });
}

export async function POST(req: Request) {
  if (!authorized(req)) return json({ error: 'unauthorized' }, 401);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return json({ error: 'send JSON' }, 400);
  if (body.kind === 'motion') return motion(body);
  const id = await tenantId(typeof body.slug === 'string' ? body.slug : null);
  if (!id) return json({ error: 'client not found' }, 404);
  const f = new FormData();
  f.set('tenant', id);
  for (const [k, v] of Object.entries(body)) {
    if (['slug', 'kind', 'dry', 'tenant', 'test_to'].includes(k) || v == null || v === false) continue;
    for (const x of Array.isArray(v) ? v : [v]) f.append(k, x === true ? '1' : String(x));
  }
  const who = actor(typeof body.test_to === 'string' ? body.test_to : undefined);
  const dry = body.dry === true;
  const r = body.kind === 'note' ? await scheduleNote(f, who, dry) : body.kind === 'site_review' ? await scheduleSiteReview(f, who, dry) : body.kind === 'announcement' ? await scheduleAnnouncement(f, who, dry) : body.kind === 'social' ? await scheduleSocial(f, who, dry) : body.kind === 'lifetime' ? await scheduleLifetime(f, who, dry) : null;
  if (!r) return json({ error: 'kind is site_review, note, lifetime, social or announcement' }, 400);
  return r.ok ? json(r) : json({ error: r.error }, 422);
}

export async function DELETE(req: Request) {
  if (!authorized(req)) return json({ error: 'unauthorized' }, 401);
  const r = await cancelClientEmail(Number(new URL(req.url).searchParams.get('id')), null, actor());
  return r.ok ? json(r) : json({ error: r.error }, 409);
}

/** A Genovus Motion client package: checked, then queued in the outbox as-is (template motion_premiere). */
async function motion(b: Record<string, unknown>) {
  const str = (k: string, max: number) => (typeof b[k] === 'string' ? (b[k] as string).trim() : '').slice(0, max);
  const emails = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
  const okEmail = (e: string) => /^[^\s@<>,]+@[^\s@<>,]+\.[a-z]{2,}$/i.test(e);
  const test = str('test_to', 200), to = test || str('to', 200), subject = str('subject', 200), html = str('html', 300_000), text = str('text', 50_000);
  const from = genovusSender(str('from', 120)), reply = str('reply_to', 200), cc = emails(str('cc', 500)), bcc = emails(str('bcc', 500));
  if (!okEmail(to)) return json({ error: 'to must be one email address' }, 422);
  if ([...cc, ...bcc, ...(reply ? [reply] : [])].some((e) => !okEmail(e))) return json({ error: 'cc, bcc and reply_to must be email addresses' }, 422);
  if (!subject || !html) return json({ error: 'subject and html are required' }, 422);
  if (!from) return json({ error: 'from must be "Name <someone@genovus.io>"' }, 422);
  const when = str('when', 16);
  const sendAt = test || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when) ? new Date() : new Date(etToUtc(when));
  const data: Record<string, string> = { subject: test ? `[TEST] ${subject}` : subject, html, text, from, reply_to: reply, cc: test ? '' : cc.join(','), bcc: test ? '' : bcc.join(','),
    ref: str('ref', 80), test: String(!!test), by: `ops key (for ${forWhom()})` };
  const preview = { to, from, subject: data.subject, cc: test ? [] : cc, bcc: test ? [] : bcc, replyTo: reply, sendAt: sendAt.toISOString(), bytes: html.length };
  if (b.dry === true) return json({ ok: true, message: 'Preview only, nothing queued.', preview });
  const db = adminDb();
  const { data: row, error } = await db.from('outbox').insert({ to_email: to, template: 'motion_premiere', send_after: sendAt.toISOString(), data, dedupe_key: `motion:${crypto.randomUUID()}` }).select('id').single();
  if (error || !row) return json({ error: error?.message ?? 'could not queue' }, 500);
  await db.from('audit_events').insert({ tenant_id: null, actor: null, actor_label: `ops key (for ${forWhom()})`, action: test ? 'motion_email.test' : 'motion_email.scheduled', subject: data.subject,
    after: { outbox: row.id, to, cc, bcc: data.bcc, from, send_after: sendAt.toISOString() }, prev_hash: '', hash: '' });
  return json({ ok: true, message: test ? `Test queued to ${to}; it goes out within a minute.` : `Queued to ${to}; it goes out ${when ? 'at the time set' : 'within a minute'}.`, outboxId: row.id, preview });
}
/** "YYYY-MM-DDTHH:MM" in Eastern time -> UTC milliseconds (Node Intl, never the shell's TZ). */
function etToUtc(local: string): number {
  const guess = new Date(`${local}:00Z`).getTime();
  const et = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'America/New_York' })).getTime();
  return guess + (guess - et);
}
