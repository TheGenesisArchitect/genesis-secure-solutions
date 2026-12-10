// Staff door of the Client Workspace (Enterprise console room "Client Workspace"). Genovus staff only.
//   GET                      accounts: name, productions, assets visible to the client, unread notes, open requests, last visit
//   GET ?account=<key>       one account: the client's own view + the staff overlay (every asset with its client-ready /
//                            scoring flag, hidden items, requests inbox, notes, visits) + the registry productions for Files
//   GET ?view=present        the presentation replica: the same UI over SYNTHETIC accounts (never real client data)
//   POST { account, action: 'flag', asset, client_ready?, scoring?, confirm_internal?, note? }   admin / account lead;
//                            internal work needs an admin AND confirm_internal (409 otherwise)
//   POST { account, action: 'request', id, status, staff_note? }                                any staff
//   POST { account, action: 'read' }                                                            marks the inbox read
// State: private Blob clientworkspace/<account>/state.json (lib/client-workspace-server.ts). Logic: lib/client-workspace.ts.
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { buildPortfolio, normalizeState, setFlag, setRequestStatus, SLUG_RE, staffSummary, staffView, type WorkspaceState } from '@/lib/client-workspace';
import { loadPortfolio, loadRegistry, loadState, mutateState } from '@/lib/client-workspace-server';
import { FIXTURE_MISSION, FIXTURE_REGISTRY, fixtureState } from '@/lib/client-workspace-fixture';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'no-store' };

export async function GET(req: Request) {
  const v = await getViewer().catch(() => null);
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401, headers: H });
  const q = new URL(req.url).searchParams;
  const want = q.get('account');
  if (want && !SLUG_RE.test(want)) return NextResponse.json({ error: 'bad account' }, { status: 400, headers: H });
  const present = q.get('view') === 'present';
  const pf = present ? (() => { const p = buildPortfolio({ registry: FIXTURE_REGISTRY, mission: FIXTURE_MISSION as never }); p.accounts.forEach((a) => (a.fixture = true)); return { ...p, source: 'fixture' as const }; })() : await loadPortfolio();
  const stateOf = async (k: string): Promise<WorkspaceState> => (present ? normalizeState(fixtureState(k), k) : loadState(k));
  if (!want) {
    const accounts = await Promise.all(pf.accounts.map(async (a) => staffSummary(pf, a.key, await stateOf(a.key))));
    return NextResponse.json({ source: pf.source, replica: present, generated_at: pf.generated_at, accounts: accounts.filter(Boolean) }, { headers: H });
  }
  const acct = pf.accounts.find((a) => a.key === want);
  if (!acct) return NextResponse.json({ error: 'not found' }, { status: 404, headers: H });
  const view = staffView(pf, want, await stateOf(want));
  // registry productions (file trees, uploads) for the Files panel: staff only, never in presentation
  const reg = present ? null : await loadRegistry();
  const files = reg ? Object.fromEntries(acct.productions.filter((s) => reg.productions[s]).map((s) => [s, reg.productions[s]])) : {};
  return NextResponse.json({ source: pf.source, replica: present, role: v.staff.role, view, files }, { headers: H });
}

export async function POST(req: Request) {
  const v = await getViewer().catch(() => null);
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401, headers: H });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (b.present) return NextResponse.json({ error: 'The presentation replica is read-only.' }, { status: 403, headers: H });
  const account = String(b.account ?? '');
  if (!SLUG_RE.test(account)) return NextResponse.json({ error: 'bad account' }, { status: 400, headers: H });
  const pf = await loadPortfolio();
  if (!pf.accounts.some((a) => a.key === account)) return NextResponse.json({ error: 'not found' }, { status: 404, headers: H });
  const now = new Date().toISOString();
  const r = await mutateState(account, (st) => {
    if (b.action === 'flag') return setFlag(pf, v, st, b, now);
    if (b.action === 'request') return setRequestStatus(v, st, b);
    if (b.action === 'read') return { status: 200, body: { ok: true }, state: { ...st, staff_read_at: now } };
    return { status: 400, body: { error: 'unknown action' } };
  });
  if (r.status === 200 && b.action === 'flag') console.info(`[client-workspace] flag ${String(b.asset).slice(0, 80)} by ${v.userId.slice(0, 8)} (${v.staff.role})`);
  return NextResponse.json(r.body, { status: r.status, headers: H });
}
