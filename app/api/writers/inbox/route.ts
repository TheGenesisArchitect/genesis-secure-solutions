// Writer's Room inbox for staff: every upload receipt under writers/inbox/, newest first.
import { inboxGET } from '@/lib/writers-handlers';
import { realDeps } from '@/lib/writers-deps';

export const dynamic = 'force-dynamic';
export const GET = (req: Request) => inboxGET(req, realDeps);
