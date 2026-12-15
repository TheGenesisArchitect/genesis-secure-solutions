// Writer's Room registry, server half (Writers Console v2): reads private Blob and builds the RegistryInput for
// lib/writers-registry.ts, plus the per-room cockpit and per-writer detail. Staff only (the API route checks). Nothing
// returned here carries an email, a storage path or a token.
import 'server-only';
import { loadAccess, loadManifest, loadShares, readState, type RoomManifest } from '@/lib/writers';
import { accountDeps, readJson } from '@/lib/writers-accounts-deps';
import { loadBibleStaff, loadWriterState } from '@/components/writers/data';
import { REVIEW_REF, jobKey, openFlags, type Account, type Job, type ReleaseFacts } from '@/lib/writers-accounts';
import { buildRegistry, findRoom, type JobFacts, type ManifestFacts, type Registry, type StateFacts } from '@/lib/writers-registry';
import { revisionsOf } from '@/lib/writers-revisions';
import { ROOM_KPIS } from '@/lib/writers-kpis';
import { costsRollup, loadEarView } from '@/lib/writers-ear-server';
import { staffName } from '@/lib/writers-ear';
import type { ReleaseRecord } from '@/lib/writers-accounts';

/** a release record for the console: who by first name only, never the address */
const publicRecord = (r: ReleaseRecord | null) => (r ? { ...r, releasedBy: staffName(r.releasedBy), decidedBy: r.decidedBy ? staffName(r.decidedBy) : undefined,
  waivers: r.waivers?.map((w) => ({ ...w, by: staffName(w.by) })) } : null);

type Preview = { scenes_ready: number; scenes_total: number } | null;
const previewOf = (m: RoomManifest | null): Preview => {
  const pv = (m as (RoomManifest & { preview?: { scenes_ready?: unknown; scenes_total?: unknown } }) | null)?.preview;
  return pv && typeof pv === 'object' ? { scenes_ready: Number(pv.scenes_ready) || 0, scenes_total: Number(pv.scenes_total) || 0 } : null;
};
const versionOf = (m: RoomManifest) => m.revision?.version ?? (/v\d+\.\d+/.exec(m.read?.title ?? '')?.[0] ?? null);

function manifestFacts(m: RoomManifest | null): ManifestFacts | null {
  if (!m) return null;
  return {
    title: m.title, kind: m.kind, pages: m.pages, generated_at: m.generated_at, version: versionOf(m),
    scenes: m.scenes?.length ?? 0, characters: m.characters?.length ?? 0, minutes: Math.round(((m.read?.duration_s ?? 0) / 60) * 10) / 10,
    toConfirm: (m.corrections ?? []).filter((c) => c.writer_to_confirm).length, preview: previewOf(m),
  };
}

async function readJob(jobId: string): Promise<Job | null> {
  const r = await readJson(jobKey(jobId));
  const j = r?.json as Job | undefined;
  return j && j.schema === 'writers.job/1' && j.jobId === jobId ? j : null;
}
const jobFacts = (j: Job | null): JobFacts | null => {
  if (!j) return null;
  const last = j.history?.length ? j.history[j.history.length - 1] : null;
  return { status: j.status, verdict: j.verdict ?? null, step: j.step ?? null, updatedAt: j.updatedAt ?? null, last: last ? `${last.event}${last.detail ? `: ${last.detail}` : ''}`.slice(0, 160) : null, failed: j.error ?? null };
};

async function writerName(roomId: string): Promise<string> {
  const w = await readState<{ name?: unknown }>(roomId, 'writer').catch(() => null);
  return typeof w?.name === 'string' ? w.name.trim().slice(0, 80) : '';
}

/** Everything the registry needs, read in parallel. */
export async function loadRegistry(nowMs = Date.now()): Promise<{ registry: Registry; manifests: Record<string, RoomManifest | null>; jobs: Record<string, Job | null> }> {
  const [access, accounts, shares] = await Promise.all([
    loadAccess().catch(() => ({ schema: 'writers.access/1' as const, rooms: [] })),
    accountDeps.listAccounts().catch(() => [] as Account[]),
    loadShares().catch(() => null),
  ]);
  const roomIds = [...new Set([...access.rooms.map((r) => r.roomId), ...accounts.flatMap((a) => a.projects.map((p) => p.roomId).filter((x): x is string => !!x))])];
  const jobIds = [...new Set(accounts.flatMap((a) => a.projects.map((p) => p.jobId).filter((x): x is string => !!x)))];
  const [ms, names, sts, js] = await Promise.all([
    Promise.all(roomIds.map((id) => loadManifest(id).catch(() => null))),
    Promise.all(roomIds.map((id) => writerName(id))),
    Promise.all(roomIds.map((id) => loadWriterState(id).catch(() => null))),
    Promise.all(jobIds.map((id) => readJob(id).catch(() => null))),
  ]);
  const manifests: Record<string, RoomManifest | null> = {}, jobs: Record<string, Job | null> = {};
  const mf: Record<string, ManifestFacts | null> = {}, wn: Record<string, string> = {}, stf: Record<string, StateFacts | null> = {}, jf: Record<string, JobFacts | null> = {};
  roomIds.forEach((id, i) => {
    manifests[id] = ms[i]; mf[id] = manifestFacts(ms[i]); if (names[i]) wn[id] = names[i];
    const s = sts[i], m = ms[i];
    if (s) {
      const flagged = (m?.corrections ?? []).filter((c) => c.writer_to_confirm);
      const ats = [...Object.values(s.corrections).map((c) => c.at ?? ''), ...Object.values(s.requests).map((r) => r.at ?? ''), ...s.notes.map((n) => n.at)].filter(Boolean).sort();
      stf[id] = {
        answers: flagged.filter((c) => s.corrections[c.line]).length, openToConfirm: flagged.filter((c) => !s.corrections[c.line]).length,
        requests: Object.keys(s.requests).length, notes: s.notes.length, lastAt: ats.length ? ats[ats.length - 1] : null,
      };
    } else stf[id] = null;
  });
  jobIds.forEach((id, i) => { jobs[id] = js[i]; jf[id] = jobFacts(js[i]); });
  const shareCount: Record<string, number> = {};
  for (const [id, r] of Object.entries(shares?.rooms ?? {})) shareCount[id] = r.people.length;
  const registry = buildRegistry({
    access: access.rooms.map((r) => ({ roomId: r.roomId, people: r.emails.length })),
    accounts, manifests: mf, writerNames: wn, jobs: jf, states: stf, shares: shareCount, nowMs,
  });
  return { registry, manifests, jobs };
}

export const kpiFor = (roomId: string | null) => (roomId ? ROOM_KPIS.rooms.find((k) => k.roomId === roomId) ?? null : null);
export const kpisAll = () => ROOM_KPIS;

/** The room cockpit: registry row + what the manifest, job, REVIEW.json, room state, shares, bible and KPIs say. */
export async function loadRoomDetail(key: string) {
  const { registry, manifests, jobs } = await loadRegistry();
  const room = findRoom(registry, key);
  if (!room) return null;
  const m = room.roomId ? manifests[room.roomId] ?? null : null;
  const job = room.jobId ? jobs[room.jobId] ?? null : null;
  // access-list rooms have no job: their REVIEW.json (if any) sits next to the manifest
  const ref = job?.reviewRef && REVIEW_REF.test(job.reviewRef) ? job.reviewRef : room.roomId ? `writers/rooms/${room.roomId}/REVIEW.json` : null;
  const rev = ref ? ((await readJson(ref))?.json as { verdict?: unknown; reasons?: unknown; checks?: unknown; rerender_count?: unknown; reviewed_at?: unknown } | undefined) ?? null : null;
  const reasons = Array.isArray(rev?.reasons) ? rev!.reasons.filter((x): x is string => typeof x === 'string').slice(0, 40) : [];
  const checks = Array.isArray(rev?.checks) ? (rev!.checks as { id?: unknown; status?: unknown }[]).filter((c) => typeof c?.id === 'string').map((c) => ({ id: String(c.id), status: String(c.status ?? '') })) : [];
  const [st, bible, shares] = await Promise.all([
    room.roomId ? loadWriterState(room.roomId).catch(() => null) : null,
    room.roomId ? loadBibleStaff(room.roomId).catch(() => null) : null,
    loadShares().catch(() => null),
  ]);
  const ear = room.roomId ? await loadEarView(room.roomId, job, rev).catch(() => null) : null;
  const facts: ReleaseFacts = { verdict: job?.verdict ?? null, reasons, preview: previewOf(m), lines: ear?.releaseLines ?? [] };
  const costs = await costsRollup().catch(() => null);
  const account = room.accountId ? (await accountDeps.readAccount(room.accountId).catch(() => null))?.value ?? null : null;
  const project = account?.projects.find((p) => p.projectId === room.projectId) ?? null;
  const share = room.roomId ? shares?.rooms[room.roomId] : undefined;
  return {
    room,
    manifest: m ? {
      title: m.title, kind: m.kind, pages: m.pages, generated_at: m.generated_at, tier: m.tier, version: versionOf(m), minutes: Math.round(((m.read?.duration_s ?? 0) / 60) * 10) / 10,
      scenes: m.scenes?.length ?? 0, preview: previewOf(m), revision: m.revision ?? null,
      cast: (m.characters ?? []).map((c) => ({ id: c.id, name: c.name, lines: c.lines, note: (c.note ?? '').slice(0, 140) })),
      covers: (m.covers ?? []).map((c) => ({ id: c.id, label: c.label })),
      corrections: (m.corrections ?? []).map((c) => ({ line: c.line, scene: c.scene, who: c.who, why: c.why, writer_to_confirm: c.writer_to_confirm, answer: st?.corrections[c.line]?.decision ?? null })),
    } : null,
    job: job ? {
      status: job.status, verdict: job.verdict ?? null, attempt: job.attempt ?? 0, step: job.step ?? null, error: job.error ?? null, updatedAt: job.updatedAt ?? null,
      history: (job.history ?? []).slice(-40).reverse().map((h) => ({ at: h.at, event: h.event, detail: (h.detail ?? '').slice(0, 200) })),
      direct: job.direct ? { model: job.direct.model, usd_est: job.direct.usd_est } : null,
    } : null,
    review: rev ? { verdict: typeof rev.verdict === 'string' ? rev.verdict : null, reasons, checks, rerender: Number(rev.rerender_count) || 0, at: typeof rev.reviewed_at === 'string' ? rev.reviewed_at : null } : null,
    release: { facts, open: openFlags(facts), record: publicRecord(project?.release ?? null), releasable: !!room.accountId && !!room.projectId && !!room.roomId && !room.released },
    ear,
    cost: costs?.rooms.find((r) => r.roomId === room.roomId) ?? null,
    // notes without their author id (the writer's or a reviewer's address never leaves the server)
    state: st ? { notes: st.notes.slice(-50).reverse().map((x) => ({ id: x.id, text: x.text, scene: x.scene, at: x.at })), requests: Object.entries(st.requests).map(([item, r]) => ({ item, at: r.at ?? null })) } : null,
    sharing: share ? { people: share.people.length, invites: share.invites.length, downloads: share.downloads, log: share.log.slice(-20).reverse().map((l) => ({ at: l.at, what: l.action })) } : null,
    bible: bible ? { versions: bible.head.versions.length, building: !!bible.head.build, builds: bible.usage?.builds?.length ?? 0, usd: Math.round((bible.usage?.builds ?? []).reduce((s, b) => s + (b.usd_est || 0), 0) * 100) / 100 } : null,
    revisions: project ? (() => { const r = revisionsOf(project); return { live: r.live, staged: r.staged ? r.staged.version : null, history: r.history.length }; })() : null,
    kpi: kpiFor(room.roomId),
  };
}

/** One writer (tenant): plan, slots, rooms, a merged activity feed from their jobs, and their rooms' KPIs. */
export async function loadWriterDetail(key: string) {
  const { registry, jobs } = await loadRegistry();
  const t = registry.tenants.find((x) => x.key === key);
  if (!t) return null;
  const activity = t.rooms.flatMap((r) => (r.jobId && jobs[r.jobId]?.history ? jobs[r.jobId]!.history!.map((h) => ({ at: h.at, title: r.title, roomKey: r.key, event: h.event })) : []))
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40);
  const kpis = t.rooms.map((r) => kpiFor(r.roomId)).filter((k): k is NonNullable<typeof k> => !!k);
  return {
    tenant: t, activity,
    cost: { recorded_usd: Math.round(kpis.reduce((s, k) => s + k.recorded_usd, 0) * 100) / 100, with_estimate_usd: Math.round(kpis.reduce((s, k) => s + k.with_estimate_usd, 0) * 100) / 100, rooms: kpis.length },
    needs: registry.needs.filter((n) => t.rooms.some((r) => r.key === n.roomKey)),
  };
}
