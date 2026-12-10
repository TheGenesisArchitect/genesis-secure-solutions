// Client door data (Creative Studio). A signed-in client member sees ONLY their own account, ONLY client-ready assets,
// ONLY client-safe fields (lib/client-workspace.ts clientView; a last-line leak guard refuses anything that slipped).
//   GET  ?as=<account>&visit=<path>    the client's portfolio (+ records a visit, at most once per 15 min per person)
//   POST { as?, action: 'comment', production?, asset?, at_s?, text }      timecoded note on a client-ready item
//   POST { as?, action: 'request', production?, asset?, title, detail }   a DRAFT for Genovus; nothing runs by itself
//   POST { as?, action: 'score', asset, criteria{8 x 0-10}, note? }       only items an admin sent for client scoring
// Staff may open ?as=<account> read-only ("see what the client sees"); writes then answer 403 (fixture accounts excepted,
// local render checks only).
import { NextResponse } from 'next/server';
import { addComment, addRequest, addScore, clientLeaks, clientView, recordVisit } from '@/lib/client-workspace';
import { clientContext, loadState, mutateState } from '@/lib/client-workspace-server';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'no-store' };
const NF = () => NextResponse.json({ error: 'Not found.' }, { status: 404, headers: H });

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const { viewer, pf, ctx } = await clientContext(q.get('as'));
  if (!viewer) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: H });
  if (!ctx) return NF();
  let st = await loadState(ctx.account.key);
  const visit = q.get('visit');
  if (visit !== null && !ctx.asStaff) {
    const r = await mutateState(ctx.account.key, (s) => { const next = recordVisit(ctx, s, visit, new Date().toISOString()); return { state: next ?? undefined, next }; }).catch(() => null);
    if (r?.next) st = r.next;
  }
  const view = clientView(pf, ctx.account.key, st, ctx.who.id);
  if (!view) return NF();
  const leaks = clientLeaks(view, []);
  if (leaks.length) { console.error(`[creative-studio] refused a leaking payload: ${leaks.join(', ')}`); return NextResponse.json({ error: 'Not available just now.' }, { status: 500, headers: H }); }
  return NextResponse.json({ ...view, preview: ctx.asStaff, can_write: ctx.canWrite, me: { name: ctx.who.name } }, { headers: H });
}

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const { viewer, pf, ctx } = await clientContext(typeof b.as === 'string' ? b.as : null);
  if (!viewer) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: H });
  if (!ctx) return NF();
  const now = new Date().toISOString();
  const salt = Math.random().toString(36).slice(2, 6);
  const r = await mutateState(ctx.account.key, (st) => {
    if (b.action === 'comment') return addComment(pf, ctx, st, b, now, salt);
    if (b.action === 'request') return addRequest(pf, ctx, st, b, now, 'form', salt);
    if (b.action === 'score') return addScore(pf, ctx, st, b, now, salt);
    return { status: 400, body: { error: 'Unknown action.' } };
  });
  return NextResponse.json(r.body, { status: r.status, headers: H });
}
