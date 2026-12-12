// Writer's Room accounts, staff only: GET every account; POST {action:'move', accountId, from, to} re-points an account
// from a stand-in address to the writer's real email (projects kept, stand-in removed) or
// {action:'release', accountId, projectId, roomId} releases a built room to its writer.
import { accountsGET, accountsPOST } from '@/lib/writers-account-handlers';
import { accountDeps } from '@/lib/writers-accounts-deps';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => accountsGET(req, accountDeps);
export const POST = (req: Request) => accountsPOST(req, accountDeps);
