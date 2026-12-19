// Enterprise shared task list (GEN-LOCAL-CORE-20261219, DEV ONLY): node to server. Authorization: Bearer <that node's own
// token> (NODE_TOKEN_LENOVO / NODE_TOKEN_DESKTOP, Preview scope only; unset = every call refused, and a production
// deployment always refuses). Actions: register | heartbeat | submit | claim | beat | complete | fail | cancel | list.
// Logic: lib/nodes-core.ts nodesPOST.
import { nodesPOST } from '@/lib/nodes-core';
import { nodesDeps } from '@/lib/nodes-deps';

export const dynamic = 'force-dynamic';
export const POST = (req: Request) => nodesPOST(req, nodesDeps);
