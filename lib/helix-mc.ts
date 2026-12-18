// Helix ⇄ Mission Control (server side): live reads of the staff snapshot and the private Blob inbox writes. The
// rules, argument checks, summaries and signed tokens are in lib/helix-mc-tools.ts; the flow and trust model are in
// docs/HELIX_MC_LINK.md. Staff only (the routes check); never reachable in presentation mode.
import 'server-only';
import { get, list, put } from '@vercel/blob';
import { loadMission, missionConfigured, type MissionState } from '@/lib/mission';
import { laneView, matchLanes, sortLanes } from '@/lib/lanes';
import { matchRfps, rfpView } from '@/lib/rfps';
import { loadRegistry } from '@/lib/client-workspace-server';
import { helixFiles } from '@/lib/asset-files';
import { captureConfirm, capturePropose, captureRead, captureUndo } from '@/lib/capture-server';
import { isCaptureToken } from '@/lib/helix-capture-tools';
import { confirmWrite, draftOrderId, findProject, inboxPath, mcSigningReady, planWrite, signWrite, undoItem, type InboxItem, type McCtx } from '@/lib/helix-mc-tools';

export type McWho = { id: string; name: string; role: string };
export type McResult = { ok: boolean; error?: string; choices?: string[]; needs_yes?: boolean; summary?: string; token?: string; done?: string; undo?: string; undo_until?: string; say?: string; [k: string]: unknown };

const et = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET' : 'n/a');
const ctxOf = (m: MissionState): McCtx => ({
  projects: m.projects.map((p) => ({ slug: p.slug, title: p.title })),
  orders: m.orders.map((o) => ({ order: o.order, project: o.project, state: o.state, title: o.title })),
  asks: m.journal?.open_asks.map((a) => ({ key: a.key, title: a.title, project: a.project })) ?? [],
});

/** Inbox items production wrote that the studio PC hasn't applied yet (newest ten), so Helix never repeats a change. */
async function pending(): Promise<{ kind: string; at: string; by: string; summary: string }[]> {
  try {
    const { blobs } = await list({ prefix: 'missioncontrol/inbox/', limit: 100 });
    const top = blobs.filter((b) => /^missioncontrol\/inbox\/[^/]+\.json$/.test(b.pathname)).sort((a, b) => b.pathname.localeCompare(a.pathname)).slice(0, 10);
    const items = await Promise.all(top.map(async (b) => {
      const r = await get(b.pathname, { access: 'private', useCache: false }).catch(() => null);
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      const it = JSON.parse(await new Response(r.stream).text()) as InboxItem;
      const p = it.payload as Record<string, string>;
      return { kind: it.kind, at: et(it.at), by: it.by.name, summary: String(p.title ?? p.text ?? p.words ?? p.order ?? (p.target_label ? `Drive upload → ${p.target_label}` : p.target) ?? '').slice(0, 140) + (p.version ? ` ${p.version} ${p.verdict}` : '') };
    }));
    return items.filter((x): x is NonNullable<typeof x> => !!x);
  } catch { return []; }
}

/** mc_status / mc_waiting: read live at call time (the snapshot's ETag makes an unchanged read cheap). */
export async function mcRead(tool: string, args: Record<string, unknown>): Promise<McResult> {
  if (!missionConfigured()) return { ok: false, error: 'Mission Control isn’t connected here.' };
  const m = await loadMission('staff');
  if (!m) return { ok: false, error: 'The Mission Control snapshot could not be read just now.' };
  const age = Math.round((Date.now() - Date.parse(m.generated_at)) / 60000);
  const brief = (o: MissionState['orders'][number]) => {
    const a = o.attempts[o.attempts.length - 1];
    return { order: o.order, project: o.project, state: o.state, title: o.title, lane: o.lane, worker: a?.worker, latest: a?.note ? String(a.note).slice(0, 160) : undefined, last_beat: a ? et(a.last_beat) : undefined, ...(o.drafted_by ? { drafted_by: o.drafted_by, done_when: o.done_when, budget: o.budget } : {}) };
  };
  if (tool === 'mc_files') {
    const reg = await loadRegistry();
    const p = findProject(ctxOf(m), args.project);
    if ('error' in p) return { ok: false, ...p };
    const prod = reg?.productions[p.slug];
    if (!prod) return { ok: false, error: `${p.title} has no asset + tool registry record yet, so where its files live is not on record.` };
    return { ok: true, registry_as_of: et(reg?.generated_at), ...helixFiles(prod, p.title, args.asset ? String(args.asset) : null) };
  }
  if (tool === 'mc_lanes') {
    const all = m.lanes ?? [];
    if (!all.length) return { ok: false, error: 'No project lanes are on record yet (no STATE.md files have been published).' };
    const hit = matchLanes(all, args.project);
    if (!hit.length) return { ok: false, error: `No lane called “${args.project}”.`, choices: all.map((l) => l.name) };
    return { ok: true, snapshot: `${age} min old (generated ${et(m.generated_at)})`, waiting_on_operator: hit.filter((l) => l.waiting_on_you).length, lanes: sortLanes(hit).map((l) => laneView(l)) };
  }
  if (tool === 'mc_rfp') {
    const all = m.rfps ?? [];
    // the model sometimes names the argument differently; any of these means "which solicitation"
    args = { ...args, opportunity: args.opportunity ?? args.query ?? args.name ?? args.solicitation ?? args.project ?? args.rfp ?? args.bid };
    if (!all.length) return { ok: false, error: 'The Reader hasn’t read any solicitations yet, so there are no checked facts to brief from.' };
    if (!String(args.opportunity ?? '').trim()) return { ok: true, snapshot: `${age} min old`, read: all.map((r) => ({ solicitation: r.name, buyer: r.buyer, facts: r.facts.length, flags: r.flags.length, problem: r.problem ?? undefined })) };
    const hit = matchRfps(all, args.opportunity);
    if (!hit.length) return { ok: false, error: `The Reader hasn’t read anything matching “${args.opportunity}”. Offer to send it to the Reader (a draft order).`, choices: all.map((r) => r.name) };
    if (hit.length > 1) return { ok: false, error: 'More than one solicitation matches. Which one?', choices: hit.map((r) => r.name) };
    return { ok: true, snapshot: `${age} min old (generated ${et(m.generated_at)})`, ...rfpView(hit[0], { find: args.find, group: args.group }) };
  }
  if (tool === 'mc_waiting') {
    return { ok: true, snapshot: `${age} min old`, open_asks: m.journal?.open_asks.map((a) => ({ key: a.key, project: a.project, ask: a.title, order: a.order, since: et(a.at) })) ?? [],
      drafts_waiting_approval: m.orders.filter((o) => o.state === 'draft').map(brief), not_yet_applied: await pending() };
  }
  const want = String(args.order ?? '').trim().toUpperCase();
  const proj = String(args.project ?? '').trim().toLowerCase();
  const sinceRaw = String(args.since ?? '').trim().toLowerCase();
  const since = sinceRaw === 'today' ? Date.now() - 24 * 3600_000 : sinceRaw ? Date.parse(sinceRaw) : NaN;
  const pslugs = proj ? m.projects.filter((p) => p.slug === proj || `${p.slug} ${p.title}`.toLowerCase().includes(proj)).map((p) => p.slug) : [];
  if (proj && !pslugs.length) return { ok: false, error: `No production called “${args.project}”.`, choices: m.projects.map((p) => p.title) };
  let orders = m.orders.filter((o) => (!want || o.order.toUpperCase() === want) && (!pslugs.length || pslugs.includes(o.project)));
  if (want && !orders.length) return { ok: false, error: `No order called “${want}”.` };
  const live = orders.filter((o) => ['running', 'stale', 'queued', 'draft'].includes(o.state));
  orders = want ? orders : [...live, ...orders.filter((o) => !live.includes(o))].slice(0, 12);
  const inWindow = (at?: string | null) => !Number.isFinite(since) || (at ? Date.parse(at) >= since : false);
  const verdicts = m.feed.filter((f) => f.kind === 'version.verdict' && (!pslugs.length || pslugs.includes(f.project)) && inWindow(f.at)).slice(0, 6)
    .map((f) => ({ project: f.project, title: f.title, at: et(f.at) }));
  const journal = (m.journal?.recent ?? []).filter((j) => (!pslugs.length || pslugs.includes(j.project)) && inWindow(j.at)).slice(0, 10).map((j) => ({ kind: j.kind, project: j.project, text: j.title, at: et(j.at) }));
  const projects = pslugs.length ? m.projects.filter((p) => pslugs.includes(p.slug)).map((p) => ({ title: p.title, stage: p.stage, latest_version: p.latest_version, versions: p.versions, last_verified: et(p.last_verified_at), milestones: p.milestones.map((x) => `${x.label} [${x.status}]`) })) : undefined;
  return { ok: true, snapshot: `${age} min old (generated ${et(m.generated_at)})`, orders: orders.map(brief), projects, journal, verdicts, waiting_on_operator: m.journal?.open_asks.length ?? 0, not_yet_applied: await pending() };
}

/** A write: resolve and summarize, sign it for this person, change nothing. */
export async function mcPropose(tool: string, args: Record<string, unknown>, who: McWho): Promise<McResult> {
  if (!mcSigningReady()) return { ok: false, error: 'Helix isn’t set up to make changes here yet.' };
  const m = missionConfigured() ? await loadMission('staff') : null;
  if (!m) return { ok: false, error: 'The Mission Control snapshot could not be read just now, so nothing can be checked. Try again shortly.' };
  const ctx = { ...ctxOf(m), ...(tool === 'mc_drive_upload' ? { registry: await loadRegistry() } : {}) };
  const pr = tool === 'mc_draft_order' ? findProject(ctx, args.project) : null;
  const plan = planWrite(tool, args, ctx, who.role, pr && !('error' in pr) ? draftOrderId(pr.slug) : undefined);
  if (!plan.ok) return { ok: false, error: plan.error, choices: plan.choices };
  const order = (plan as { payload?: { order?: unknown } }).payload?.order;
  return { ok: true, needs_yes: true, summary: plan.summary, token: signWrite(plan, who), ...(order ? { order: String(order) } : {}), say: `Read this back and ask: ${plan.summary} Shall I? Call mc_confirm with the token only after a clear yes.` };
}

async function store(item: InboxItem): Promise<'stored' | 'already'> {
  try {
    await put(inboxPath(item.id), JSON.stringify(item), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false });
    return 'stored';
  } catch (e) {
    // The same yes twice (voice and a tap, or a retry) lands on the same name: already recorded, not an error.
    if (/exist/i.test(e instanceof Error ? e.message : String(e))) return 'already';
    throw e;
  }
}

/** The yes: write the inbox item (once), hand back the undo token. */
export async function mcConfirm(token: string, who: McWho): Promise<McResult> {
  const c = confirmWrite(token, who);
  if ('error' in c) return { ok: false, error: c.error };
  try {
    const r = await store(c.item);
    return { ok: true, done: `${c.summary.replace(/\.$/, '')}. ${r === 'already' ? 'It was already recorded.' : 'Recorded; it lands in Mission Control within a few minutes.'}`, undo: c.undo, undo_until: new Date(Date.now() + 10 * 60_000).toISOString(), item: c.item.id, ...(c.item.payload.order ? { order: String(c.item.payload.order), project: String(c.item.payload.project ?? '') } : {}) };
  } catch (e) {
    console.error(`[helix-mc] inbox write failed: ${e instanceof Error ? e.message : e}`);
    return { ok: false, error: 'Mission Control couldn’t take that just now. Nothing was recorded.' };
  }
}

/** Undo within ten minutes: a compensating inbox item (the ledger stays append-only). */
export async function mcUndo(token: string, who: McWho): Promise<McResult> {
  const u = undoItem(token, who);
  if ('error' in u) return { ok: false, error: u.error };
  try {
    await store(u.item);
    return { ok: true, done: `Undone: ${u.summary.replace(/\.$/, '')} is withdrawn (Mission Control shows it within a few minutes).` };
  } catch (e) {
    console.error(`[helix-mc] inbox undo failed: ${e instanceof Error ? e.message : e}`);
    return { ok: false, error: 'Couldn’t undo just now. Try again.' };
  }
}

/** One entry point for the voice route and the typed loop. */
export async function runMc(tool: string, args: Record<string, unknown>, who: McWho): Promise<McResult> {
  // The Capture room (government contracting) rides the same Yes / Undo lane; its tokens start "cap."
  if (tool === 'mc_capture_status') return captureRead(args);
  if (tool === 'mc_capture') return capturePropose(args, who);
  if ((tool === 'mc_confirm' || tool === 'mc_undo') && isCaptureToken(args.token)) return tool === 'mc_confirm' ? captureConfirm(String(args.token), who) : captureUndo(String(args.token), who);
  if (tool === 'mc_status' || tool === 'mc_waiting' || tool === 'mc_files' || tool === 'mc_lanes' || tool === 'mc_rfp') return mcRead(tool, args);
  if (tool === 'mc_confirm') return mcConfirm(String(args.token ?? ''), who);
  if (tool === 'mc_undo') return mcUndo(String(args.token ?? ''), who);
  return mcPropose(tool, args, who);
}
