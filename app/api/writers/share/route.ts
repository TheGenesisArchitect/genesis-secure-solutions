// Share a Writer's Room for review: GET ?r=<roomId> (people with access), POST {roomId, action: invite | revoke |
// downloads}. Only the room's writer and staff. Logic: lib/writers-share-handlers.ts (tested, mocked sender).
import { shareGET, sharePOST } from '@/lib/writers-share-handlers';
import { shareDeps } from '@/lib/writers-share-deps';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => shareGET(req, shareDeps);
export const POST = (req: Request) => sharePOST(req, shareDeps);
