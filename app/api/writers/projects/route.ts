// Writer's Room projects (the signed-in writer's own account only): GET the shelf; POST {action:'finalize', projectId}
// after the browser upload (server re-checks the stored size and first bytes, records the SHA-256 receipt, queues
// writers/queue/<jobId>.json), {action:'abandon', projectId} to free a failed upload's slot, {action:'request_upgrade'}.
import { projectsGET, projectsPOST } from '@/lib/writers-account-handlers';
import { accountDeps } from '@/lib/writers-accounts-deps';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const GET = (req: Request) => projectsGET(req, accountDeps);
export const POST = (req: Request) => projectsPOST(req, accountDeps);
