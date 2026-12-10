// Sound Laboratory (GEN-SONIC-LAB-019 v1.1). STAFF ONLY; never in presentation mode; never a client room.
//   GET                 the lab document: reference cards (official external links only, no commercial media), our original
//                       drills, blind sets with neutral letters; for a SUBMITTED set its scores plus the revealed key.
//                       ?view=present withholds everything.
//   POST ?set=<set id>  submit the human component-competency scores (0-10 per declared criterion, target 8; NOT CSI) for
//                       every letter (staff ADMIN only, once, write-once Blob), then reveal the key.
// Logic: lib/sound-lab-handlers.ts (tested in scripts/test-sound-lab.mts); I/O: lib/sound-lab-store.ts.
import { labGET, labPOST } from '@/lib/sound-lab-handlers';
import { labDeps } from '@/lib/sound-lab-store';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => labGET(req, labDeps);
export const POST = (req: Request) => labPOST(req, labDeps);
