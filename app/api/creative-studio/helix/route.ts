// Client Helix: answers ONLY from this client's own projection (clientBrief(clientView)): no other client, cost, journal,
// Sovi note, internal version or staff tool can reach it because none is in the brief. A change the client asks for is
// taken as a request DRAFT (never executed). Turns are kept in the account's private state (last 40).
import { NextResponse } from 'next/server';
import { askHelix } from '@/lib/helix-agency';
import { addRequest, CLIENT_SYSTEM, clientBrief, clientLeaks, clientView, helixRequest } from '@/lib/client-workspace';
import { clientContext, loadState, mutateState } from '@/lib/client-workspace-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const H = { 'cache-control': 'no-store' };

export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { as?: string; question?: string; production?: string };
  const { viewer, pf, ctx } = await clientContext(typeof b.as === 'string' ? b.as : null);
  if (!viewer) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: H });
  if (!ctx) return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: H });
  const question = String(b.question ?? '').trim().slice(0, 1200);
  if (!question) return NextResponse.json({ error: 'Ask Helix something.' }, { status: 400, headers: H });
  const st = await loadState(ctx.account.key);
  const view = clientView(pf, ctx.account.key, st, ctx.who.id);
  if (!view) return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: H });
  const history = st.helix.filter((t) => t.who === ctx.who.id).slice(-12).map((t) => ({ role: t.role, text: t.text }));
  let reply;
  try { reply = await askHelix(clientBrief(view), history, question, b.production ? `production ${String(b.production).slice(0, 60)}` : undefined, CLIENT_SYSTEM); }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Helix couldn’t answer just now.' }, { status: 502, headers: H }); }
  const ask = helixRequest((reply as { note?: { kind?: string; text?: string } }).note);
  const now = new Date().toISOString();
  let request: unknown = null;
  if (ctx.canWrite) {
    await mutateState(ctx.account.key, (s) => {
      let next = { ...s, helix: [...s.helix, { who: ctx.who.id, role: 'user' as const, text: question, at: now }, { who: ctx.who.id, role: 'helix' as const, text: reply.answer.slice(0, 2000), at: now }].slice(-40) };
      if (ask) {
        const prod = b.production && view.productions.some((p) => p.slug === b.production) ? b.production : null;
        const r = addRequest(pf, ctx, next, { production: prod, title: ask.title, detail: ask.detail }, now, 'helix', Math.random().toString(36).slice(2, 6));
        if (r.state) { next = r.state; request = r.body.request; }
      }
      return { state: next };
    }).catch(() => null);
  }
  const out = { answer: reply.answer, request, preview: ctx.asStaff };
  if (clientLeaks(out, []).length) return NextResponse.json({ answer: 'I can only talk about your own productions here.', request: null }, { headers: H });
  return NextResponse.json(out, { headers: H });
}
