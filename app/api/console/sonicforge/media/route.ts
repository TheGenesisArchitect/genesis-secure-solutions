// Sound Suite media stream (order SOUND-LISTEN-SCORE): a version's AAC audio or 720p picture+mix, or a blind letter, from
// PRIVATE Blob to Genovus staff. GET ?p=<slug>&f=<manifest path>[&view=present]
//   - staff only (401); the file must be listed in the production's media manifest (no other Blob path is reachable)
//   - HTTP Range is passed through so the player can seek (206 + Content-Range)
//   - a named version sealed by a blind set answers 423 until that set has a submitted human score
//   - presentation: blind letters, sealed and internal-control versions are always 404; a production, Sound window or
//     asset tag hidden by the operator's active presentation set (or an aliased production) is 404
//   - the Blob URL and token never reach the browser
// Logic: lib/sound-listen-handlers.ts (tested in scripts/test-sound-listen.mts); I/O: lib/sound-listen-deps.ts.
import { mediaGET } from '@/lib/sound-listen-handlers';
import { realDeps } from '@/lib/sound-listen-deps';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => mediaGET(req, realDeps);
