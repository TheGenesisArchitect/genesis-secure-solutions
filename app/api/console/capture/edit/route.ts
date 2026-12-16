// Capture room edits from the room's own controls: POST { args } (one change: finish a step, set a status, dates, a
// blocker, add a deadline, log something done; see lib/capture-edit.ts) or POST { undo: <change id> }. The click is the
// yes; every change is in the record's history with who made it, and can be undone while nothing later touched the same
// item. Staff only, never in presentation mode. Helix makes the same changes through mc_capture (lib/capture-server.ts).
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { captureEdit, captureUndoById } from '@/lib/capture-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: Request) {
  const v = await getViewer().catch(() => null);
  if (!v?.staff) return NextResponse.json({ ok: false, error: 'staff only' }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { args?: Record<string, unknown>; undo?: string; id?: string; present?: boolean };
  if (b.present) return NextResponse.json({ ok: false, error: 'Capture is not edited while presenting.' }, { status: 403 });
  const who = { id: v.userId, name: v.staff.name, role: v.staff.role };
  if (b.undo) {
    const id = String(b.undo);
    if (!/^[a-z0-9-]{6,60}$/.test(id)) return NextResponse.json({ ok: false, error: 'Unknown change.' }, { status: 400 });
    return NextResponse.json(await captureUndoById(id, who));
  }
  const args = b.args && typeof b.args === 'object' && !Array.isArray(b.args)
    ? Object.fromEntries(Object.entries(b.args).slice(0, 12).filter(([, x]) => x !== undefined && x !== null && x !== '').map(([k, x]) => [k, typeof x === 'number' ? x : String(x).slice(0, 400)]))
    : null;
  if (!args) return NextResponse.json({ ok: false, error: 'Nothing to change.' }, { status: 400 });
  // the client names the change, so a double click or a retry applies once
  const id = /^ui-[a-z0-9]{6,24}$/.test(String(b.id ?? '')) ? String(b.id) : `ui-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const r = await captureEdit(args, who, id);
  if (r.ok) console.info(`[capture-edit] ${v.userId.slice(0, 8)}: ${String(r.done).slice(0, 160)}`);
  return NextResponse.json(r);
}
