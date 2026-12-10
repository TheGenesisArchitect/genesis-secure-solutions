// Sound Laboratory media stream: a drill's AAC audio / picture+mix or a blind letter, from PRIVATE Blob to Genovus staff.
// GET ?f=<lab.json path>. Staff only (401); presentation always 404; only files listed in lab.json are reachable;
// HTTP Range is passed through (206). The Blob URL and token never reach the browser.
import { labMediaGET } from '@/lib/sound-lab-handlers';
import { labDeps } from '@/lib/sound-lab-store';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => labMediaGET(req, labDeps);
