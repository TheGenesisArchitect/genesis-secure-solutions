// Writer's Room Reviewer Agent release (server to server). Authorization: Bearer $WRITERS_REVIEWER_TOKEN (unset by
// default: every call is refused). Body {accountId, projectId, roomId, verdict:'release', reviewRef, reviewer}.
// WRITERS_REVIEWER_CALIBRATION (default on): agent releases are recorded as recommendations for staff to Approve/Hold
// in /console/writers; 'off' lets them open the room directly. Logic: lib/writers-account-handlers.ts reviewPOST.
import { reviewPOST } from '@/lib/writers-account-handlers';
import { accountDeps } from '@/lib/writers-accounts-deps';

export const dynamic = 'force-dynamic';
export const POST = (req: Request) => reviewPOST(req, accountDeps);
