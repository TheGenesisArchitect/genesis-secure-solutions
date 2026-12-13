// Writer's Room choices: GET ?r=<roomId> -> {cover, corrections, requests, notes}; POST JSON {roomId, action, ...} with
// action choose_cover | confirm_correction | request (queued asks for the studio, not purchases) | note (append-only,
// ETag-guarded, max 200 per room). Same-origin JSON only.
// Logic: lib/writers-handlers.ts (tested in scripts/test-writers.mts).
import { stateGET, statePOST } from '@/lib/writers-handlers';
import { realDeps } from '@/lib/writers-deps';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => stateGET(req, realDeps);
export const POST = (req: Request) => statePOST(req, realDeps);
