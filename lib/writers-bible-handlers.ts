// Writer's Room Character Bible: the request handlers for /api/writers/bible and the build runner, with their I/O
// injected (scripts/test-writers.mts runs them on synthetic rooms with a fake model). No server-only imports.
//   GET  ?r=<roomId>                          -> the writer's view (bible, build progress, versions; never usage)
//   POST {roomId, action:'build_bible'}       -> starts a build (one at a time per room, 3 a day), answers at once
//   POST {roomId, action:'edit_bible', characterId, field, value}
//   POST {roomId, action:'answer_question', characterId?, questionId, answer}
//   POST {roomId, action:'restore_bible', version}
// Same permissions as the room's 'request' action: anyone who may open the room (the writer, staff). No staff approval
// sits between a build and the writer: the validator is the gate. The script is never changed.
// Storage (room state, ETag-guarded): 'bible' = the head (version log, build, daily count); each version's document
// is its own create-only key 'bible-<v>-<rand>'; 'bible_usage' = tokens and cost per build (staff only).
import { ROOM_ID, type ReadScript, type RoomManifest } from './writers-core.ts';
import { makeUploadId, sameOrigin, type Deps } from './writers-handlers.ts';
import {
  BIBLE_HEAD_KEY, BIBLE_SYSTEM, BIBLE_USAGE_KEY, BUILD_STEPS, answerQuestion, appendVersion, applyEdit, assembleDraft, batchCast, bibleCtx,
  characterPrompt, characterSchema, claimBuild, effectiveBuild, mergeRebuild, measureCast, nextLabel, nextVersion, readHead, spinePrompt,
  spineSchema, validateBible, validateBibleAction, writerBibleView, type Bible, type BibleEntry, type BibleHead, type SpineOut,
} from './writers-bible.ts';

export type BibleCallIn = { pass: 'spine' | 'characters'; system: string; user: string; schema: Record<string, unknown>; maxTokens: number; timeoutMs: number; deadlineMs: number };
export type BibleCallUsage = { pass: string; model: string; served_by: string | null; input_tokens: number; output_tokens: number; usd_est: number; seconds: number; fallback?: boolean };
export type BibleCall = (x: BibleCallIn) => Promise<{ raw: unknown | null; usage: BibleCallUsage }>;

export type BibleDeps = Pick<Deps, 'viewer' | 'canOpen' | 'canEdit' | 'manifest' | 'readState' | 'readStateTagged' | 'writeStateIf' | 'now' | 'randomBytes'> & {
  /** read/script.json of the room (writers.script/1), or null */
  script: (m: RoomManifest) => Promise<ReadScript | null>;
  /** run work after the response (real: next/server after(), inside the route's maxDuration) */
  schedule: (job: () => Promise<void>) => void;
  call: BibleCall;
};

const H = { 'cache-control': 'private, no-store' };
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: H });
const ERR = (status: number, error: string) => J({ error }, status);
const BODY_MAX = 8 * 1024;
/** route budget: Vercel Pro allows 800 s; the build plans to finish inside ~760 s */
export const BUILD_BUDGET_MS = 760_000;
const SPINE_TIMEOUT = 300_000, PAGE_TIMEOUT = 330_000;

const nowOf = (d: BibleDeps) => (d.now ?? Date.now)();
const rand = (d: BibleDeps, n = 8) => makeUploadId(d.randomBytes).slice(0, n);
const namesOf = (m: RoomManifest) => new Map(m.characters.map((c) => [c.id, c.name]));

async function readDoc(d: BibleDeps, roomId: string, h: BibleHead): Promise<Bible | null> {
  if (h.current === null) return null;
  const e = h.versions.find((x) => x.v === h.current);
  return e ? d.readState<Bible>(roomId, e.key).catch(() => null) : null;
}

/** ETag read-modify-write of the head; fn returns null to leave it alone. */
export async function updateHead(d: BibleDeps, roomId: string, fn: (h: BibleHead) => BibleHead | null): Promise<BibleHead | null> {
  for (let i = 0; i < 8; i++) {
    if (i) await new Promise((r) => setTimeout(r, 120 * i));
    const cur = await d.readStateTagged<unknown>(roomId, BIBLE_HEAD_KEY);
    const next = fn(readHead(cur?.value));
    if (!next) return null;
    if ((await d.writeStateIf(roomId, BIBLE_HEAD_KEY, next, cur ? cur.etag : null)) === 'ok') return next;
  }
  throw new Error('bible head busy');
}

type Made = { doc: Bible; entry: Omit<BibleEntry, 'v' | 'key' | 'label'>; head?: (h: BibleHead) => BibleHead } | { status: number; error: string };

/** Append one version: the document goes to its own create-only key, then the head (ETag) points at it. A lost race
 *  re-reads and re-applies against the newest version, so nobody's change is lost. */
export async function commitVersion(d: BibleDeps, roomId: string, make: (h: BibleHead, cur: Bible | null) => Made): Promise<{ head: BibleHead; doc: Bible } | { status: number; error: string }> {
  for (let i = 0; i < 8; i++) {
    if (i) await new Promise((r) => setTimeout(r, 120 * i));
    const tagged = await d.readStateTagged<unknown>(roomId, BIBLE_HEAD_KEY);
    const h = readHead(tagged?.value);
    const cur = await readDoc(d, roomId, h);
    const r = make(h, cur);
    if ('error' in r) return r;
    const v = nextVersion(h);
    const label = nextLabel(cur?.version ?? null, r.entry.kind);
    const doc: Bible = { ...r.doc, version: label };
    const key = `bible-${v}-${rand(d, 6)}`;
    if ((await d.writeStateIf(roomId, key, doc, null)) !== 'ok') continue;
    let next = appendVersion(h, { ...r.entry, v, key, label });
    if (r.head) next = r.head(next);
    if ((await d.writeStateIf(roomId, BIBLE_HEAD_KEY, next, tagged ? tagged.etag : null)) === 'ok') return { head: next, doc };
  }
  return { status: 503, error: 'The room is busy, please try again.' };
}

/** GET /api/writers/bible?r=<roomId> */
export async function bibleGET(req: Request, d: BibleDeps): Promise<Response> {
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  const roomId = new URL(req.url).searchParams.get('r') ?? '';
  if (!ROOM_ID.test(roomId) || !(await d.canOpen(v, roomId))) return ERR(404, 'not found');
  const m = await d.manifest(roomId);
  if (!m) return ERR(404, 'not found');
  const h = readHead((await d.readState<unknown>(roomId, BIBLE_HEAD_KEY).catch(() => null)));
  return J(writerBibleView(h, await readDoc(d, roomId, h), nowOf(d), namesOf(m)));
}

const stale = (h: BibleHead, at: string): BibleHead => ({ ...h, performanceStale: true, staleSince: h.performanceStale && h.staleSince ? h.staleSince : at });

/** POST /api/writers/bible */
export async function biblePOST(req: Request, d: BibleDeps): Promise<Response> {
  if (!sameOrigin(req)) return ERR(403, 'not allowed');
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return ERR(415, 'send JSON');
  if (Number(req.headers.get('content-length') || 0) > BODY_MAX) return ERR(413, 'too large');
  const text = await req.text().catch(() => '');
  if (text.length > BODY_MAX) return ERR(413, 'too large');
  let body: unknown;
  try { body = JSON.parse(text); } catch { return ERR(400, 'bad JSON'); }
  const roomId = body && typeof body === 'object' ? (body as { roomId?: unknown }).roomId : undefined;
  if (typeof roomId !== 'string' || !ROOM_ID.test(roomId)) return ERR(400, 'bad room id');
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  if (!(await d.canOpen(v, roomId))) return ERR(404, 'not found');
  if (d.canEdit && !(await d.canEdit(v, roomId))) return ERR(403, 'The writer builds and edits the Character Bible; reviewers read it and leave notes.');
  const m = await d.manifest(roomId);
  if (!m) return ERR(404, 'not found');
  const chk = validateBibleAction(body);
  if (!chk.ok) return ERR(400, chk.error);
  const a = chk.a;
  const nowMs = nowOf(d), at = new Date(nowMs).toISOString();
  const view = async () => {
    const h = readHead(await d.readState<unknown>(roomId, BIBLE_HEAD_KEY).catch(() => null));
    return writerBibleView(h, await readDoc(d, roomId, h), nowOf(d), namesOf(m));
  };

  try {
    if (a.action === 'build_bible') {
      if (!m.read.script?.path) return ERR(409, 'The Character Bible is built from your read-along script, which this room does not have yet.');
      const id = rand(d, 12);
      let refused: { status: number; error: string } | null = null;
      await updateHead(d, roomId, (h) => {
        const c = claimBuild(h, nowMs, id, v.email);
        if ('error' in c) { refused = c; return null; }
        refused = null;
        return c.head;
      });
      if (refused) { const r = refused as { status: number; error: string }; return ERR(r.status, r.error); }
      d.schedule(() => runBibleBuild(roomId, id, v.email, d));
      return J(await view(), 202);
    }
    const cast = m.characters.filter((c) => c.id !== 'narrator').map((c) => ({ id: c.id, name: c.name, lines: c.lines }));
    let r: Awaited<ReturnType<typeof commitVersion>>;
    if (a.action === 'edit_bible') {
      r = await commitVersion(d, roomId, (_h, cur) => {
        const ch = cur?.characters[a.characterId];
        if (!cur || !ch) return { status: 404, error: 'That character is not in your bible yet.' };
        const next = applyEdit(ch, a.field, a.value, { cast });
        if (typeof next === 'string') return { status: 400, error: next };
        return { doc: { ...cur, characters: { ...cur.characters, [a.characterId]: next } }, entry: { at, by: v.email, kind: 'edit', characterId: a.characterId, field: a.field, text: a.value.slice(0, 280) }, head: (h) => stale(h, at) };
      });
    } else if (a.action === 'answer_question') {
      r = await commitVersion(d, roomId, (_h, cur) => {
        if (!cur) return { status: 404, error: 'Build your Character Bible first.' };
        const next = answerQuestion(cur, a.characterId ?? null, a.questionId, a.answer, v.email, at);
        if (typeof next === 'string') return { status: 404, error: next };
        return { doc: next, entry: { at, by: v.email, kind: 'answer', ...(a.characterId ? { characterId: a.characterId } : {}), field: `q.${a.questionId}`, text: a.answer.slice(0, 280) }, head: (h) => stale(h, at) };
      });
    } else {
      const target = a.version;
      const h0 = readHead(await d.readState<unknown>(roomId, BIBLE_HEAD_KEY));
      const e = h0.versions.find((x) => x.v === target);
      const old = e ? await d.readState<Bible>(roomId, e.key).catch(() => null) : null;
      if (!e || !old) return ERR(404, 'That version is no longer available.');
      r = await commitVersion(d, roomId, (h) => (h.current === target ? { status: 409, error: 'That version is already the current one.' }
        : { doc: old, entry: { at, by: v.email, kind: 'restore', from: target }, head: (x) => stale(x, at) }));
    }
    if ('error' in r) return ERR(r.status, r.error);
    return J(writerBibleView(r.head, r.doc, nowOf(d), namesOf(m)));
  } catch {
    return ERR(502, 'Could not save, please try again.');
  }
}

/** The build itself (runs after the response). Pass 1: story spine + turning points over the whole script. Pass 2:
 *  character pages in parallel batches, each given only the scenes its characters are in. Then the validator, then the
 *  merge with whatever the writer has edited meanwhile. Progress is written to the head for the room's live steps. */
export async function runBibleBuild(roomId: string, buildId: string, by: string, d: BibleDeps): Promise<void> {
  const t0 = nowOf(d);
  const usage: BibleCallUsage[] = [];
  const mine = (h: BibleHead) => h.build?.id === buildId && h.build.state === 'building';
  const step = (done: number, extra: Partial<NonNullable<BibleHead['build']>> = {}) => updateHead(d, roomId, (h) => (mine(h)
    ? { ...h, build: { ...h.build!, progress: { done, total: BUILD_STEPS.length, stage: BUILD_STEPS[Math.min(done, BUILD_STEPS.length - 1)] }, ...extra } } : null)).catch(() => null);
  const fail = async (error: string, detail: string) => {
    // a build that never reached the model cost nothing, so it does not count toward the day's 3
    await updateHead(d, roomId, (h) => (mine(h) ? { ...h, build: { ...h.build!, state: 'failed', finishedAt: new Date(nowOf(d)).toISOString(), error, detail: detail.slice(0, 300) },
      ...(usage.length ? {} : { builds: h.builds.filter((x) => x !== h.build!.startedAt) }) } : null)).catch(() => null);
  };
  try {
    const m = await d.manifest(roomId);
    const script = m ? await d.script(m) : null;
    if (!m || !script) return void (await fail('We could not read your script for the bible. Please try again in a little while.', 'manifest or read/script.json missing'));
    const ctx = bibleCtx(m, script);
    await step(1);
    const measured = measureCast(ctx);
    await step(2);
    const ids = ctx.cast.map((c) => c.id);
    const sp = await d.call({ pass: 'spine', system: BIBLE_SYSTEM, user: spinePrompt(ctx, measured, m.kind), schema: spineSchema(ids), maxTokens: 32000, timeoutMs: SPINE_TIMEOUT, deadlineMs: t0 + 420_000 });
    usage.push(sp.usage);
    if (!sp.raw) return void (await fail('We could not finish your Character Bible this time. Please try again in a few minutes.', 'spine pass declined'));
    const spine = sp.raw as SpineOut;
    const batches = batchCast(ctx, spine);
    let pagesDone = 0;
    await step(3, { pages: { done: 0, total: batches.length } });
    const results = await Promise.allSettled(batches.map(async (b) => {
      const out = await d.call({ pass: 'characters', system: BIBLE_SYSTEM, user: characterPrompt(ctx, b, spine, measured, m.kind), schema: characterSchema(b, ids), maxTokens: 48000, timeoutMs: PAGE_TIMEOUT, deadlineMs: t0 + BUILD_BUDGET_MS });
      usage.push(out.usage);
      pagesDone++;
      await step(3, { pages: { done: pagesDone, total: batches.length } });
      return out.raw;
    }));
    const pages = results.map((r) => (r.status === 'fulfilled' ? r.value : null)).filter(Boolean);
    const missed = results.filter((r) => r.status === 'rejected' || !r.value).length;
    if (!pages.length) return void (await fail('We could not finish your Character Bible this time. Please try again in a few minutes.', `all ${batches.length} character passes failed: ${results.map((r) => (r.status === 'rejected' ? String((r.reason as Error)?.message ?? r.reason) : 'declined')).join('; ').slice(0, 200)}`));
    await step(4);
    const at = new Date(nowOf(d)).toISOString();
    const { bible } = validateBible(assembleDraft(ctx, spine, pages), ctx, { generated: true, at, source: 'generated', measured, rand: () => rand(d, 8) });
    await step(5);
    const note = missed ? 'A few character pages came back thin. Rebuild later to fill them in; your edits are kept.' : undefined;
    const r = await commitVersion(d, roomId, (h, cur) => (mine(h)
      ? { doc: mergeRebuild(cur, bible), entry: { at, by, kind: 'build' }, head: (x) => ({ ...x, build: { ...x.build!, state: 'done', finishedAt: at, progress: { done: BUILD_STEPS.length, total: BUILD_STEPS.length, stage: 'Ready' }, ...(note ? { note } : {}) } }) }
      : { status: 409, error: 'superseded' }));
    if ('error' in r) await fail('We could not save your Character Bible. Please build again.', r.error);
  } catch (e) {
    await fail('We could not finish your Character Bible this time. Please try again in a few minutes.', String((e as Error)?.message ?? e));
  } finally {
    // staff-only usage record (never returned to a writer)
    const usd = Math.round(usage.reduce((a, u) => a + (u.usd_est || 0), 0) * 10000) / 10000;
    await (async () => {
      for (let i = 0; i < 6; i++) {
        const cur = await d.readStateTagged<{ builds?: unknown[] }>(roomId, BIBLE_USAGE_KEY);
        const list = Array.isArray(cur?.value?.builds) ? cur!.value.builds : [];
        const next = { schema: 'writers.bible_usage/1', builds: [...list, { buildId, at: new Date(t0).toISOString(), seconds: Math.round((nowOf(d) - t0) / 1000), usd_est: usd, calls: usage }].slice(-60) };
        if ((await d.writeStateIf(roomId, BIBLE_USAGE_KEY, next, cur ? cur.etag : null)) === 'ok') return;
      }
    })().catch(() => null);
  }
}

/** A seed (scripts/seed-bible.mts) is committed through the same version log as a build. */
export async function commitSeed(d: BibleDeps, roomId: string, doc: Bible, at: string) {
  return commitVersion(d, roomId, (_h, cur) => ({ doc: mergeRebuild(cur, doc), entry: { at, by: 'studio', kind: 'seed' } }));
}
export { effectiveBuild };
