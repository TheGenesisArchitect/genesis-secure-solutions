'use server';
// Every dashboard write. Each one calls a database function that checks the caller's permission and
// writes the audit log, so the rules hold even if a form is replayed or forged.
// Writes return a result (shown as a toast) instead of redirecting, so the page updates in place and
// keeps the scroll position. Only actions that move you somewhere new (converting an inquiry) redirect.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db } from './supabase/server';
import { buildFrame, slugify, KINDS, STATUSES, listMotionProjects, type Kind } from './motion-projects';
import { quoteUpgrade, careName, careRate, monthEnd, daysInMonth, businessToday, easternAt } from './billing';

export type ActionResult = { ok?: string; err?: string; sticky?: boolean; at: number } | null;

const str = (f: FormData, k: string, max = 2000) => String(f.get(k) ?? '').trim().slice(0, max);
const done = (ok: string, sticky = false): ActionResult => ({ ok, sticky, at: Date.now() });
const fail = (err: string): ActionResult => ({ err, at: Date.now() });

async function call(fn: string, args: Record<string, unknown>, okMsg: string): Promise<ActionResult> {
  const supabase = await db();
  const { error } = await supabase.rpc(fn, args);
  revalidatePath('/', 'layout');
  return error ? fail(error.message) : done(okMsg);
}

export async function moveStage(_: ActionResult, f: FormData) {
  return call('move_stage', { p_tenant: str(f, 'tenant', 64), p_to: str(f, 'stage', 20), p_note: str(f, 'note', 500) || null }, 'Stage updated');
}

export async function setGate(_: ActionResult, f: FormData) {
  return call('set_gate', { p_tenant: str(f, 'tenant', 64), p_kind: str(f, 'kind', 40), p_status: str(f, 'status', 20), p_evidence: str(f, 'evidence', 1000) || null }, 'Gate updated');
}

export async function decideApproval(_: ActionResult, f: FormData) {
  // "Send the proposal and deposit" (a team approval): approving it sends them first; if sending fails, it stays pending.
  if (str(f, 'decision', 30) === 'approved') {
    const { data: a } = await (await db()).from('approvals').select('tenant_id, body, status').eq('id', str(f, 'id', 64)).maybeSingle();
    if (a?.status === 'pending' && (a.body as { action?: string } | null)?.action === 'send_report') {
      const { sendReport } = await import('./monthly-report');
      const r = await sendReport(a.tenant_id as string, String((a.body as { period?: string }).period ?? ''), process.env.APP_ORIGIN || 'https://genovus.io');
      if ('err' in r) return fail(r.err);
      return call('decide_approval', { p_id: str(f, 'id', 64), p_decision: 'approved', p_note: str(f, 'note') || null }, r.ok);
    }
    // Upgrade notes and their check-backs (lib/upgrade-notes.ts): approving sends; if sending fails, it stays pending.
    const act = (a?.body as { action?: string } | null)?.action;
    if (a?.status === 'pending' && (act === 'send_upgrade_note' || act === 'send_checkback')) {
      const { sendNote, sendCheckBack } = await import('./upgrade-notes');
      const id = String((a.body as { note?: string }).note ?? '');
      const origin = process.env.APP_ORIGIN || 'https://genovus.io';
      const r = act === 'send_upgrade_note' ? await sendNote(id, origin) : await sendCheckBack(id, origin);
      if ('err' in r) return fail(r.err);
      return call('decide_approval', { p_id: str(f, 'id', 64), p_decision: 'approved', p_note: str(f, 'note') || null }, r.ok);
    }
    if (a?.status === 'pending' && (a.body as { action?: string } | null)?.action === 'send_proposal') {
      const { sendProposal } = await import('./proposal-send');
      const r = await sendProposal(a.tenant_id as string);
      if ('err' in r) return fail(r.err);
      return call('decide_approval', { p_id: str(f, 'id', 64), p_decision: 'approved', p_note: str(f, 'note') || null }, r.ok);
    }
  }
  const r = await call('decide_approval', { p_id: str(f, 'id', 64), p_decision: str(f, 'decision', 30), p_note: str(f, 'note') || null },
    str(f, 'decision', 30) === 'approved' ? 'Approved' : 'Changes requested');
  // Changes asked on an upgrade note (or its check-back): it goes back to editing, so it can be queued again.
  if (r?.ok && str(f, 'decision', 30) !== 'approved') {
    const { data: a } = await (await db()).from('approvals').select('body').eq('id', str(f, 'id', 64)).maybeSingle();
    const b = a?.body as { action?: string; note?: string } | null;
    if (b?.note && (b.action === 'send_upgrade_note' || b.action === 'send_checkback')) {
      const { adminDb } = await import('./supabase/admin');
      if (b.action === 'send_upgrade_note') await adminDb().from('upgrade_notes').update({ status: 'draft' }).eq('id', b.note).eq('status', 'queued');
      else await adminDb().from('upgrade_notes').update({ check_back_status: 'draft' }).eq('id', b.note).eq('check_back_status', 'queued');
    }
  }
  return r;
}

export async function createCareRequest(_: ActionResult, f: FormData) {
  return call('create_care_request', { p_tenant: str(f, 'tenant', 64), p_kind: str(f, 'kind', 20), p_title: str(f, 'title', 140), p_detail: str(f, 'detail', 4000) || null },
    'Request sent. The Genovus team will pick it up.');
}

export async function setCareStatus(_: ActionResult, f: FormData) {
  return call('set_care_status', { p_id: str(f, 'id', 64), p_status: str(f, 'status', 30) }, 'Request updated');
}

export async function setInquiryStatus(_: ActionResult, f: FormData) {
  return call('set_inquiry_status', { p_id: str(f, 'id', 64), p_status: str(f, 'status', 20) }, 'Inquiry updated');
}

export async function convertInquiry(_: ActionResult, f: FormData): Promise<ActionResult> {
  const slug = str(f, 'slug', 64).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  const supabase = await db();
  const { error } = await supabase.rpc('convert_inquiry', { p_id: str(f, 'id', 64), p_slug: slug });
  revalidatePath('/', 'layout');
  if (error) return fail(error.message.includes('duplicate') ? 'That client address is taken; pick another.' : error.message);
  redirect(`/console/clients/${slug}?ok=${encodeURIComponent('Client created in Consult with a draft record')}`);
}

/** What came up on a consultation (the objection key from data/consult-guide.ts and a call note; migration 0089). */
export async function saveConsultNotes(_: ActionResult, f: FormData): Promise<ActionResult> {
  const r = await call('set_consult_notes', { p_invite: str(f, 'invite', 64), p_objection: str(f, 'objection', 20) || null, p_note: str(f, 'note', 2000) || null }, 'Saved to the consultation.');
  revalidatePath('/console/consults', 'layout');
  return r;
}

export async function saveRecord(_: ActionResult, f: FormData) {
  let data: unknown;
  try {
    data = JSON.parse(str(f, 'data', 50_000));
  } catch {
    return fail('The record is not valid JSON');
  }
  return call('save_agent_record', { p_tenant: str(f, 'tenant', 64), p_data: data, p_note: str(f, 'note', 500) || null }, 'New record version saved');
}

/** Issue a welcome-package link for a database client. The full link is shown once; only its hash is kept. */
export async function issueWelcomeLink(_: ActionResult, f: FormData): Promise<ActionResult> {
  const tenant = str(f, 'tenant', 64);
  const supabase = await db();
  const { data: allowed } = await supabase.rpc('has_role', { roles: ['admin', 'account_lead'] });
  if (!allowed) return fail('Only an admin or account lead can issue a welcome link.');
  const { randomBytes, createHash } = await import('node:crypto');
  const { adminDb } = await import('./supabase/admin');
  const token = randomBytes(16).toString('base64url');
  const full = createHash('sha256').update(token).digest('hex');
  const { data: auth } = await supabase.auth.getUser();
  const admin = adminDb();
  // A reissued link keeps the first link's storage key, so the client's saved setup progress carries over.
  const { data: first } = await admin.from('client_links').select('key16').eq('tenant_id', tenant).order('created_at').limit(1).maybeSingle();
  await admin.from('client_links').update({ revoked_at: new Date().toISOString() }).eq('tenant_id', tenant).is('revoked_at', null);
  const { error } = await admin.from('client_links').insert({ tenant_id: tenant, token_hash: full, key16: first?.key16 ?? full.slice(0, 16), created_by: auth.user?.id ?? null });
  if (error) return fail('The link could not be created.');
  await admin.from('audit_events').insert({ tenant_id: tenant, actor: auth.user?.id ?? null, actor_label: auth.user?.email ?? 'staff', action: 'welcome.link', subject: 'welcome link issued', prev_hash: '', hash: '' });
  revalidatePath('/', 'layout');
  return done(`Welcome link ready (shown once, copy it now): /welcome/${token}`, true);
}

/** Approve every listed team item in one go. Each still goes through decide_approval (role check + audit). */
export async function bulkApprove(_: ActionResult, f: FormData): Promise<ActionResult> {
  let ids = f.getAll('id').map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 200);
  const supabase = await db();
  // Never in bulk: anything that sends money matters to a client (a proposal and deposit) takes its own tap.
  const { data: own } = await supabase.from('approvals').select('id').in('id', ids).in('body->>action', ['send_proposal', 'send_report', 'send_upgrade_note', 'send_checkback']);
  ids = ids.filter((x) => !(own ?? []).some((o) => o.id === x));
  let ok = 0;
  const errors = new Set<string>();
  for (const id of ids) {
    const { error } = await supabase.rpc('decide_approval', { p_id: id, p_decision: 'approved', p_note: 'Approved in bulk: passed every rule' });
    if (error) errors.add(error.message);
    else ok++;
  }
  revalidatePath('/', 'layout');
  return errors.size ? fail(`Approved ${ok} of ${ids.length}. ${[...errors].join(' ')}`) : done(`Approved ${ok} item${ok === 1 ? '' : 's'}.`);
}

// ---------- billing (Mercury) ----------
const cents = (v: string) => Math.round(Number(v.replace(/[$,\s]/g, '')) * 100);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dateOr = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00Z') : new Date(businessToday() + 'T00:00:00Z'));
const fmt = (c: number) => (c < 0 ? '−' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Deposit, balance, care or a custom ("Other") invoice with up to three line items. */
export async function createInvoice(_: ActionResult, f: FormData): Promise<ActionResult> {
  const kind = str(f, 'kind', 20);
  const lines = [1, 2, 3].map((i) => ({ label: str(f, `line${i}`, 120), cents: cents(str(f, `amount${i}`, 20) || '0') })).filter((l) => l.label && l.cents);
  const amount = lines.length ? lines.reduce((s, l) => s + l.cents, 0) : cents(str(f, 'amount', 20) || '0');
  if (!(amount > 0)) return fail('Enter an amount (or line items) above zero.');
  if (kind === 'custom' && !str(f, 'note', 300) && !lines.length) return fail('Describe the custom invoice.');
  return call('create_invoice', {
    p_tenant: str(f, 'tenant', 64), p_kind: kind, p_amount_cents: amount, p_note: str(f, 'note', 300) || null, p_due: str(f, 'due', 10) || null,
    p_lines: lines,
  }, 'Invoice drafted. Add its Mercury payment link to send it.');
}

export async function createUpgradeInvoice(_: ActionResult, f: FormData): Promise<ActionResult> {
  const tenant = str(f, 'tenant', 64), to = str(f, 'to', 20), on = dateOr(str(f, 'on', 10));
  const supabase = await db();
  const [{ data: t }, { data: paid }] = await Promise.all([
    supabase.from('tenants').select('plan, care_active, care_rate_cents').eq('id', tenant).single(),
    supabase.from('invoices').select('amount_cents, kind, status').eq('tenant_id', tenant).in('kind', ['deposit', 'balance', 'upgrade']),
  ]);
  if (!t) return fail('Client not found.');
  const setupPaid = (paid ?? []).filter((i) => i.status === 'paid').reduce((s, i) => s + i.amount_cents, 0);
  const unpaid = (paid ?? []).filter((i) => i.kind !== 'upgrade' && (i.status === 'draft' || i.status === 'open')).reduce((s, i) => s + i.amount_cents, 0);
  const q = quoteUpgrade(t, setupPaid, to, on, unpaid);
  if (!q) return fail('Pick Growth or Premium.');
  if (q.total <= 0) return fail('Nothing to charge: what they have paid already covers this plan.');
  // The upgrade replaces any unpaid setup invoice. One already sent through Mercury is cancelled there first,
  // so it can never be paid by mistake; one sent by a pasted link must be cancelled in Mercury by hand.
  const { data: superseded } = await supabase.from('invoices').select('id, number, status, mercury_invoice_id').eq('tenant_id', tenant).in('kind', ['deposit', 'balance']).eq('status', 'open');
  const byHand = (superseded ?? []).filter((i) => !i.mercury_invoice_id);
  for (const i of (superseded ?? []).filter((i) => i.mercury_invoice_id)) {
    const { cancelInvoice } = await import('./mercury');
    try {
      await cancelInvoice(i.mercury_invoice_id!);
      const { adminDb } = await import('./supabase/admin');
      await adminDb().from('invoices').update({ mercury_status: 'Cancelled', mercury_synced_at: new Date().toISOString() }).eq('id', i.id);
    } catch (e) { return fail(`Upgrade not drafted: ${i.number ?? 'the open balance'} could not be cancelled in Mercury (${e instanceof Error ? e.message : 'error'}).`); }
  }
  return call('create_upgrade', {
    p_tenant: tenant, p_to: to, p_amount_cents: q.total, p_note: `Upgrade to ${q.plan.name}, effective ${iso(on)}`, p_due: iso(new Date(on.getTime() + 7 * 86_400_000)),
    p_lines: q.lines,
  }, `Upgrade to ${q.plan.name} drafted: ${fmt(q.total)}${unpaid ? `; the unpaid ${fmt(unpaid)} setup balance is retired` : ''}${byHand.length ? `. Cancel ${byHand.map((i) => i.number ?? 'the balance invoice').join(', ')} in Mercury too: it was sent by link` : ''}. Send it from Invoices; the client gets the upgrade email with the pay link.`);
}

/** Start monthly care: plan, rate and start date; the first month is prorated to month end. */
export async function startCare(_: ActionResult, f: FormData): Promise<ActionResult> {
  const tenant = str(f, 'tenant', 64), plan = str(f, 'plan', 20), start = dateOr(str(f, 'start', 10));
  let rate = careRate[plan];
  if (!rate) return fail('Pick a care plan.');
  // A program for life keeps its locked rate (lib/lifetime.ts, migration 0109): never the list price.
  const { data: lt } = await (await db()).from('tenants').select('lifetime_plan, lifetime_rate_cents').eq('id', tenant).maybeSingle();
  if (lt?.lifetime_plan === plan && lt.lifetime_rate_cents != null) rate = lt.lifetime_rate_cents;
  const dim = daysInMonth(start), left = dim - start.getUTCDate() + 1;
  const first = Math.round((rate * left) / dim);
  const r = await call('start_care', { p_tenant: tenant, p_care: careName[plan], p_rate_cents: rate, p_start: iso(start), p_first_cents: first, p_first_end: iso(monthEnd(start)) },
    `${careName[plan]} started ${iso(start)}: first month ${fmt(first)} (${left} of ${dim} days) drafted; ${fmt(rate)} drafts on the 1st of each month.`);
  if (r?.ok && f.get('autosend') === 'on') await call('set_care_autosend', { p_tenant: tenant, p_on: true }, '');
  return r;
}

export async function stopCare(_: ActionResult, f: FormData) {
  return call('stop_care', { p_tenant: str(f, 'tenant', 64), p_end: str(f, 'end', 10) || businessToday() }, 'Care stopped. Past invoices stay on record.');
}

export async function publishInvoice(_: ActionResult, f: FormData) {
  return call('publish_invoice', { p_id: str(f, 'id', 64), p_pay_url: str(f, 'pay_url', 500), p_number: str(f, 'number', 40) || null, p_due: str(f, 'due', 10) || null },
    'Invoice sent: it is in the client’s Billing page and they get an email.');
}

export async function markInvoicePaid(_: ActionResult, f: FormData) {
  return call('mark_invoice_paid', { p_id: str(f, 'id', 64), p_via: str(f, 'via', 60) || 'Mercury', p_paid_on: str(f, 'paid_on', 10) || businessToday() }, 'Payment recorded.');
}

export async function voidInvoice(_: ActionResult, f: FormData): Promise<ActionResult> {
  const id = str(f, 'id', 64);
  const supabase = await db();
  const { data: allowed } = await supabase.rpc('has_role', { roles: ['admin'] });
  if (!allowed) return fail('Only an admin can void an invoice.');
  const { data: inv } = await supabase.from('invoices').select('mercury_invoice_id, status').eq('id', id).single();
  // Cancel in Mercury first, so the client can never pay an invoice we have voided.
  if (inv?.mercury_invoice_id && inv.status === 'open') {
    const { cancelInvoice } = await import('./mercury');
    try { await cancelInvoice(inv.mercury_invoice_id); } catch (e) { return fail(`Not voided: ${e instanceof Error ? e.message : 'Mercury did not cancel it'}`); }
  }
  return call('void_invoice', { p_id: id }, inv?.mercury_invoice_id ? 'Invoice voided here and cancelled in Mercury.' : 'Invoice voided.');
}

// ---------- Mercury connection ----------
/** Credit the person who clicked: the Mercury steps themselves are logged as "Mercury". */
async function staffNote(invoiceId: string, action: string, subject: string) {
  const supabase = await db();
  const { data: auth } = await supabase.auth.getUser();
  const { adminDb } = await import('./supabase/admin');
  const admin = adminDb();
  const { data: inv } = await admin.from('invoices').select('tenant_id').eq('id', invoiceId).single();
  const { data: st } = await admin.from('staff').select('display_name').eq('user_id', auth.user?.id ?? '').maybeSingle();
  await admin.from('audit_events').insert({ tenant_id: inv?.tenant_id ?? null, actor: auth.user?.id ?? null, actor_label: st?.display_name ?? auth.user?.email ?? 'staff', action, subject, prev_hash: '', hash: '' });
}
async function staffBilling() {
  const supabase = await db();
  const { data } = await supabase.rpc('has_role', { roles: ['admin', 'account_lead'] });
  return Boolean(data);
}

/** Create the draft in Mercury and send it: the client gets our email with the Mercury pay link. */
export async function sendViaMercury(_: ActionResult, f: FormData): Promise<ActionResult> {
  if (!(await staffBilling())) return fail('Only an admin or account lead can send an invoice.');
  const id = str(f, 'id', 64), due = str(f, 'due', 10);
  const { pushInvoice } = await import('./mercury');
  try {
    const r = await pushInvoice(id, due);
    await staffNote(id, 'invoice.send', `${r.number} sent through Mercury`);
    revalidatePath('/', 'layout');
    return done(`${r.number} created in Mercury and sent: the client has the pay link by email and on their Billing page.`);
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Mercury did not accept the invoice.');
  }
}

export async function learnMercuryPayUrl(_: ActionResult, f: FormData): Promise<ActionResult> {
  const supabase = await db();
  const { data: admin } = await supabase.rpc('has_role', { roles: ['admin'] });
  if (!admin) return fail('Only an admin can change the Mercury connection.');
  const { learnPayUrl } = await import('./mercury');
  try {
    const t = await learnPayUrl(str(f, 'link', 500));
    revalidatePath('/', 'layout');
    return done(`Pay-link format saved: ${t}`);
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Could not read that link.');
  }
}

export async function setCareAutosend(_: ActionResult, f: FormData) {
  const on = str(f, 'on', 5) === 'true';
  return call('set_care_autosend', { p_tenant: str(f, 'tenant', 64), p_on: on },
    on ? 'Monthly care invoices will be created and sent through Mercury automatically.' : 'Monthly care invoices will wait for you to send them.');
}

export async function deleteInvoice(_: ActionResult, f: FormData) {
  return call('delete_invoice', { p_id: str(f, 'id', 64) }, 'Draft removed.');
}

// ---------- Growth & financials (house account) ----------
export async function addExpense(_: ActionResult, f: FormData) {
  const amount = cents(str(f, 'amount', 20) || '0');
  if (!(amount > 0)) return fail('Enter an amount above zero.');
  return call('add_expense', {
    p_on: str(f, 'on', 10) || businessToday(), p_category: str(f, 'category', 20), p_vendor: str(f, 'vendor', 80), p_amount_cents: amount,
    p_recurring: f.get('recurring') === 'on', p_campaign: str(f, 'campaign', 64) || null, p_note: str(f, 'note', 300),
  }, `Expense recorded: ${str(f, 'vendor', 80)} ${fmt(amount)}.`);
}

export async function deleteExpense(_: ActionResult, f: FormData) {
  return call('delete_expense', { p_id: str(f, 'id', 64) }, 'Expense removed.');
}

// ---------- Genovus campaigns (house account) ----------
export async function saveCampaign(_: ActionResult, f: FormData) {
  const slug = str(f, 'slug', 41).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  const budget = str(f, 'budget', 20);
  return call('save_campaign', {
    p_slug: slug, p_name: str(f, 'name', 120), p_channel: str(f, 'channel', 20), p_segment: str(f, 'segment', 30), p_carrier: str(f, 'carrier', 40),
    p_status: str(f, 'status', 10) || 'draft', p_starts: str(f, 'starts', 10) || null, p_ends: str(f, 'ends', 10) || null,
    p_budget_cents: budget ? Math.round(Number(budget.replace(/[$,\s]/g, '')) * 100) : null, p_notes: str(f, 'notes', 1000),
  }, `Campaign “${slug}” saved.`);
}

// ---------- Helix notes (from vision tours) ----------
const NOTE_DONE: Record<string, string> = { in_progress: 'Note started.', done: 'Note marked done.', dismissed: 'Note dismissed.', new: 'Note reopened.' };
export async function setHelixNote(_: ActionResult, f: FormData) {
  const status = str(f, 'status', 20);
  return call('set_helix_note_status', { p_id: str(f, 'id', 64), p_status: status }, NOTE_DONE[status] ?? 'Note updated.');
}

export async function handOffHelixNote(_: ActionResult, f: FormData) {
  const { requireStaff } = await import('./session');
  const { handOffNote } = await import('./helix-notes');
  const v = await requireStaff();
  const r = await handOffNote(str(f, 'id', 64), { userId: v.userId, name: v.staff.name });
  revalidatePath('/console/helix');
  return r.ok ? done('Handed to the build agent: the draft plan appears here in a few seconds.') : fail(r.error ?? 'Hand-off failed.');
}

// ---------- Follow-ups (agency reminders) ----------
const LEAD_DONE: Record<string, string> = { new: 'Moved back to new.', contacted: 'Marked contacted.', booked: 'Marked booked.', quoted: 'Marked quoted.', won: 'Marked bound. Nice.', lost: 'Marked lost.' };
export async function updateLead(_: ActionResult, f: FormData) {
  const status = str(f, 'status', 12);
  return call('update_lead', { p_id: str(f, 'id', 64), p_status: status, p_note: str(f, 'note', 2000) }, LEAD_DONE[status] ?? 'Saved.');
}

/** Confirm the consult time a visitor picked on the agency's site (it lands on the calendar as booked). */
export async function confirmRequestedTime(_: ActionResult, f: FormData) {
  const id = str(f, 'id', 64);
  const { data: l } = await (await db()).from('leads').select('requested_for').eq('id', id).maybeSingle();
  if (!l?.requested_for) return fail('That lead has no requested time.');
  const when = new Date(l.requested_for).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
  return call('book_lead', { p_id: id, p_when: l.requested_for, p_note: 'Confirmed the time they picked on the website' }, `Booked for ${when}. It’s on your calendar.`);
}

/** How a lead ended up: quoted, bound (stored as won) with premium and lines, or lost with the reason and their renewal
 * date (which puts call tasks 45, 30 and 15 days before it on the calendar). */
export async function recordOutcome(_: ActionResult, f: FormData) {
  const status = str(f, 'status', 10);
  const dollars = Number(str(f, 'premium', 12).replace(/[$,\s]/g, ''));
  const p = {
    premium_cents: Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : null,
    lines: f.getAll('lines').map(String).slice(0, 10),
    lost_reason: str(f, 'reason', 20) || null,
    x_date: str(f, 'x_date', 10) || null,
    note: str(f, 'note', 2000) || null,
  };
  const supabase = await db();
  const { data, error } = await supabase.rpc('record_outcome', { p_id: str(f, 'id', 64), p_status: status, p });
  revalidatePath('/', 'layout');
  if (error) return fail(error.message);
  const tasks = Number(data ?? 0);
  return done(status === 'won' ? 'Marked bound. Nice.' : status === 'quoted' ? 'Marked quoted.' : `Marked lost.${tasks ? ` ${tasks} renewal call${tasks === 1 ? '' : 's'} on the calendar.` : ''}`);
}

/** The person asked the office to stop: every consent they gave this agency is revoked (the engine won't reach them). */
export async function revokeLeadConsent(_: ActionResult, f: FormData) {
  const via = str(f, 'via', 12);
  return call('revoke_lead_consent', { p_lead: str(f, 'id', 64), p_via: ['stop', 'unsubscribe', 'call', 'email', 'staff', 'other'].includes(via) ? via : 'other' },
    'Recorded. Genovus won’t reach out to them again for this office.');
}

/** Ask a customer the office won for a Google review, by email (the same ask for every customer, once). */
export async function askForReview(_: ActionResult, f: FormData) {
  const supabase = await db();
  const { data, error } = await supabase.rpc('request_review', { p_lead: str(f, 'id', 64) });
  revalidatePath('/', 'layout');
  return error ? fail(error.message) : done(`Review request sent to ${data}.`);
}

/** Book a consult for a lead: the day and time are the office's (Eastern), passed to Postgres with the zone name. */
export async function bookLead(_: ActionResult, f: FormData) {
  const day = str(f, 'day', 10), time = str(f, 'time', 5) || '10:00';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return fail('Pick a day and time.');
  return call('book_lead', { p_id: str(f, 'id', 64), p_when: `${day} ${time} America/New_York`, p_note: str(f, 'note', 2000) }, `Booked for ${day} at ${time}. It’s on your calendar.`);
}

export async function addFollowUp(_: ActionResult, f: FormData) {
  return call('add_follow_up', { p_tenant: str(f, 'tenant', 64), p_who: str(f, 'who', 120), p_reason: str(f, 'reason', 300), p_due: str(f, 'due', 10) || null, p_at: str(f, 'at', 5) },
    `Follow-up saved for ${str(f, 'due', 10) === businessToday() ? 'today' : str(f, 'due', 10)}.`);
}

export async function updateFollowUp(_: ActionResult, f: FormData) {
  const status = str(f, 'status', 10) || 'open';
  const due = str(f, 'due', 10) || null;
  return call('update_follow_up', { p_id: str(f, 'id', 64), p_status: status, p_due: due }, status === 'done' ? 'Done. Nice.' : due ? 'Moved.' : 'Reopened.');
}

// ---------- Booking from the calendar (a partner visit or a lead's consult) ----------
// The Calendar's booking panel: an open time Helix suggested (or the person picked) becomes a partner visit (the
// partner moves to "visit booked") or a lead's consult. Times are the office's (Eastern).
export async function bookFromCalendar(_: ActionResult, f: FormData) {
  const target = str(f, 'target', 60), day = str(f, 'day', 10), time = str(f, 'time', 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return fail('Pick a day and a time.');
  const [kind, id] = target.split(':');
  const label = new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const [h, m] = time.split(':').map(Number), clock = `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  if (kind === 'partner') {
    const { easternIso } = await import('./agency-calendar');
    const who = str(f, 'contact', 120), business = str(f, 'business', 120);
    // The business name the person confirmed here becomes the agency's own record of this partner.
    if (business) await (await db()).rpc('set_partner_name', { p_id: id, p_name: business });
    return call('log_partner', { p_id: id, p_kind: 'call', p_status: 'meeting', p_note: who ? `Visit with ${who}` : 'Visit booked', p_next: easternIso(day, time), p_contact: who ? { name: who } : {} }, `Visit booked for ${label} at ${clock}. It’s on your calendar.`);
  }
  if (kind === 'lead') return call('book_lead', { p_id: id, p_when: `${day} ${time} America/New_York`, p_note: str(f, 'note', 2000) }, `Consult booked for ${label} at ${clock}. It’s on your calendar.`);
  return fail('Pick who the booking is with.');
}

// ---------- Calendar events (meetings) ----------
// Times are the office's (Eastern); the database turns day + HH:MM into an instant. Invites are Genovus staff only.
export async function addEvent(_: ActionResult, f: FormData) {
  const day = str(f, 'day', 10), start = str(f, 'start', 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(start)) return fail('Pick a day and a start time.');
  return call('add_event', { p_tenant: str(f, 'tenant', 64), p_title: str(f, 'title', 160), p_day: day, p_start: start, p_end: str(f, 'end', 5), p_location: str(f, 'location', 200), p_notes: str(f, 'notes', 1000), p_attendees: str(f, 'attendees', 2200) },
    `${str(f, 'title', 160) || 'Event'} is on the calendar for ${day === businessToday() ? 'today' : day} at ${start}.`);
}

export async function moveEvent(_: ActionResult, f: FormData) {
  const day = str(f, 'day', 10), start = str(f, 'start', 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail('Pick the new day.');
  return call('move_event', { p_id: str(f, 'id', 64), p_day: day, p_start: start, p_end: str(f, 'end', 5) }, `Moved to ${day}${start ? ` at ${start}` : ''}.`);
}

export async function cancelEvent(_: ActionResult, f: FormData) {
  return call('cancel_event', { p_id: str(f, 'id', 64) }, 'Cancelled. It’s off the calendar.');
}

export async function sendEventInvite(_: ActionResult, f: FormData) {
  const supabase = await db();
  const { data, error } = await supabase.rpc('send_event_invite', { p_id: str(f, 'id', 64) });
  revalidatePath('/', 'layout');
  if (error) return fail(error.message);
  const n = Number(data ?? 0);
  return done(n ? `Invite queued for ${n} ${n === 1 ? 'person' : 'people'}. It goes out within a minute.` : 'Everyone already has this version of the invite.');
}

// ---------- Helix notes (agency) ----------
export async function agencyAddHelixNote(_: ActionResult, f: FormData) {
  const kind = str(f, 'kind', 20) || 'action_item';
  return call('agency_add_helix_note', { p_tenant: str(f, 'tenant', 64), p_kind: kind, p_text: str(f, 'text', 600) }, kind === 'question' ? 'Sent to the Genovus team. Helix will learn the answer.' : 'Noted. Helix will remember.');
}

export async function agencySetHelixNote(_: ActionResult, f: FormData) {
  const status = str(f, 'status', 12) || 'done';
  return call('agency_set_helix_note', { p_id: str(f, 'id', 64), p_status: status }, status === 'done' ? 'Done.' : status === 'dismissed' ? 'Dismissed.' : 'Reopened.');
}

export async function agencyHelixNoteFollowUp(_: ActionResult, f: FormData) {
  return call('agency_helix_note_follow_up', { p_id: str(f, 'id', 64), p_who: str(f, 'who', 120), p_due: str(f, 'due', 10) || null }, 'Added to tomorrow’s follow-ups.');
}

// ---------- Genovus Studio ----------
export async function studioUpdateShot(_: ActionResult, f: FormData) {
  return call('studio_update_shot', { p_id: str(f, 'id', 64), p_status: str(f, 'status', 20), p_take_url: str(f, 'take', 500), p_notes: str(f, 'notes', 1000) }, 'Shot updated.');
}

export async function studioSetEpisode(_: ActionResult, f: FormData) {
  const status = str(f, 'status', 20);
  return call('studio_set_episode', { p_id: str(f, 'id', 64), p_status: status, p_final_url: str(f, 'final', 500) },
    status === 'approved' ? 'Episode approved: this exact render can now be posted.' : `Episode moved to ${status}.`);
}

export async function studioSavePost(_: ActionResult, f: FormData) {
  const when = str(f, 'when', 30);
  return call('studio_save_post', { p_id: str(f, 'id', 64), p_caption: str(f, 'caption', 2200), p_title: str(f, 'title', 100), p_scheduled: when ? easternAt(when).toISOString() : null }, 'Post saved (back to draft for approval).');
}

export async function studioApprovePost(_: ActionResult, f: FormData) {
  return call('studio_approve_post', { p_id: str(f, 'id', 64) }, 'Approved. Publish it on the platform, then record the live link here.');
}

export async function studioMarkPosted(_: ActionResult, f: FormData) {
  return call('studio_mark_posted', { p_id: str(f, 'id', 64), p_url: str(f, 'url', 500), p_ai_label: f.get('ai') === 'on' }, 'Recorded as live. 🎬');
}

// Re-dates the demo agency's follow-ups around today, so the app capture for the Studio always shows a full
// “Tomorrow” list. Sample agency only.
export async function resetDemoFollowUps(_: ActionResult) {
  const { requireStaff } = await import('./session');
  await requireStaff();
  const { adminDb } = await import('./supabase/admin');
  const season = (await import('@/data/studio-season1.json')).default as { demo_follow_ups: { who: string; reason: string; day: number; at: string; priority?: boolean }[] };
  const admin = adminDb();
  const { data: t } = await admin.from('tenants').select('id, is_sample').eq('slug', 'demo-brooks').maybeSingle();
  if (!t?.is_sample) return fail('The demo agency (demo-brooks) is missing.');
  const today = businessToday();
  const day = (n: number) => { const x = new Date(`${today}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  await admin.from('follow_ups').delete().eq('tenant_id', t.id);
  const { error } = await admin.from('follow_ups').insert(season.demo_follow_ups.map((d) => ({ tenant_id: t.id, who: d.who, reason: d.reason, due_on: day(d.day), due_at: d.at, priority: Boolean(d.priority) })));
  revalidatePath('/', 'layout');
  return error ? fail(error.message) : done('Demo follow-ups reset: tomorrow’s list is ready to film.');
}

export async function studioChooseTake(_: ActionResult, f: FormData) {
  return call('studio_choose_take', { p_id: str(f, 'id', 64) }, 'Take chosen for the edit.');
}

export async function studioSetCanonical(_: ActionResult, f: FormData) {
  return call('studio_set_canonical', { p_id: str(f, 'id', 64) }, 'This sheet is now the character’s reference for every shot.');
}

/** An episode's shot budget (how many distinct shots it may generate), set in the pitch. Admins only. */
export async function studioSetShotBudget(_: ActionResult, f: FormData) {
  const { requireStaff } = await import('./session');
  const viewer = await requireStaff();
  if (viewer.staff?.role !== 'admin') return fail('Only an admin can change a shot budget.');
  const code = str(f, 'code', 40);
  const n = Math.floor(Number(str(f, 'budget', 4)));
  if (!/^[a-z0-9-]+$/.test(code) || !(n >= 1 && n <= 60)) return fail('Use a whole number from 1 to 60.');
  const { adminDb } = await import('./supabase/admin');
  const { error } = await adminDb().from('app_settings').upsert({ key: `studio_shot_budget:${code}`, value: String(n), updated_at: new Date().toISOString() });
  revalidatePath(`/console/studio/${code}`);
  return error ? fail(error.message) : done(`Shot budget for this episode: ${n}.`);
}

/** The Gemini account's Veo rate limits (from its AI Studio rate-limit page), so the Studio schedules inside them. Admins only. */
export async function studioSetVeoLimits(_: ActionResult, f: FormData) {
  const { requireStaff } = await import('./session');
  const viewer = await requireStaff();
  if (viewer.staff?.role !== 'admin') return fail('Only an admin can change the Veo limits.');
  const n = (k: string) => Math.floor(Number(str(f, k, 6)));
  const rpm = n('rpm'), rpd = n('rpd'), srpm = n('std_rpm'), srpd = n('std_rpd');
  const okPair = (m: number, d: number) => m >= 1 && m <= 100 && d >= 1 && d <= 10000;
  if (!okPair(rpm, rpd) || !okPair(srpm, srpd)) return fail('Use whole numbers: per minute 1–100, per day 1–10,000.');
  const { adminDb } = await import('./supabase/admin');
  const at = new Date().toISOString();
  const { error } = await adminDb().from('app_settings').upsert([{ key: 'studio_veo_rpm', value: String(rpm), updated_at: at }, { key: 'studio_veo_rpd', value: String(rpd), updated_at: at }, { key: 'studio_veo_std_rpm', value: String(srpm), updated_at: at }, { key: 'studio_veo_std_rpd', value: String(srpd), updated_at: at }]);
  revalidatePath('/console/studio');
  return error ? fail(error.message) : done(`Veo limits saved: Fast ${rpm}/min · ${rpd}/day, standard ${srpm}/min · ${srpd}/day. The Studio schedules inside them.`);
}

export async function studioSetBudget(_: ActionResult, f: FormData) {
  const dollars = (k: string) => Math.round(Number(str(f, k, 12).replace(/[$,\s]/g, '') || '0') * 100);
  return call('studio_set_budget', { p_cap_cents: dollars('cap'), p_approval_cents: dollars('approval') }, 'Studio budget updated.');
}

/** Registers a file the browser uploaded straight to storage: a take for a capture shot, or an episode's final cut. */
export async function studioRegisterUpload(kind: 'take' | 'final', target: string, pathname: string, sha256: string): Promise<ActionResult> {
  const supabase = await db();
  const { error } = kind === 'take'
    ? await supabase.rpc('studio_add_upload_take', { p_shot: target, p_blob: pathname })
    : await supabase.rpc('studio_set_final', { p_episode: target, p_blob: pathname, p_sha256: sha256 });
  revalidatePath('/', 'layout');
  return error ? fail(error.message) : done(kind === 'take' ? 'Recording added as a take.' : 'Final cut uploaded. Review it, then approve.');
}

/** Start (with a spending ceiling) or pause the SWIS™ autopilot on an episode. */
export async function studioSetAutopilot(_: ActionResult, f: FormData) {
  const on = f.get('on') === '1';
  const ceiling = Math.round(Number(str(f, 'ceiling', 12).replace(/[$,\s]/g, '') || '0') * 100);
  return call('studio_set_autopilot', { p_episode: str(f, 'episode', 64), p_on: on, p_ceiling_cents: on ? ceiling : null }, on ? `Autopilot on, up to ${(ceiling / 100).toFixed(2)}. It advances every minute.` : 'Autopilot paused.');
}

/** A director's override of the Creative Court's verdict, with the reason that calibrates the Court. */
export async function studioCourtOverride(_: ActionResult, f: FormData) {
  return call('studio_court_override', { p_take: str(f, 'id', 64), p_verdict: str(f, 'verdict', 20), p_reason: str(f, 'reason', 500) }, 'Override recorded: it calibrates the Court.');
}

export async function studioChooseFrame(_: ActionResult, f: FormData) {
  return call('studio_choose_frame', { p_id: str(f, 'id', 64) }, 'Frame set: the next take animates it.');
}

export async function studioChooseArt(_: ActionResult, f: FormData) {
  return call('studio_choose_art', { p_id: str(f, 'id', 64) }, 'Thumbnail set for every post of this episode.');
}

// ---------- Trend Remix (sources and rights) ----------
export async function studioSaveSource(_: ActionResult, f: FormData) {
  return call('studio_save_source', {
    p_id: str(f, 'id', 64) || null, p_url: str(f, 'url', 500), p_platform: str(f, 'platform', 20) || 'other', p_creator: str(f, 'creator', 80),
    p_title: str(f, 'title', 120) || 'Viral moment', p_route: str(f, 'route', 20) || 'inspired', p_episode: str(f, 'episode', 64) || null, p_notes: str(f, 'notes', 1000),
  }, 'Saved to the trend board.');
}

export async function studioSourceRights(_: ActionResult, f: FormData) {
  const flag = (k: string) => (f.has(k) ? f.get(k) === 'on' || f.get(k) === 'true' : null);
  return call('studio_source_rights', {
    p_id: str(f, 'id', 64), p_remix_allowed: f.has('remix_set') ? f.get('remix') === 'on' : null,
    p_license_status: str(f, 'license', 20) || null, p_license_blob: null, p_attested: f.has('attest_set') ? flag('attest') ?? false : null,
  }, 'Rights updated.');
}

export async function studioSetPostMethod(_: ActionResult, f: FormData) {
  const v = str(f, 'how', 120); // "upload" or "stitch:<source id>" / "remix:<source id>"
  const [method, source] = v.split(':');
  return call('studio_set_post_method', { p_post: str(f, 'id', 64), p_method: method || 'upload', p_source: source || null }, method === 'upload' ? 'Posting as an upload.' : `Posting as a ${method === 'stitch' ? 'Stitch' : 'Remix'} of the source.`);
}

/** Registers a creator's written permission the browser uploaded straight to storage. */
export async function studioRegisterLicense(sourceId: string, pathname: string): Promise<ActionResult> {
  const supabase = await db();
  const { error } = await supabase.rpc('studio_source_rights', { p_id: sourceId, p_remix_allowed: null, p_license_status: 'granted', p_license_blob: pathname, p_attested: null });
  revalidatePath('/', 'layout');
  return error ? fail(error.message) : done('Permission on file: this source is cleared.');
}

// ---------- Cast Character Bible ----------
export async function studioApproveRef(_: ActionResult, f: FormData) {
  return call('studio_approve_ref', { p_id: str(f, 'id', 64), p_reason: str(f, 'reason', 300) }, 'Approved and logged in the bible’s decision record.');
}

export async function starFollowUp(_: ActionResult, f: FormData) {
  const on = str(f, 'on', 5) === '1';
  return call('set_follow_up_priority', { p_id: str(f, 'id', 64), p_on: on }, on ? 'Starred as a priority.' : 'Unstarred.');
}

export async function studioUpdateShotLog(_: ActionResult, f: FormData) {
  const keys = ['camera', 'gaze', 'prop_hand', 'mood_in', 'mood_out', 'screen_asset', 'sound', 'src_in', 'src_out'];
  const log: Record<string, string | number> = {};
  for (const k of keys) if (f.has(k)) { const v = str(f, k, 300); log[k] = (k === 'src_in' || k === 'src_out') && v !== '' ? Number(v) : v; }
  return call('studio_update_shot_log', { p_id: str(f, 'id', 64), p_log: log }, 'Shot log saved.');
}

/** Audit: an admin acknowledges a known race fork (a dead-end entry written in the same instant as its sibling). */
export async function auditAcknowledgeFork(_: ActionResult, f: FormData) {
  return call('acknowledge_audit_fork', { p_leaf: Number(str(f, 'id', 20)), p_reason: str(f, 'reason', 500) }, 'Acknowledged and recorded in the audit log.');
}

/** StudioNext: the Screen Library screens that fill a product shot. */
export async function studioSetShotScreens(_: ActionResult, f: FormData) {
  const screens = f.getAll('screen').map((x) => String(x).trim()).filter((x) => /^[a-z0-9-]{2,60}:(desktop|phone)$/.test(x));
  return call('studio_set_shot_screens', { p_shot: str(f, 'id', 64), p_screens: screens }, screens.length ? 'Screens set from the Screen Library.' : 'Screens cleared.');
}

/** StudioNext: the Runway Model Router names, one per job. */
export async function studioSetRouters(_: ActionResult, f: FormData) {
  const r: Record<string, string> = {};
  for (const k of ['hero', 'production', 'draft', 'keyframe', 'image_fast']) if (f.has(k)) r[k] = str(f, k, 64).toLowerCase();
  return call('studio_set_routers', { p_routers: r }, 'Routers saved: the next renders use them.');
}

/** StudioNext: the line read that goes into the edit and guides the take. */
export async function studioChooseClip(_: ActionResult, f: FormData) {
  return call('studio_choose_clip', { p_id: str(f, 'id', 64) }, 'Read picked: the next take performs to it.');
}

/** StudioNext: the voice a character speaks with on Runway (a preset with direction tags, or a designed voice). */
export async function studioSetRunwayVoice(_: ActionResult, f: FormData) {
  const engine = str(f, 'engine', 10);
  return call('studio_set_runway_voice', { p_character: str(f, 'character', 64), p_engine: engine, p_voice: str(f, 'voice', 64), p_reason: str(f, 'reason', 300) }, engine === 'custom' ? 'Designed voice set: new line reads use it.' : 'Preset voice set: line reads follow the direction tags.');
}

/** StudioNext: a shot's performance direction (acting note, line read with [tags], camera), saved on the shot's log. */
export async function studioSetShotDirection(_: ActionResult, f: FormData) {
  const log: Record<string, string> = {};
  for (const k of ['acting', 'read', 'camera']) if (f.has(k)) log[k] = str(f, k, k === 'read' ? 600 : 300);
  return call('studio_update_shot_log', { p_id: str(f, 'id', 64), p_log: log }, 'Direction saved.');
}

export async function studioSetFormat(_: ActionResult, f: FormData) {
  const format = str(f, 'format', 20) || 'original';
  return call('studio_set_format', {
    p_id: str(f, 'id', 64), p_format: format, p_mode: format === 'viral_fork' ? str(f, 'mode', 20) || 'split' : null,
    p_target: Number(str(f, 'target', 4)) || null, p_source: str(f, 'source', 64) || null, p_cut: str(f, 'cut', 20) || null,
  }, 'Episode format saved.');
}

export async function studioLockVoice(_: ActionResult, f: FormData) {
  return call('studio_lock_voice', { p_character: str(f, 'id', 64), p_voice: str(f, 'voice', 40), p_method: str(f, 'method', 20), p_reason: str(f, 'reason', 300) }, 'Voice locked and recorded in the bible’s decisions.');
}

export async function studioSetQa(_: ActionResult, f: FormData) {
  return call('studio_set_qa', { p_episode: str(f, 'episode', 64), p_key: str(f, 'key', 40), p_category: str(f, 'category', 10), p_pass: str(f, 'pass', 5) === '1', p_note: str(f, 'note', 500) }, 'Check recorded.');
}

export async function studioSaveMetrics(_: ActionResult, f: FormData) {
  const n = (k: string) => { const v = str(f, k, 12).replace(/[%,\s]/g, ''); return v === '' ? null : Number(v); };
  return call('studio_save_metrics', { p_post: str(f, 'id', 64), p_m: { retention_3s: n('retention_3s'), avg_watch: n('avg_watch'), completion: n('completion'), rewatches: n('rewatches'), shares: n('shares'), comments: n('comments'), profile_visits: n('profile_visits'), transition_note: str(f, 'transition_note', 500) } }, 'Metrics saved.');
}

/** Registers a casting reference sheet the browser uploaded straight to storage. */
export async function studioRegisterCasting(characterId: string, pathname: string): Promise<ActionResult> {
  const supabase = await db();
  const { error } = await supabase.rpc('studio_add_casting', { p_character: characterId, p_blob: pathname });
  revalidatePath('/', 'layout');
  return error ? fail(error.message) : done('Casting sheet uploaded. Approve it to lock the face, then generate the front portrait from it.');
}

// ---------- Posting schedule (agency posts) ----------
// Staff plan a post with an approved ad from the agency's Library; it waits for the owner's yes on Approvals.
// One post per network (Facebook and Instagram each get their own approval). Times are the office's (Eastern).
export async function proposePosts(_: ActionResult, f: FormData) {
  const day = str(f, 'day', 10), time = str(f, 'time', 5), format = str(f, 'format', 10) || 'post';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return fail('Pick a day and a time.');
  const channels = f.getAll('channel').map(String).filter((c) => ['facebook', 'instagram', 'google'].includes(c));
  if (!channels.length) return fail('Pick at least one network.');
  const copy = str(f, 'copy', 2200);
  const { easternIso } = await import('./agency-calendar');
  const { copyWarnings } = await import('./copy-rules');
  const supabase = await db();
  for (const channel of channels) {
    const { error } = await supabase.rpc('propose_post', { p_tenant: str(f, 'tenant', 64), p_asset: str(f, 'asset', 64), p_channel: channel, p_format: format, p_copy: copy, p_when: easternIso(day, time) });
    if (error) { revalidatePath('/', 'layout'); return fail(`${channel}: ${error.message}`); }
  }
  revalidatePath('/', 'layout');
  const warn = copyWarnings(copy);
  return done(`${channels.length === 1 ? 'Post' : `${channels.length} posts`} sent to the owner for approval.${warn.length ? ` Check the caption: ${warn.join(' ')}` : ''}`, warn.length > 0);
}

// ---------- Genovus Motion project registry (shared by the Data Center and Genovus Motion) ----------

/** Create a project from the Data Center or Genovus Motion; the frame is filled in for every service that will need it. */
export async function motionCreate(_: ActionResult, f: FormData) {
  const title = str(f, 'title', 120);
  if (title.length < 2) return fail('Give the project a title.');
  const kind = (str(f, 'kind', 20) || 'animation') as Kind;
  if (!(kind in KINDS)) return fail('Pick a project type.');
  const slug = slugify(str(f, 'slug', 40) || title);
  const from = str(f, 'from', 12) === 'motion' ? 'motion' : str(f, 'from', 12) === 'import' ? 'import' : 'datacenter';
  const minutes = Number(str(f, 'runtime_min', 8) || '0'), budget = Number(str(f, 'budget', 12).replace(/[$,\s]/g, '') || '0');
  const { frame, progress } = buildFrame(slug, kind);
  const supabase = await db();
  const { error } = await supabase.rpc('motion_project_create', {
    p_slug: slug, p_title: title, p_client: str(f, 'client', 120) || null, p_kind: kind, p_logline: str(f, 'logline', 600) || null,
    p_runtime_s: minutes > 0 ? Math.round(minutes * 60) : null, p_deadline: str(f, 'deadline', 10) || null, p_budget: budget > 0 ? budget : null,
    p_from: from, p_frame: frame, p_progress: progress,
  });
  // made in Genovus Motion means it is going into production now: launch it so the studio lists it straight away
  const launched = !error && from === 'motion' ? await supabase.rpc('motion_project_set_status', { p_slug: slug, p_status: 'launched' }) : null;
  revalidatePath('/', 'layout');
  if (error || launched?.error) return fail((error ?? launched?.error)!.message);
  return done(`${title} created${from === 'motion' ? ' and launched' : ''}: framed for the Data Center, Genovus Motion, the vault, Sovi's bridge and the review bay.`);
}

export async function motionSetStatus(_: ActionResult, f: FormData) {
  const status = str(f, 'status', 12);
  if (!(STATUSES as readonly string[]).includes(status)) return fail('Unknown status.');
  const msg = status === 'launched' ? 'Launched: it now shows in Genovus Motion.' : status === 'archived' ? 'Archived. Restore it any time.' : `Moved to ${status}.`;
  return call('motion_project_set_status', { p_slug: str(f, 'slug', 40), p_status: status }, msg);
}

/** Progress check: mark a stage (next | in_progress | done) or a gate (open | approved). */
export async function motionProgress(_: ActionResult, f: FormData) {
  const key = str(f, 'key', 20), value = str(f, 'value', 12);
  if (!['next', 'in_progress', 'done', 'open', 'approved'].includes(value)) return fail('Unknown progress value.');
  const slug = str(f, 'slug', 40), patch: Record<string, string> = { [key]: value };
  // finishing a stage starts the next one, so the track always shows what is in work
  if (value === 'done') {
    const p = (await listMotionProjects()).find((x) => x.slug === slug);
    const stages = p?.frame?.stages ?? [], i = stages.findIndex((s) => s.key === key), nxt = stages[i + 1];
    if (nxt && (p?.progress?.[nxt.key] ?? 'next') === 'next') patch[nxt.key] = 'in_progress';
  }
  return call('motion_project_update', { p_slug: slug, p_patch: { progress: patch } }, value === 'done' ? 'Stage done; the next one is now in work.' : 'Progress saved.');
}

/** Organize: move a project up or down within the drawer. */
export async function motionMove(_: ActionResult, f: FormData) {
  const slug = str(f, 'slug', 40), dir = str(f, 'dir', 4);
  const list = (await listMotionProjects()).filter((p) => p.status !== 'archived').map((p) => p.slug);
  const i = list.indexOf(slug), j = dir === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return done('Already at the edge.');
  [list[i], list[j]] = [list[j], list[i]];
  return call('motion_project_reorder', { p_slugs: list }, 'Order saved.');
}
