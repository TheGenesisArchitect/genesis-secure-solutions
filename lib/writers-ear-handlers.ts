// Staff door of the review player (Writers Console v2.1): POST /api/console/writers/ear. Staff only, same-origin JSON.
//   { action: 'mark', roomId, line, mark: 'keep'|'redo'|'cue', cue? }   saved in the room's private state `staff_marks`
//   { action: 'clear', roomId, line }                                   removes a mark
//   { action: 'plan', roomId, jobId? }                                  the fix plan + estimate for the current marks (no write)
//   { action: 'run_fixes', roomId, jobId, confirm: true, credits_worst } queue the plan for the worker (no spend here: a pod
//                                                                       picks it up with action fix-plan). credits_worst must
//                                                                       match the estimate the staff member was shown.
// The writer's words are never edited: validateMark refuses any field that could carry words, and a cue must be
// whitelisted delivery tags anchored on the writer's exact text. Injectable deps; scripts/test-writers-ear.mts.
import { FIX_ID, JOB_ID, fixPlanKey, randomId, type Job } from './writers-accounts.ts';
import { mutateDoc, readJsonBody, type Stored } from './writers-account-handlers.ts';
import { sameOrigin } from './writers-handlers.ts';
import { ROOM_ID, type ScriptLine } from './writers-core.ts';
import { buildFixPlan, clearMark, readMarks, setMark, stampFix, validateMark, type FixPlan, type MarkDoc } from './writers-ear.ts';
import type { Viewer } from './session.ts';

export type EarDeps = {
  viewer: () => Promise<Viewer | null>;
  /** the room's read-along script lines (writers.script/1 via the manifest; staff variant), or null */
  lines: (roomId: string) => Promise<ScriptLine[] | null>;
  readMarks: (roomId: string) => Promise<Stored<unknown> | null>;
  /** etag null = create-only */
  writeMarks: (roomId: string, doc: MarkDoc, etag: string | null) => Promise<'ok' | 'conflict'>;
  readJob: (jobId: string) => Promise<Stored<Job> | null>;
  writeJob: (job: Job, etag: string) => Promise<'ok' | 'conflict'>;
  /** create-only write of writers/fixes/<jobId>/<fixId>.json */
  putFixPlan: (key: string, plan: FixPlan) => Promise<'ok' | 'conflict'>;
  now?: () => number;
  randomBytes?: (n: number) => Uint8Array;
};

const H = { 'cache-control': 'private, no-store' };
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: H });
const ERR = (status: number, error: string, extra: Record<string, unknown> = {}) => J({ error, ...extra }, status);

async function mutateMarks(d: EarDeps, roomId: string, fn: (m: MarkDoc) => MarkDoc | string) {
  for (let i = 0; i < 6; i++) {
    const cur = await d.readMarks(roomId);
    const next = fn(readMarks(cur?.value ?? null));
    if (typeof next === 'string') return { ok: false as const, reason: next };
    if ((await d.writeMarks(roomId, next, cur ? cur.etag : null)) === 'ok') return { ok: true as const, value: next };
  }
  return { ok: false as const, reason: 'busy: try again' };
}

/** the job of this room (job.roomId must match), for plan / run_fixes */
async function roomJob(d: EarDeps, roomId: string, jobId: unknown): Promise<Stored<Job> | string | null> {
  if (jobId === undefined || jobId === null) return null;
  if (typeof jobId !== 'string' || !JOB_ID.test(jobId)) return 'bad jobId';
  const j = await d.readJob(jobId);
  if (!j || j.value.roomId !== roomId) return 'that job is not this room\'s';
  return j;
}

export async function earPOST(req: Request, d: EarDeps): Promise<Response> {
  if (!sameOrigin(req)) return ERR(403, 'not allowed');
  const v = await d.viewer();
  if (!v?.staff) return ERR(401, 'staff only');
  const r = await readJsonBody(req, 16 * 1024);
  if (!r.ok) return r.res;
  const b = r.body;
  const nowMs = (d.now ?? Date.now)();
  const roomId = typeof b.roomId === 'string' && ROOM_ID.test(b.roomId) ? b.roomId : null;
  if (!roomId) return ERR(400, 'bad roomId');
  const by = `staff:${v.email}`;

  if (b.action === 'mark' || b.action === 'clear') {
    const line = Number.isInteger(b.line) ? (b.line as number) : -1;
    if (line < 0 || line > 99999) return ERR(400, 'bad line');
    if (b.action === 'clear') {
      const res = await mutateMarks(d, roomId, (m) => clearMark(m, line));
      return res.ok ? J({ ok: true, line, mark: null }) : ERR(409, res.reason);
    }
    const lines = await d.lines(roomId);
    if (!lines) return ERR(404, 'no read-along script in this room');
    const { action: _a, roomId: _r, line: _l, ...rest } = b;
    const m = validateMark(rest, lines.find((x) => x.i === line) ?? null);
    if (typeof m === 'string') return ERR(400, m);
    const res = await mutateMarks(d, roomId, (doc) => setMark(doc, line, m, by, nowMs));
    return res.ok ? J({ ok: true, line, mark: res.value.marks[String(line)] }) : ERR(409, res.reason);
  }

  if (b.action === 'plan' || b.action === 'run_fixes') {
    const job = await roomJob(d, roomId, b.jobId);
    if (typeof job === 'string') return ERR(400, job);
    const lines = await d.lines(roomId);
    if (!lines) return ERR(404, 'no read-along script in this room');
    const cur = await d.readMarks(roomId);
    const marks = readMarks(cur?.value ?? null);
    const fixId = `fx${randomId(10, d.randomBytes)}`;
    const round = (job?.value.attempt ?? 0) + 1;
    const built = buildFixPlan(marks, lines, { fixId, jobId: job ? job.value.jobId : null, roomId, round });
    if (typeof built === 'string') return ERR(409, built);
    if (b.action === 'plan') {
      return J({ plan: built.plan, estimate: built.estimate, queueable: !!job,
        // legacy access-list rooms (no job): the studio runs it from the engine folder instead
        local: job ? null : `python worker.py run --job <jobId> --fix fix_plan_${roomId}.json` });
    }
    if (!job) return ERR(409, 'this room has no job to queue; run the plan locally');
    if (b.confirm !== true) return ERR(400, 'confirm: true is required (nothing is spent until a pod runs it)');
    if (b.credits_worst !== built.estimate.credits_worst) return ERR(409, 'the marks changed since the estimate; review it again', { estimate: built.estimate });
    if (job.value.fixRequest && job.value.fixRequest.status !== 'done') return ERR(409, `a fix is already ${job.value.fixRequest.status} for this job`);
    if (!FIX_ID.test(fixId)) return ERR(500, 'id');
    if ((await d.putFixPlan(fixPlanKey(job.value.jobId, fixId), built.plan)) !== 'ok') return ERR(409, 'try again');
    const at = new Date(nowMs).toISOString();
    const jr = await mutateDoc(() => d.readJob(job.value.jobId), (j, etag) => d.writeJob(j, etag), (j) => {
      if (j.fixRequest && j.fixRequest.status !== 'done') return `a fix is already ${j.fixRequest.status}`;
      const e = built.estimate;
      return { ...j, fixRequest: { fixId, at, by, status: 'queued' as const, rows: e.rows, estimate: { generations_worst: e.generations_worst, credits_worst: e.credits_worst, usd_worst: e.usd_worst } }, updatedAt: at,
        history: [...(j.history ?? []), { at, event: 'fix queued from the console', attempt: j.attempt ?? 0, detail: `${e.rows} row(s), up to ${e.credits_worst} credits` }].slice(-200) };
    });
    if (!jr.ok) return ERR(409, jr.reason);
    const st = await mutateMarks(d, roomId, (m) => stampFix(m, built.plan));
    return J({ ok: true, fixId, estimate: built.estimate, marksStamped: st.ok, next: 'queued: the next worker run with --fix queued picks it up' });
  }
  return ERR(400, 'unknown action');
}
