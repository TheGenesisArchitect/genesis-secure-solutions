// Helix in the Writer's Room: GET -> this person's thread; POST {surface, roomId?, question} -> one answer.
// Logic: lib/writers-helix-handlers.ts (tested in scripts/test-writers-helix.mts).
import { helixGET, helixPOST } from '@/lib/writers-helix-handlers';
import { helixDeps } from '@/lib/writers-helix-deps';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
export const GET = (req: Request) => helixGET(req, helixDeps);
export const POST = (req: Request) => helixPOST(req, helixDeps);
