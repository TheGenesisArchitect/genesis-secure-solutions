// Every 2 minutes: the Writer's Room dispatcher's safety net. Starts the cloud machine for the oldest queued script,
// removes any machine whose job has landed or ran past its budget (lib/writers-dispatch-server.ts). Finalize,
// room-ready and fail also kick it, so this mostly finds nothing to do. Off unless WRITERS_DISPATCH=on.
import { cronAuthorized } from '@/lib/cron';
import { tick } from '@/lib/writers-dispatch-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return new Response('Unauthorized', { status: 401 });
  const r = await tick().catch((e: Error) => ({ on: true, error: e.message.slice(0, 200) }));
  return Response.json({ ok: !('error' in r), ...('decisions' in r ? { on: r.on, decisions: r.decisions.map((d) => ('reason' in d ? `${d.action}: ${d.reason}` : d.action)) } : r) });
}
