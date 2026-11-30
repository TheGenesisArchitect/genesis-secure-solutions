// Client email, one path for every caller: the client page's Client email panel (lib/client-email.ts, a person's tap)
// and the team's ops endpoint (app/api/ops/client-emails, the ops key, for emails prepared in a working session and
// approved there). Both schedule through the outbox (sent by the outbox cron through Resend from hello@genovus.io),
// with the same checks: a leftover [PLACEHOLDER], bad addresses, the send window, sample clients, and (site review)
// the client being on their dashboard, since every button opens it. dry renders the email without queuing anything.
//  - note (template client_update): a note written freely.
//  - lifetime (template lifetime_growth, lib/email-lifetime.ts): the founding-client "Growth is yours for life"
//    thank-you; the numbers come from the agency's lifetime record (lib/lifetime.ts), never typed in.
//  - site review (template site_review, lib/email-site-review.ts): the site card, a short note, the ticked open
//    welcome-form items each with a button to that field, reply questions and next steps.
// Each send keeps Resend's message id on the row (data.provider_id, set by the outbox cron): the proof it went out.
import 'server-only';
import { adminDb } from './supabase/admin';
import { easternAt } from './billing';
import { outboxEmail } from './email';

export type Actor = { id: string | null; email: string; label: string };
export type Rendered = { to: string; cc: string[]; subject: string; html: string; text: string; sendAt: string };
export type CoreResult = { ok: true; message: string; outboxId?: number; preview?: Rendered } | { ok: false; error: string };

const str = (f: FormData, k: string, max = 200) => String(f.get(k) ?? '').trim().slice(0, max);
const EMAIL = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;
const PLACEHOLDER = /\[[A-Z][A-Z ]+\]/;
const emails = (s: string) => s.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
export const etLabel = (d: Date | string) => new Date(d).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const no = (error: string): CoreResult => ({ ok: false, error });
/** Every template a client email can use (listing and canceling cover all of them). */
const CLIENT_TEMPLATES = ['client_update', 'site_review', 'lifetime_growth', 'social_setup', 'client_announcement'];

/** Recipients and send time, shared by both kinds. A test goes only to the actor, now. */
function envelope(f: FormData, actor: Actor): { error: string } | { test: boolean; first: string; copy: string[]; sendAt: Date } {
  const test = f.get('intent') === 'test';
  const to = emails(str(f, 'to', 1000)), cc = emails(str(f, 'cc', 2000));
  const bad = [...to, ...cc].find((e) => !EMAIL.test(e));
  if (bad) return { error: `“${bad}” isn’t an email address.` };
  if (!test && !to.length) return { error: 'Add who it goes to.' };
  if (to.length + cc.length > 20) return { error: 'Twenty addresses at most.' };
  if (test && !EMAIL.test(actor.email)) return { error: 'A test needs an address to go to.' };
  let sendAt = new Date();
  if (!test) {
    const when = str(f, 'when', 16);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when)) return { error: 'Pick a send time.' };
    sendAt = easternAt(when);
    if (sendAt.getTime() < Date.now() - 60_000) return { error: 'That time has passed. Pick a later one.' };
    if (sendAt.getTime() > Date.now() + 60 * 86_400_000) return { error: 'Pick a time in the next 60 days.' };
  }
  const [first, ...more] = test ? [actor.email.toLowerCase()] : to;
  const copy = test ? [] : [...new Set([...more, ...cc])].filter((e) => e !== first);
  return { test, first, copy, sendAt };
}

async function tenantOf(id: string) {
  const { data } = await adminDb().from('tenants').select('id, name, slug, is_sample').eq('id', id).maybeSingle();
  return data as { id: string; name: string; slug: string; is_sample: boolean } | null;
}

/** Queue it (or, dry, just render it): one outbox row, its audit entry, and the message the caller shows. */
async function queue(t: { id: string; name: string }, template: 'client_update' | 'site_review' | 'lifetime_growth' | 'social_setup' | 'client_announcement', data: Record<string, string>, env: { test: boolean; first: string; copy: string[]; sendAt: Date }, actor: Actor, dry: boolean, extra: Record<string, unknown> = {}): Promise<CoreResult> {
  const origin = process.env.APP_ORIGIN || 'https://genovus.io';
  const full = { ...data, cc: env.copy.join(', '), by: actor.label, test: env.test ? 'true' : '' };
  const mail = outboxEmail(template, env.first, full, origin);
  if (!mail) return no('That email couldn’t be built.');
  const preview: Rendered = { to: env.first, cc: mail.cc ?? [], subject: mail.subject, html: mail.html, text: mail.text, sendAt: env.sendAt.toISOString() };
  if (dry) return { ok: true, message: `Preview only, nothing queued: to ${env.first}${env.copy.length ? `, cc ${env.copy.join(', ')}` : ''}, ${env.test ? 'now (test)' : `${etLabel(env.sendAt)} Eastern`}.`, preview };
  const admin = adminDb();
  const { data: row, error } = await admin.from('outbox').insert({
    tenant_id: t.id, to_email: env.first, template, send_after: env.sendAt.toISOString(), data: full,
    dedupe_key: `${template === 'site_review' ? 'site-review' : template === 'lifetime_growth' ? 'lifetime' : template === 'social_setup' ? 'social-setup' : template === 'client_announcement' ? 'announcement' : 'client-email'}:${t.id}:${crypto.randomUUID()}`,
  }).select('id').single();
  if (error) return no(error.message);
  await admin.from('audit_events').insert({ tenant_id: t.id, actor: actor.id, actor_label: actor.label, action: env.test ? 'client_email.test' : 'client_email.scheduled', subject: mail.subject, after: { outbox: row.id, template, to: env.first, cc: env.copy, send_after: env.sendAt.toISOString(), ...extra }, prev_hash: '', hash: '' });
  const soon = env.sendAt.getTime() <= Date.now() + 60_000;
  return { ok: true, outboxId: row.id as number, preview,
    message: env.test ? `Test sent to ${env.first}. It arrives within a minute.` : `${soon ? 'Sending now' : `Scheduled for ${etLabel(env.sendAt)} Eastern`}: to ${env.first}${env.copy.length ? `, cc ${env.copy.join(', ')}` : ''}.` };
}

export async function scheduleNote(f: FormData, actor: Actor, dry = false): Promise<CoreResult> {
  const subject = str(f, 'subject', 200), body = String(f.get('body') ?? '').replace(/\r\n/g, '\n').trim().slice(0, 20_000);
  if (!subject) return no('Add a subject.');
  if (!body) return no('Write the email.');
  if (PLACEHOLDER.test(subject + body)) return no(`The email still has a placeholder: ${(subject + body).match(PLACEHOLDER)![0]}`);
  const env = envelope(f, actor);
  if ('error' in env) return no(env.error);
  const t = await tenantOf(str(f, 'tenant', 64));
  if (!t) return no('Client not found.');
  if (t.is_sample && !env.test) return no('This is a sample client: send yourself a test instead.');
  const { postalAddress } = await import('./consult-followups');
  return queue(t, 'client_update', { subject: env.test ? `[Test] ${subject}` : subject, body, address: await postalAddress() }, env, actor, dry);
}

export async function scheduleSiteReview(f: FormData, actor: Actor, dry = false): Promise<CoreResult> {
  const note = String(f.get('note') ?? '').replace(/\r\n/g, '\n').trim().slice(0, 4000);
  const siteUrl = str(f, 'site', 300).replace(/\/$/, '');
  const lines = (k: string) => String(f.get(k) ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 10);
  if (!/^https:\/\/[^\s]+$/.test(siteUrl)) return no('Add the site address (https://…).');
  if (!note) return no('Write a short note.');
  const helps = [...f.keys()].filter((k) => k.startsWith('help_') || k === 'copy_help').map((k) => str(f, k, 300));
  const all = [note, ...lines('reply'), ...lines('next'), ...helps, str(f, 'subject', 200)].join('\n');
  if (PLACEHOLDER.test(all)) return no(`The email still has a placeholder: ${all.match(PLACEHOLDER)![0]}`);
  const env = envelope(f, actor);
  if ('error' in env) return no(env.error);
  const t = await tenantOf(str(f, 'tenant', 64));
  if (!t) return no('Client not found.');
  if (t.is_sample && !env.test) return no('This is a sample client: send yourself a test instead.');
  const admin = adminDb();
  const { count: members } = await admin.from('memberships').select('user_id', { count: 'exact', head: true }).eq('tenant_id', t.id);
  if (!env.test && !dry && !members) return no('Invite the client to their dashboard first (People panel): every button in this email opens it.');
  const { welcomeData } = await import('./welcome');
  const w = await welcomeData(t.id, t.slug);
  const origin = process.env.APP_ORIGIN || 'https://genovus.io';
  const dashboardUrl = `${origin}/app/${t.slug}/welcome`;
  const picked = new Set(f.getAll('item').map(String));
  const unknown = [...picked].filter((k) => !w.status.items.some((i) => i.key === k));
  if (unknown.length) return no(`Not on the welcome form: ${unknown.join(', ')}.`);
  const asks = [
    ...(f.get('copy') ? [{ label: 'Review your site copy', help: str(f, 'copy_help', 300) || 'Read it through. Reply “approved”, or tell us what to change.', url: siteUrl, cta: 'Review' }] : []),
    ...w.status.items.filter((i) => !i.done && picked.has(i.key)).map((i) => ({ label: i.label, help: str(f, `help_${i.key}`, 300) || i.help, url: `${dashboardUrl}?item=${i.key}#wl-${i.key}` })),
  ];
  const review = {
    // The agency's public name when the client record's name is the agent's own ("Tyson Barrett - GEICO Insurance Agent").
    first: w.first, agency: str(f, 'agency', 120) || String(w.record.agencyName ?? '') || t.name, siteUrl, siteImage: f.get('card') ? `${siteUrl}/opengraph-image` : undefined, note, dashboardUrl,
    asks, replyAsks: lines('reply'), done: w.progress.filled, total: w.progress.total, next: lines('next'),
    address: await (await import('./consult-followups')).postalAddress(), sender: str(f, 'sender', 60) || undefined,
  };
  const { siteReviewEmail } = await import('./email-site-review');
  const subject = str(f, 'subject', 200) || siteReviewEmail(review, origin).subject;
  const res = await queue(t, 'site_review', { subject: env.test ? `[Test] ${subject}` : subject, review: JSON.stringify(review) }, env, actor, dry, { asks: asks.map((a) => a.label) });
  // A ticked item that's already answered is left out: say so, so nobody wonders where it went.
  const skipped = [...picked].filter((k) => w.status.items.find((i) => i.key === k)?.done);
  return res.ok && skipped.length ? { ...res, message: `${res.message} Left out (already answered): ${skipped.join(', ')}.` } : res;
}

/** "Let's finish connecting your profiles" (lib/email-social-setup.ts): built from the agency's live Social setup
 *  status, each open channel with its next step and a button to it, and how posting works once connected. */
export async function scheduleSocial(f: FormData, actor: Actor, dry = false): Promise<CoreResult> {
  const note = String(f.get('note') ?? '').replace(/\r\n/g, '\n').trim().slice(0, 4000);
  if (!note) return no('Write a short note.');
  if (PLACEHOLDER.test(note + str(f, 'subject', 200))) return no(`The email still has a placeholder: ${(note + str(f, 'subject', 200)).match(PLACEHOLDER)![0]}`);
  const env = envelope(f, actor);
  if ('error' in env) return no(env.error);
  const t = await tenantOf(str(f, 'tenant', 64));
  if (!t) return no('Client not found.');
  if (t.is_sample && !env.test) return no('This is a sample client: send yourself a test instead.');
  const admin = adminDb();
  const { count: members } = await admin.from('memberships').select('user_id', { count: 'exact', head: true }).eq('tenant_id', t.id);
  if (!env.test && !dry && !members) return no('Invite the client to their dashboard first (People panel): every button in this email opens it.');
  const [{ wizardData }, { welcomeData }] = await Promise.all([import('./social-wizard'), import('./welcome')]);
  const [d, w] = await Promise.all([wizardData(t.id), welcomeData(t.id, t.slug)]);
  const origin = process.env.APP_ORIGIN || 'https://genovus.io';
  const socialUrl = `${origin}/app/${t.slug}/social`;
  const short = (h: string[]) => h.slice(0, 3).map((x) => x.length > 220 ? `${x.slice(0, 217)}…` : x);
  const { socialSetupEmail } = await import('./email-social-setup');
  type Row = import('./email-social-setup').SocialRow;
  const confirming = 'You’ve done your part. Genovus confirms it on our side, usually within one business day.';
  const rows: Row[] = d.channels.filter((c) => (c.core || c.row.path) && c.status !== 'skipped').map((c): Row => {
    const r = c.row, url = `${socialUrl}?c=${c.id}`;
    if (c.status === 'connected') return { name: c.name, state: 'done' };
    if (c.status === 'carrier') return { name: c.name, state: 'carrier' };
    if (c.status === 'waiting') return { name: c.name, state: 'waiting', next: confirming };
    // Not started: the whole Google path at a glance (the Social setup page takes them through it one step at a time).
    if (c.id === 'google' && !r.google_owner) return { name: c.name, state: 'next', url, next: 'Set up your Google Business Profile: about 15 minutes, plus Google’s check',
      how: ['Tell us who runs your listing today. Search your office on Google Maps; if your carrier runs it, choose “My carrier does” and we leave it alone.',
        'Claim it, or create it at business.google.com/add, then finish the verification Google offers (some take a few days; we keep going meanwhile).',
        'Match your name, address, phone and hours to your website, and paste the description we wrote to Google’s rules.',
        'Add Genovus as a Manager (you stay the Owner), so we can post updates and answer reviews.',
        'Connect it in your Metricool brand, so your approved posts go out on Google too.'] };
    if (!r.path) return { name: c.name, state: 'next', url, next: `Tell us whether you already have ${c.id === 'google' ? 'a listing' : 'a profile'}`, how: ['Choose “I have one” and paste the link, or “Set it up with Genovus”.', 'We guide the rest one short step at a time.'] };
    const steps = r.path === 'create' ? [...c.createSteps, ...c.tailSteps] : c.tailSteps;
    const open = steps.find((s) => !(s.kind === 'copy' ? r.copy_ok_at : s.kind === 'link' ? r.link : s.kind === 'access' ? r.access !== 'none' : s.kind === 'metricool' ? r.metricool !== 'none' : r.steps.includes(s.id)));
    if (!open) return { name: c.name, state: 'waiting', next: confirming };
    const net = c.id === 'google' ? 'Google Business Profile' : c.name.split(' ')[0];
    const how = open.kind === 'metricool' && d.connectUrl ? ['Open this step and choose Connect. It opens your Metricool brand.', `Pick ${net} and sign in to it there. You never share a password with us.`, 'Come back and choose “I connected it”.'] : short(open.how);
    return { name: c.name, state: 'next', url, next: open.title, how };
  });
  const posting = [
    'Genovus drafts your posts in your agency’s look and voice, inside your lines of business and your carrier’s rules.',
    'You approve each one on your dashboard with one tap. Nothing goes out without your yes.',
    'Metricool publishes them to Facebook, Instagram and Google at the best times, and your monthly report shows how they did.',
  ];
  const social = {
    first: str(f, 'first', 40) || w.first, agency: str(f, 'agency', 120) || String(w.record.agencyName ?? '') || t.name, note, socialUrl,
    done: d.done, total: d.total, rows, posting, address: await (await import('./consult-followups')).postalAddress(), sender: str(f, 'sender', 60) || undefined,
  };
  const subject = str(f, 'subject', 200) || socialSetupEmail(social, origin).subject;
  return queue(t, 'social_setup', { subject: env.test ? `[Test] ${subject}` : subject, social: JSON.stringify(social) }, env, actor, dry, { rows: rows.map((r) => `${r.name}: ${r.state}`) });
}

/** A client announcement ("What's New" for one agency, lib/email-announcement.ts): a branded email plus the matching
 *  card on their Home page (client_announcements), written when the email is scheduled (never for a dry run or a test).
 *  Fields: eyebrow, headline, note, stats (JSON [{v,l}]), items_title, items (JSON [{label,blurb}]), cta_label,
 *  cta_path (under /app/<slug>), preheader, sender, subject (optional; the headline by default). */
export async function scheduleAnnouncement(f: FormData, actor: Actor, dry = false): Promise<CoreResult> {
  const note = String(f.get('note') ?? '').replace(/\r\n/g, '\n').trim().slice(0, 4000);
  const eyebrow = str(f, 'eyebrow', 80), headline = str(f, 'headline', 160);
  if (!eyebrow || !headline || !note) return no('Add an eyebrow, a headline and a note.');
  const parse = <T,>(k: string): T[] | null => { try { const v = JSON.parse(String(f.get(k) ?? '[]')); return Array.isArray(v) ? v as T[] : null; } catch { return null; } };
  const stats = parse<{ v: string; l: string }>('stats'), items = parse<{ label: string; blurb: string }>('items');
  if (!stats || !items) return no('stats and items must be JSON lists.');
  if (stats.length > 4) return no('Up to 4 stats.');
  const all = [eyebrow, headline, note, str(f, 'subject', 200), ...stats.flatMap((s) => [s.v, s.l]), ...items.flatMap((i) => [i.label, i.blurb])].join(' ');
  if (PLACEHOLDER.test(all)) return no(`The email still has a placeholder: ${all.match(PLACEHOLDER)![0]}`);
  const env = envelope(f, actor);
  if ('error' in env) return no(env.error);
  const t = await tenantOf(str(f, 'tenant', 64));
  if (!t) return no('Client not found.');
  if (t.is_sample && !env.test) return no('This is a sample client: send yourself a test instead.');
  const admin = adminDb();
  const { count: members } = await admin.from('memberships').select('user_id', { count: 'exact', head: true }).eq('tenant_id', t.id);
  if (!env.test && !dry && !members) return no('Invite the client to their dashboard first (People panel): the email’s button opens it.');
  const ctaPath = str(f, 'cta_path', 120).replace(/^\/?/, '/').replace(/^\/$/, '');
  if (ctaPath && !/^\/[a-z0-9\-/?=&]*$/i.test(ctaPath)) return no('cta_path is a dashboard path like /calendar.');
  const { data: rec } = await admin.from('agent_records').select('data').eq('tenant_id', t.id).eq('is_current', true).maybeSingle();
  const d = (rec?.data ?? {}) as { agencyName?: string };
  const origin = process.env.APP_ORIGIN || 'https://genovus.io';
  const a = {
    agency: str(f, 'agency', 120) || d.agencyName || t.name, eyebrow, headline, note, stats, items,
    itemsTitle: str(f, 'items_title', 120) || undefined, ctaLabel: str(f, 'cta_label', 60) || 'Open your dashboard',
    ctaUrl: `${origin}/app/${t.slug}${ctaPath}`, preheader: str(f, 'preheader', 200) || undefined,
    sender: str(f, 'sender', 60) || undefined, address: await (await import('./consult-followups')).postalAddress(),
  };
  const subject = str(f, 'subject', 200) || headline;
  const r = await queue(t, 'client_announcement', { subject: env.test ? `[Test] ${subject}` : subject, announcement: JSON.stringify(a) }, env, actor, dry);
  if (r.ok && !dry && !env.test) {
    await admin.from('client_announcements').insert({ tenant_id: t.id, eyebrow, headline, note, stats, items_title: a.itemsTitle ?? null, items,
      cta_label: a.ctaLabel, cta_path: ctaPath, outbox_id: r.outboxId ?? null, created_by: actor.label });
  }
  return r;
}

export async function cancelClientEmail(id: number, tenantId: string | null, actor: Actor): Promise<CoreResult> {
  if (!Number.isFinite(id)) return no('Email not found.');
  const admin = adminDb();
  let q = admin.from('outbox').update({ status: 'skipped', last_error: `canceled by ${actor.label}` })
    .eq('id', id).in('template', CLIENT_TEMPLATES).eq('status', 'pending');
  if (tenantId) q = q.eq('tenant_id', tenantId);
  const { data } = await q.select('id, tenant_id, data').maybeSingle();
  if (!data) return no('It already went out (or is going out now), so it can’t be canceled.');
  await admin.from('audit_events').insert({ tenant_id: data.tenant_id, actor: actor.id, actor_label: actor.label, action: 'client_email.canceled', subject: String((data.data as Record<string, string>).subject ?? ''), after: { outbox: id }, prev_hash: '', hash: '' });
  return { ok: true, message: 'Canceled. It won’t go out.' };
}

export type ClientEmailRow = { id: number; template: string; to: string; cc: string; subject: string; test: boolean; status: string; sendAfter: string; sentAt: string | null; attempts: number; error: string | null; providerId: string | null; by: string };

/** A client's recent client emails (tests included), newest first: what's scheduled, sent (with Resend's id) or failed. */
export async function listClientEmails(tenantId: string, limit = 20): Promise<ClientEmailRow[]> {
  const { data } = await adminDb().from('outbox').select('id, template, to_email, data, status, send_after, sent_at, attempts, last_error')
    .eq('tenant_id', tenantId).in('template', CLIENT_TEMPLATES).order('id', { ascending: false }).limit(limit);
  return (data ?? []).map((r) => {
    const d = r.data as Record<string, string>;
    return { id: r.id as number, template: r.template as string, to: r.to_email as string, cc: d.cc ?? '', subject: d.subject ?? '', test: d.test === 'true', status: r.status as string, sendAfter: r.send_after as string, sentAt: (r.sent_at as string) ?? null, attempts: r.attempts as number, error: (r.last_error as string) ?? null, providerId: d.provider_id || null, by: d.by ?? '' };
  });
}

/** The founding-client thank-you (template lifetime_growth): rate, savings and the program's features all come from the
 *  agency's lifetime record (lib/lifetime.ts), so the email matches the dashboard exactly. Fields: note (the personal
 *  paragraphs), subject (optional), sender (optional, "Anthony"). */
export async function scheduleLifetime(f: FormData, actor: Actor, dry = false): Promise<CoreResult> {
  const note = String(f.get('note') ?? '').replace(/\r\n/g, '\n').trim().slice(0, 4000);
  if (!note) return no('Write a short note.');
  if (PLACEHOLDER.test(note + str(f, 'subject', 200))) return no(`The email still has a placeholder: ${(note + str(f, 'subject', 200)).match(PLACEHOLDER)![0]}`);
  const env = envelope(f, actor);
  if ('error' in env) return no(env.error);
  const t = await tenantOf(str(f, 'tenant', 64));
  if (!t) return no('Client not found.');
  if (t.is_sample && !env.test) return no('This is a sample client: send yourself a test instead.');
  const admin = adminDb();
  const { LIFETIME_COLUMNS, lifetimeOf, usd } = await import('./lifetime');
  const { data: row } = await admin.from('tenants').select(LIFETIME_COLUMNS).eq('id', t.id).maybeSingle();
  const life = lifetimeOf(row as never);
  if (!life) return no(`${t.name} has no program for life yet.`);
  const { count: members } = await admin.from('memberships').select('user_id', { count: 'exact', head: true }).eq('tenant_id', t.id);
  if (!env.test && !dry && !members) return no('Invite the client to their dashboard first (People panel): the email’s button opens it.');
  const { data: rec } = await admin.from('agent_records').select('data').eq('tenant_id', t.id).eq('is_current', true).maybeSingle();
  const d = (rec?.data ?? {}) as { contactName?: string; agentName?: string; agencyName?: string };
  const origin = process.env.APP_ORIGIN || 'https://genovus.io';
  const lifetime = {
    first: str(f, 'first', 40) || String(d.contactName || d.agentName || '').split(/\s+/)[0] || '', agency: str(f, 'agency', 120) || d.agencyName || t.name,
    program: life.name, careName: life.careName, note, dashboardUrl: `${origin}/app/${t.slug}`,
    rate: usd(life.rateCents), list: usd(life.listCents), savedMonth: usd(life.savedMonthCents), savedYear: usd(life.savedYearCents),
    waived: life.waivedCents ? usd(life.waivedCents) : undefined, adds: life.adds,
    sender: str(f, 'sender', 60) || undefined, address: await (await import('./consult-followups')).postalAddress(),
  };
  const { lifetimeEmail } = await import('./email-lifetime');
  const subject = str(f, 'subject', 200) || lifetimeEmail(lifetime, origin).subject;
  return queue(t, 'lifetime_growth', { subject: env.test ? `[Test] ${subject}` : subject, lifetime: JSON.stringify(lifetime) }, env, actor, dry);
}
