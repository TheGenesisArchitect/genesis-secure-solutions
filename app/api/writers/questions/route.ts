// Follow-up questions to a writer, their answers, and the team's work queue. Logic: lib/writers-questions-handlers.ts.
import { questionsGET, questionsPOST } from '@/lib/writers-questions-handlers';
import { questionsDeps } from '@/lib/writers-questions-deps';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const GET = (req: Request) => questionsGET(req, questionsDeps);
export const POST = (req: Request) => questionsPOST(req, questionsDeps);
