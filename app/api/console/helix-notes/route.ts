// Helix Notes room (Enterprise console): the notes Helix captured, with every move a note can take. Staff only; the
// room is never mounted while presenting (this inbox carries agency names and unanswered questions).
//   GET  → notes (newest 300, agency-chapter notes excluded), the Mission Control projects to send work to, and the
//          live state of every order a note became.
//   POST → { action: 'status', id, status }     start / done / dismiss / reopen (the audited RPC)
//          { action: 'plan', id }               hand the note to the build agent for a draft plan
//          { action: 'propose', id, project?, lane?, tool? }  a Mission Control write behind a Yes card (nothing changes)
//          { action: 'confirm', id, token }     the Yes: record it; a drafted order is linked to the note
//          { action: 'undo', id, token }        within ten minutes: withdraw it and unlink the note
//          { action: 'bulk_done', keep_days }   mark every open note older than N days done (one audit entry)
import { getViewer } from '@/lib/session';
import { db } from '@/lib/supabase/server';
import { adminDb } from '@/lib/supabase/admin';
import { loadMission } from '@/lib/mission';
import { handOffNote } from '@/lib/helix-notes';
import { mcConfirm, mcPropose, mcUndo } from '@/lib/helix-mc';
import { LANES, orderFromNote, type NoteRow, type NoteWork } from '@/lib/helix-notes-room';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'no-store' };
const SELECT = 'id, kind, text, chapter, status, work, created_at, updated_at, source, helix_tour_sessions(is_staff), tenants(name, slug)';
type Raw = Omit<NoteRow, 'tenant' | 'staff_tour'> & { helix_tour_sessions: { is_staff: boolean } | null; tenants: { name: string; slug: string } | null };

async function staff() {
  const v = await getViewer().catch(() => null);
  return v?.staff ? { id: v.userId, name: v.staff.name, role: v.staff.role } : null;
}

export async function GET() {
  if (!(await staff())) return Response.json({ error: 'staff only' }, { status: 401, headers: H });
  const [{ data, error }, m] = await Promise.all([
    adminDb().from('helix_notes').select(SELECT).or('chapter.is.null,chapter.neq.agency').order('created_at', { ascending: false }).limit(300),
    loadMission('staff').catch(() => null),
  ]);
  if (error) return Response.json({ error: 'Helix notes could not be read just now.' }, { status: 503, headers: H });
  const notes: NoteRow[] = ((data ?? []) as unknown as Raw[]).map(({ helix_tour_sessions: s, tenants: t, ...n }) => ({ ...n, staff_tour: !!s?.is_staff, tenant: t && t.slug !== 'genovus' ? t.name : null }));
  const linked = new Set(notes.map((n) => n.work?.order?.id).filter(Boolean));
  const orders = (m?.orders ?? []).filter((o) => linked.has(o.order)).map((o) => ({ order: o.order, state: o.state, title: o.title, worker: o.attempts?.[o.attempts.length - 1]?.worker ?? null }));
  return Response.json({ notes, orders, projects: (m?.projects ?? []).map((p) => ({ slug: p.slug, title: p.title })), snapshot_at: m?.generated_at ?? null }, { headers: H });
}

export async function POST(req: Request) {
  const who = await staff();
  if (!who) return Response.json({ ok: false, error: 'staff only' }, { status: 401, headers: H });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  // Clear the pile: every open note older than N days is marked done (Reopen brings any back). One audit entry.
  if (b.action === 'bulk_done') {
    const days = Math.round(Number(b.keep_days));
    if (!(days >= 1 && days <= 60)) return Response.json({ ok: false, error: 'Keep how many days (1 to 60)?' }, { status: 400, headers: H });
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    const { data, error } = await adminDb().from('helix_notes').update({ status: 'done', worked_by: who.id, updated_at: new Date().toISOString() })
      .lt('created_at', cutoff).not('status', 'in', '(done,dismissed,drafting,handed_off)').or('chapter.is.null,chapter.neq.agency').select('id');
    if (error) return Response.json({ ok: false, error: 'Couldn’t update the notes just now.' }, { status: 503, headers: H });
    await logEvent(who, 'helix.note.bulk_done', `Notes older than ${days} days marked done`, { cutoff }, { count: data?.length ?? 0 });
    return Response.json({ ok: true, count: data?.length ?? 0 }, { headers: H });
  }
  const id = String(b.id ?? '').slice(0, 64);
  const admin = adminDb();
  const { data: note } = await admin.from('helix_notes').select('id, kind, text, chapter, status, work').eq('id', id).maybeSingle();
  if (!note) return Response.json({ ok: false, error: 'That note is gone.' }, { status: 404, headers: H });
  const work = (note.work ?? {}) as NoteWork;
  const out = (r: Record<string, unknown>, status = 200) => Response.json(r, { status, headers: H });

  switch (b.action) {
    case 'status': {
      const to = String(b.status ?? '');
      if (!['new', 'in_progress', 'done', 'dismissed'].includes(to)) return out({ ok: false, error: 'Unknown status.' }, 400);
      // the signed-in person's own client, so the RPC's staff check and audit entry name them
      const { error } = await (await db()).rpc('set_helix_note_status', { p_id: id, p_status: to });
      return error ? out({ ok: false, error: error.message }, 400) : out({ ok: true });
    }
    case 'plan': {
      const r = await handOffNote(id, { userId: who.id, name: who.name });
      return out(r.ok ? { ok: true, status: r.status } : { ok: false, error: r.error }, r.ok ? 200 : 400);
    }
    case 'propose': {
      const tool = String(b.tool ?? 'mc_draft_order');
      if (tool === 'mc_draft_order') {
        if (work.order) return out({ ok: false, error: `This note is already work order ${work.order.id}.` }, 409);
        const o = orderFromNote(note as NoteRow);
        const lane = LANES.includes(String(b.lane) as (typeof LANES)[number]) ? String(b.lane) : o.lane;
        return out(await mcPropose('mc_draft_order', { project: String(b.project ?? '') || 'enterprise', title: o.title, done_when: o.done_when, lane }, who));
      }
      // the operator approving or declining the order this note became (the order id comes from the note, never the client)
      if (tool === 'mc_approve_order' || tool === 'mc_decline_order') {
        if (!work.order) return out({ ok: false, error: 'This note has no work order.' }, 400);
        return out(await mcPropose(tool, { order: work.order.id, reason: b.reason }, who));
      }
      return out({ ok: false, error: 'Not a move this room makes.' }, 400);
    }
    case 'confirm': {
      const r = await mcConfirm(String(b.token ?? ''), who);
      if (r.ok && r.order && !work.order && String(r.done ?? '').startsWith('Draft order')) {
        const link: NoteWork['order'] = { id: String(r.order), project: String(r.project ?? ''), lane: '', at: new Date().toISOString(), by: who.name, prev: note.status };
        await admin.from('helix_notes').update({ work: { ...work, order: link }, status: 'accepted', worked_by: who.id, updated_at: new Date().toISOString() }).eq('id', id);
        await logEvent(who, 'helix.note.order', note.text, { status: note.status }, { status: 'accepted', order: link.id });
      }
      return out(r);
    }
    case 'undo': {
      const r = await mcUndo(String(b.token ?? ''), who);
      if (r.ok && work.order && /Draft order/.test(String(r.done ?? ''))) {
        const { order, ...rest } = work;
        await admin.from('helix_notes').update({ work: rest, status: order.prev || 'new', updated_at: new Date().toISOString() }).eq('id', id);
        await logEvent(who, 'helix.note.order_undone', note.text, { order: order.id }, { status: order.prev || 'new' });
      }
      return out(r);
    }
    default:
      return out({ ok: false, error: 'Unknown action.' }, 400);
  }
}

async function logEvent(who: { id: string; name: string }, action: string, text: string, before: Record<string, unknown>, after: Record<string, unknown>) {
  const admin = adminDb();
  const { data: house } = await admin.from('tenants').select('id').eq('slug', 'genovus').single();
  const { error } = await admin.from('audit_events').insert({ tenant_id: house?.id ?? null, actor: who.id, actor_label: who.name, action, subject: text.slice(0, 80), before, after, prev_hash: '', hash: '' });
  if (error) console.error(`[helix-notes] audit insert failed: ${error.message}`);
}
