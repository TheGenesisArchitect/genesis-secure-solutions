// Writer's Room direct upload: issues a Vercel Blob client-upload token (handleUpload) so the browser sends the script
// straight to private storage (PDF / FDX / Fountain / DOCX up to 50 MB). Signed in, same origin, the writer's own
// upload path only, and a quota slot is reserved before the token exists (Tier 1 = 3; the 4th is refused here).
// Logic: lib/writers-account-handlers.ts (tested in scripts/test-writers.mts).
import { uploadTokenPOST } from '@/lib/writers-account-handlers';
import { accountDeps } from '@/lib/writers-accounts-deps';

export const dynamic = 'force-dynamic';
export const POST = (req: Request) => uploadTokenPOST(req, accountDeps);
