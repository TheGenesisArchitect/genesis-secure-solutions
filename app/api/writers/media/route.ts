// Writer's Room media stream: GET ?r=<roomId>&f=<manifest path>. Signed in (401) and allowed into the room, and the
// path must be listed in the room manifest (else 404). HTTP Range passes through (206 + Content-Range); the Blob URL
// and token never reach the browser. Logic: lib/writers-handlers.ts (tested in scripts/test-writers.mts).
import { mediaGET } from '@/lib/writers-handlers';
import { realDeps } from '@/lib/writers-deps';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => mediaGET(req, realDeps);
