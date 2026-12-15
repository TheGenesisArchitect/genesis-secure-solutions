// Review player + live costs, server half (Writers Console v2.1). Private Blob only; staff routes call it.
//   writers/rooms/<roomId>/state/staff_marks.json   the marks (ETag writes; writer routes never touch this key)
//   writers/ear/<jobId>.json                        the worker's ear report (open-engine rows, retake re-checks)
//   writers/costs/<jobId>-a<attempt>.json           the worker's COSTS.json per attempt (writers.costs/1, validated on the way in;
//                                                   the legacy per-job writers/costs/<jobId>.json is still read)
//   writers/fixes/<jobId>/<fixId>.json              queued fix plans (create-only)
import 'server-only';
import { list } from '@vercel/blob';
import { getViewer } from '@/lib/session';
import { loadManifest, mediaKey, parseScript, stateKey, type RoomManifest, type ScriptLine } from '@/lib/writers';
import { readJson, writeJson, workerDeps } from '@/lib/writers-accounts-deps';
import { roomDocKey, NEXT_DOC } from '@/lib/writers-revisions';
import { MARKS_KEY, buildEarQueue, readEar, readMarks, releaseLines, staffName, type MarkDoc } from '@/lib/writers-ear';
import { dedupeAttempts, parseCostsKey, rollup, validateCosts, type CostsDoc } from '@/lib/writers-costs';
import { ROOM_KPIS } from '@/lib/writers-kpis';
import type { EarDeps } from '@/lib/writers-ear-handlers';
import type { Job } from '@/lib/writers-accounts';

/** The staff variant: a staged revision (manifest.next.json) when there is one, so new takes are what staff hear. */
export async function staffManifest(roomId: string): Promise<{ m: RoomManifest; staged: boolean } | null> {
  const next = await readJson(roomDocKey(roomId, NEXT_DOC)).catch(() => null);
  const n = next?.json as RoomManifest | undefined;
  if (n && n.schema === 'writers.room/1' && n.roomId === roomId) return { m: n, staged: true };
  const m = await loadManifest(roomId).catch(() => null);
  return m ? { m, staged: false } : null;
}

export async function scriptLines(m: RoomManifest): Promise<ScriptLine[] | null> {
  const p = m.read?.script?.path;
  if (!p) return null;
  const r = await readJson(mediaKey(m.roomId, p)).catch(() => null);
  return parseScript(r?.json)?.lines ?? null;
}

export const earDeps: EarDeps = {
  viewer: () => getViewer(),
  lines: async (roomId) => { const sm = await staffManifest(roomId); return sm ? scriptLines(sm.m) : null; },
  readMarks: async (roomId) => { const r = await readJson(stateKey(roomId, MARKS_KEY)); return r ? { value: r.json, etag: r.etag } : null; },
  writeMarks: (roomId, doc, etag) => writeJson(stateKey(roomId, MARKS_KEY), doc, etag),
  readJob: (jobId) => workerDeps.readJob(jobId),
  writeJob: (job, etag) => workerDeps.writeJob(job, etag),
  putFixPlan: (key, plan) => writeJson(key, plan, null),
};

/** The cockpit's player + queue: media paths for the staff media route, the queue, marks (staff names only). */
export async function loadEarView(roomId: string, job: Job | null, review: unknown) {
  const sm = await staffManifest(roomId);
  if (!sm) return null;
  const lines = (await scriptLines(sm.m)) ?? [];
  const [mr, er] = await Promise.all([
    readJson(stateKey(roomId, MARKS_KEY)).catch(() => null),
    job ? readJson(`writers/ear/${job.jobId}.json`).catch(() => null) : null,
  ]);
  const marks: MarkDoc = readMarks(mr?.json ?? null);
  const ear = readEar(er?.json ?? null);
  const pv = (sm.m as RoomManifest & { preview?: { scenes_ready?: number; scenes_total?: number } }).preview;
  const preview = pv ? { scenes_ready: Number(pv.scenes_ready) || 0, scenes_total: Number(pv.scenes_total) || 0 } : null;
  const q = buildEarQueue({ lines, review: review as never, ear, marks, preview, scenes: sm.m.scenes ?? [] });
  return {
    staged: sm.staged,
    full: sm.m.read?.full?.path ?? null,
    chapters: (sm.m.read?.chapters ?? []).map((c) => ({ scene: c.scene, path: c.media.path, title: sm.m.scenes.find((s) => s.n === c.scene)?.title ?? '' })),
    items: q.items.map((it) => ({ ...it, mark: it.mark ? { ...it.mark, by: staffName(it.mark.by) } : null })),
    drops: q.drops,
    releaseLines: releaseLines(q.items),
    fixRequest: job?.fixRequest ? { ...job.fixRequest, by: staffName(job.fixRequest.by) } : null,
    ear: ear ? { fixId: ear.fixId, at: ear.at } : null,
  };
}

/** every stored COSTS.json, validated again on the way out */
export async function loadLiveCosts(): Promise<CostsDoc[]> {
  const out: { doc: CostsDoc; legacy: boolean }[] = [];
  let cursor: string | undefined;
  try {
    do {
      const page = await list({ prefix: 'writers/costs/', cursor, limit: 1000 });
      for (const b of page.blobs) {
        const k = parseCostsKey(b.pathname);
        if (!k) continue;
        const r = await readJson(b.pathname).catch(() => null);
        const c = r ? validateCosts(r.json, k.jobId) : null;
        if (c && typeof c === 'object' && (k.attempt === null || k.attempt === c.attempt)) out.push({ doc: c, legacy: k.attempt === null });
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
  } catch { /* no costs yet, or the listing failed: the backfill still shows */ }
  return dedupeAttempts(out);
}

export async function costsRollup() {
  return rollup(ROOM_KPIS, await loadLiveCosts());
}
