// Staff door of the Writer's Room review player (Writers Console v2.1): marks, fix plan, Run fixes. See
// lib/writers-ear-handlers.ts. Staff only; the writer's words are never edited here.
import { earPOST } from '@/lib/writers-ear-handlers';
import { earDeps } from '@/lib/writers-ear-server';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return earPOST(req, earDeps);
}
