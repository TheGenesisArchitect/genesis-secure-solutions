// The writer's original script (the file exactly as submitted): GET ?r=<roomId>. Signed in (401) and allowed into the
// room (else 404); streamed from private Blob as an attachment with its original filename, never cached publicly.
// Logic: lib/writers-handlers.ts sourceGET (tested in scripts/test-writers.mts).
import { sourceGET } from '@/lib/writers-handlers';
import { realDeps } from '@/lib/writers-deps';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => sourceGET(req, realDeps);
