// Writer's Room Character Bible: GET ?r=<roomId> -> the writer's view; POST JSON {roomId, action} with
// build_bible (self-serve, no staff approval; one build in flight per room, 3 a day) | edit_bible | answer_question |
// restore_bible. Same-origin JSON only. The build runs after the response (next/server after) inside this route's
// 800 s budget. Logic: lib/writers-bible-handlers.ts (tested in scripts/test-writers.mts).
import { bibleGET, biblePOST } from '@/lib/writers-bible-handlers';
import { bibleDeps } from '@/lib/writers-bible-deps';

export const dynamic = 'force-dynamic';
export const maxDuration = 800;   // the build (two Claude passes) runs in after() within this budget (Vercel Pro allows 800 s)
export const GET = (req: Request) => bibleGET(req, bibleDeps);
export const POST = (req: Request) => biblePOST(req, bibleDeps);
