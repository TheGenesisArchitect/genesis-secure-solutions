// Helix ⇄ Mission Control (voice tools and the typed Yes / Undo buttons): POST { tool, args, present? } from Genovus
// staff, the same gate as Enterprise Helix. Reads (mc_status, mc_waiting) answer from the live staff snapshot; writes
// only return a summary and a signed token; mc_confirm stores the private Blob inbox item the studio PC applies
// (inbox.py pull); mc_undo stores its compensating item. Refused outright in presentation mode. See
// docs/HELIX_MC_LINK.md and lib/helix-mc.ts.
import { getViewer } from '@/lib/session';
import { isMcTool } from '@/lib/helix-mc-tools';
import { runMc } from '@/lib/helix-mc';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: Request) {
  const viewer = await getViewer().catch(() => null);
  if (!viewer?.staff) return Response.json({ ok: false, error: 'Mission Control is for the Genovus team.' }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { tool?: string; args?: Record<string, unknown>; present?: boolean };
  if (b.present) return Response.json({ ok: false, error: 'Mission Control stays private in presentation mode.' }, { status: 403 });
  const tool = String(b.tool ?? '');
  if (!isMcTool(tool)) return Response.json({ ok: false, error: 'Helix can’t do that in Mission Control.' }, { status: 400 });
  const args = b.args && typeof b.args === 'object' && !Array.isArray(b.args) ? Object.fromEntries(Object.entries(b.args).slice(0, 10)) : {};
  const r = await runMc(tool, args, { id: viewer.userId, name: viewer.staff.name, role: viewer.staff.role });
  if (r.ok && (tool === 'mc_confirm' || tool === 'mc_undo')) console.info(`[helix-mc] ${tool} by ${viewer.userId.slice(0, 8)} (${viewer.staff.role}): ${String(r.done ?? '').slice(0, 160)}`);
  return Response.json(r);
}
