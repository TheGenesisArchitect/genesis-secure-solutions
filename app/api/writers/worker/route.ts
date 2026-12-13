// Writer's Room cloud worker (server to server). Authorization: Bearer $WRITERS_WORKER_TOKEN (unset by default: every
// call is refused). Actions: claim | status | source-url | upload-tokens | direct | room-ready | fail. It never releases a room
// and never grants access. Logic: lib/writers-worker.ts workerPOST.
import { workerPOST } from '@/lib/writers-worker';
import { workerDeps } from '@/lib/writers-accounts-deps';

export const dynamic = 'force-dynamic';
export const maxDuration = 800;   // the direct action waits on one long Claude call (Vercel Pro allows 800 s)
export const POST = (req: Request) => workerPOST(req, workerDeps);
