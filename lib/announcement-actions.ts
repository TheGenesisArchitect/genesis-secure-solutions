'use server';
// The owner closes a client announcement card on Home (components/AnnouncementCard.tsx). Staff viewing the dashboard
// can't close it for the client.
import { revalidatePath } from 'next/cache';
import { requireTenant } from './session';
import { adminDb } from './supabase/admin';
import type { ActionResult } from './actions';

export async function closeAnnouncement(_: ActionResult, f: FormData): Promise<ActionResult> {
  const slug = String(f.get('slug') ?? '').slice(0, 80), id = String(f.get('id') ?? '').slice(0, 64);
  const { tenant, asStaff } = await requireTenant(slug);
  if (asStaff) return { err: 'Only the agency owner can close this card, so they see it first.', at: Date.now() };
  if (tenant.role !== 'owner') return { err: 'Only the agency owner can close this card.', at: Date.now() };
  const { error } = await adminDb().from('client_announcements').update({ seen_at: new Date().toISOString() }).eq('id', id).eq('tenant_id', tenant.tenantId).is('seen_at', null);
  revalidatePath(`/app/${slug}`);
  return error ? { err: error.message, at: Date.now() } : { ok: 'Closed. You can always ask Helix about it.', at: Date.now() };
}
