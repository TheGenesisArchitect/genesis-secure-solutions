// Sound Suite listening + blind scoring (order SOUND-LISTEN-SCORE). Staff only.
//   GET  ?p=<slug>                 the listening document: playable versions (sealed ones without files until their set
//                                  is scored), soundtrack takes, blind sets with neutral letters, and for a SUBMITTED set
//                                  its scores plus the revealed key. ?view=present withholds everything.
//   POST ?p=<slug>&set=<set id>    submit the human CSI scores for every letter (staff ADMIN only, once). Writes the
//                                  scores to private Blob (write-once) and a Mission Control inbox item (kind `csi`,
//                                  applied by the studio PC as a `csi.scored` ledger event), then reveals the key.
// The key is read from its sealed Blob path only after a submission exists. Scores are never invented or defaulted.
// Logic: lib/sound-listen-handlers.ts (tested in scripts/test-sound-listen.mts); I/O: lib/sound-listen-deps.ts.
import { listenGET, listenPOST } from '@/lib/sound-listen-handlers';
import { realDeps } from '@/lib/sound-listen-deps';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => listenGET(req, realDeps);
export const POST = (req: Request) => listenPOST(req, realDeps);
