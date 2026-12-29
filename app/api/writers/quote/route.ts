// POST /api/writers/quote: price and promised time for a script (pages, roles, narration, format, plan, priority).
// Writers see price and time only; staff also see the cost lines and margin. Same origin; no account needed, so the
// landing page and the upload page share one engine (lib/writers-quote.ts, tested in scripts/test-writers-store.mts).
import { getViewer } from '@/lib/session';
import { sameOrigin } from '@/lib/writers-handlers';
import { quote, writerQuote } from '@/lib/writers-quote';
import { billing, loadRates } from '@/lib/writers-quote-server';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'private, no-store' };

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: 'not allowed' }, { status: 403, headers: H });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return Response.json({ error: 'bad request' }, { status: 400, headers: H });
  const q = quote(body, await loadRates());
  const on = billing();
  const v = await getViewer().catch(() => null);
  return Response.json({ quote: writerQuote(q, on), ...(v?.staff ? { staff: { cost: q.cost, rates_version: q.rates_version } } : {}) }, { headers: H });
}
