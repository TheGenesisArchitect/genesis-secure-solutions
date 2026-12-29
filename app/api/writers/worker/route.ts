// Writer's Room cloud worker (server to server). Authorization: Bearer $WRITERS_WORKER_TOKEN (unset by default: every
// call is refused). Actions: claim | status | source-url | upload-tokens | direct | room-ready | fail. It never releases a room
// and never grants access. Logic: lib/writers-worker.ts workerPOST. A landed job (room-ready / fail) kicks the
// dispatcher after the response, so the next queued script starts without waiting for the cron.
import { after } from 'next/server';
import { workerPOST } from '@/lib/writers-worker';
import { workerDeps } from '@/lib/writers-accounts-deps';

export const dynamic = 'force-dynamic';
export const maxDuration = 800;   // the direct action waits on one long Claude call (Vercel Pro allows 800 s)

export async function POST(req: Request) {
  const action = await req.clone().json().then((b: { action?: unknown }) => b?.action, () => null);
  const res = await workerPOST(req, workerDeps);
  if (res.ok && (action === 'room-ready' || action === 'fail')) {
    after(async () => { await (await import('@/lib/writers-dispatch-server')).kick().catch(() => {}); });
  }
  return res;
}
