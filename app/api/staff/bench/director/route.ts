// Staff-only Director bench (Qwen4 pilot, Claude baseline arm). Authorization: Bearer $WRITERS_BENCH_TOKEN (unset: 503).
// Accepts only the 12 frozen synthetic inputs; $16 server-side ledger. Logic: lib/writers-bench.ts benchPOST.
import { benchPOST } from '@/lib/writers-bench';
import { benchDeps } from '@/lib/writers-bench-deps';

export const dynamic = 'force-dynamic';
export const maxDuration = 800;   // one long Claude call, same budget as the worker's direct action
export const POST = (req: Request) => benchPOST(req, benchDeps);
