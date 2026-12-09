// Presentation visibility command (POST { action, target?, production?, set?, confirm? }): Helix's present_visibility
// tool, the typed dock ("hide the magazine") and the on-screen eye controls. Works IN presentation mode (that is when the
// operator needs it). Staff admins only, and only on the signed-in operator's own sets; the change lands on the active
// set (a "Live" set is created and activated if none is) and the presentation payload reflects it on the next poll.
// Showing an internal category requires confirm:true (the operator's spoken yes). Replies never name a production.
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { loadMission } from '@/lib/mission';
import { presentMap } from '@/lib/present-sets';
import { loadSets, saveSets } from '@/lib/present-sets-store';
import { canCommand, runVisibility, VIS_ACTIONS, type VisCmd, type VisProd } from '@/lib/present-command';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'no-store' };
const str = (v: unknown, n = 120) => (typeof v === 'string' ? v.slice(0, n) : undefined);

export async function POST(req: Request) {
  const v = await getViewer();
  if (!v || !canCommand(v)) return NextResponse.json({ ok: false, reply: 'Only a staff admin can change what the presentation shows.' }, { status: 403, headers: H });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(b.action ?? '') as VisCmd['action'];
  if (!VIS_ACTIONS.includes(action)) return NextResponse.json({ ok: false, reply: 'Unknown action.' }, { status: 400, headers: H });
  const cmd: VisCmd = { action, target: str(b.target), production: str(b.production), set: str(b.set), confirm: b.confirm === true };
  // one command at a time per operator on this instance (two quick eye clicks, or Helix and a click, can't overwrite each other)
  const prev = queue.get(v.userId) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const tail = prev.then(() => mine);
  queue.set(v.userId, tail);
  await prev;
  try { return await apply(v.userId, cmd); } finally { release(); if (queue.get(v.userId) === tail) queue.delete(v.userId); }
}

const queue = new Map<string, Promise<void>>();

async function apply(userId: string, cmd: VisCmd) {
  const [doc, staff] = await Promise.all([loadSets(userId), loadMission('staff')]);
  const map = presentMap(staff);
  const prods: VisProd[] = (staff?.projects ?? []).filter((p) => map[p.slug]).map((p) => ({ real: p.slug, title: p.title, alias: map[p.slug].alias, assets: map[p.slug].assets, surprise: map[p.slug].surprise }));
  const r = runVisibility(doc, prods, cmd);
  if (!r.ok || !r.doc) return NextResponse.json({ ok: false, reply: r.reply, needsConfirm: r.needsConfirm ?? false }, { headers: H });
  try {
    const saved = await saveSets(userId, r.doc);
    return NextResponse.json({ ok: true, reply: r.reply, rev: saved.rev }, { headers: H });
  } catch {
    return NextResponse.json({ ok: false, reply: 'I couldn’t save that just now; nothing changed on screen.' }, { status: 502, headers: H });
  }
}
