// /api/writers/questions with injected I/O (tested in scripts/test-writers-questions.mts; no real email in tests).
//   GET  ?r=<roomId>                      the writer's questions in a room (writer and staff; reviewers get none)
//   GET  ?queue=1                         staff: every room's queue (ready for us / waiting on the writer)
//   POST {roomId, action:'answer', id, answer}                                       the writer (or staff for them)
//   POST {roomId, action:'preview'|'ask'|'remind'|'withdraw'|'handled'|'suggest'}    staff; ask and remind email the writer
import { ROOM_ID, type RoomManifest } from './writers-core.ts';
import { sameOrigin } from './writers-handlers.ts';
import type { Viewer } from './session.ts';
import { STAFF_ACTIONS, applyQ, openQuestions, questionKey, questionsEmail, readQuestions, readSuggestions, roomQueue, suggestInput, validateQ, writerQuestions, type QuestionsDoc, type RoomQueue } from './writers-questions.ts';

export type QDeps = {
  viewer: () => Promise<Viewer | null>;
  canEdit: (v: Viewer, roomId: string) => Promise<boolean>;
  manifest: (roomId: string) => Promise<RoomManifest | null>;
  read: (roomId: string) => Promise<{ value: unknown; etag: string } | null>;
  write: (roomId: string, d: QuestionsDoc, etag: string | null) => Promise<'ok' | 'conflict'>;
  corrections: (roomId: string) => Promise<Record<string, { decision: 'ok' | 'change'; note?: string; at?: string }>>;
  /** the room's writer: where the email goes (never a reviewer, never staff) */
  writer: (roomId: string) => Promise<{ email: string; firstName: string | null } | null>;
  rooms: () => Promise<string[]>;
  send: (to: string, mail: { subject: string; html: string; text: string }) => Promise<{ ok: true } | { ok: false; error: string }>;
  suggest: (input: string) => Promise<unknown>;
  /** tells the teammate who asked that the last open answer is in (never blocks or fails the writer's save) */
  answered: (to: string, x: { title: string; items: { q: string; answer: string }[]; url: string }) => Promise<void>;
  now?: () => number;
  newId?: () => string;
};
const H = { 'cache-control': 'private, no-store' };
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: H });
const ERR = (status: number, error: string) => J({ error }, status);
const REMIND_EVERY_MS = 20 * 3600_000;
const rid = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

async function queueFor(roomId: string, d: QDeps, m: RoomManifest): Promise<{ q: RoomQueue; doc: QuestionsDoc; writer: string | null }> {
  const [cur, cor, w] = await Promise.all([d.read(roomId), d.corrections(roomId), d.writer(roomId)]);
  const doc = readQuestions(cur?.value);
  return { q: roomQueue(m, cor, doc), doc, writer: w?.email ?? null };
}

export async function questionsGET(req: Request, d: QDeps): Promise<Response> {
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  const sp = new URL(req.url).searchParams;
  if (sp.get('queue')) {
    if (!v.staff) return ERR(403, 'staff only');
    const all = await Promise.all((await d.rooms()).map(async (id) => { const m = await d.manifest(id); if (!m) return null; const { q, writer } = await queueFor(id, d, m); return { ...q, writer }; }));
    return J({ rooms: all.filter((x) => x && (x.ready.length || x.waiting.length || x.unanswered)) });
  }
  const roomId = sp.get('r') ?? '';
  if (!ROOM_ID.test(roomId) || !(await d.canEdit(v, roomId))) return ERR(404, 'not found');
  return J({ questions: writerQuestions(readQuestions((await d.read(roomId))?.value)) });
}

export async function questionsPOST(req: Request, d: QDeps): Promise<Response> {
  if (!sameOrigin(req)) return ERR(403, 'not allowed');
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return ERR(415, 'send JSON');
  const text = await req.text().catch(() => '');
  if (text.length > 32 * 1024) return ERR(413, 'too large');
  let b: Record<string, unknown>;
  try { b = JSON.parse(text); } catch { return ERR(400, 'bad JSON'); }
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  const roomId = typeof b?.roomId === 'string' ? b.roomId : '';
  if (!ROOM_ID.test(roomId) || !(await d.canEdit(v, roomId))) return ERR(404, 'not found');
  if (STAFF_ACTIONS.has(String(b.action)) && !v.staff) return ERR(403, 'staff only');
  const m = await d.manifest(roomId);
  if (!m) return ERR(404, 'not found');
  const chk = validateQ(b, m);
  if (!chk.ok) return ERR(400, chk.error);
  const a = chk.a, at = new Date((d.now ?? Date.now)()).toISOString(), url = `${new URL(req.url).origin}/writers/${roomId}#wr-questions`;

  if (a.action === 'suggest') {
    const { q, doc } = await queueFor(roomId, d, m);
    if (!q.ready.length) return J({ suggestions: [] });
    try { return J({ suggestions: readSuggestions(await d.suggest(suggestInput(q, doc)), m) }); } catch { return ERR(502, 'Helix could not draft questions just now. You can still write them yourself.'); }
  }
  const w = a.action === 'preview' || a.action === 'ask' || a.action === 'remind' ? await d.writer(roomId) : null;
  if (a.action === 'preview') return J({ to: w?.email ?? null, ...questionsEmail({ title: m.title, firstName: w?.firstName, questions: a.questions, url }) });
  if ((a.action === 'ask' || a.action === 'remind') && !w) return ERR(409, 'This room has no writer to ask yet.');

  // save first, email second: the question is in the room before anyone is told about it
  let doc: QuestionsDoc | null = null;
  if (a.action === 'remind') { doc = readQuestions((await d.read(roomId))?.value); const open = openQuestions(doc); if (!open.length) return ERR(409, 'Nothing is waiting on the writer.');
    const last = Math.max(0, ...open.map((x) => Date.parse(x.emailedAt ?? '') || 0)); if (Date.parse(at) - last < REMIND_EVERY_MS) return ERR(409, 'They were emailed in the last day. Give them a little time.'); }
  else for (let i = 0; i < 8 && !doc; i++) {
    if (i) await new Promise((r) => setTimeout(r, 100 * i));
    const cur = await d.read(roomId), next = applyQ(readQuestions(cur?.value), a, v.email, at, d.newId ?? rid);
    if (typeof next === 'string') return ERR(409, next);
    if ((await d.write(roomId, next, cur ? cur.etag : null)) === 'ok') doc = next;
  }
  if (!doc) return ERR(503, 'The room is busy, please try again.');
  if (a.action === 'answer') {
    const x = doc.items.find((i) => i.id === a.id);
    if (x && !openQuestions(doc).length) await d.answered(x.by, { title: m.title, items: doc.items.filter((i) => i.answeredAt && !i.withdrawnAt && !doc!.handled[questionKey(i)]).map((i) => ({ q: i.q, answer: i.answer ?? '' })), url: `${new URL(req.url).origin}/console/writers/follow-ups` }).catch(() => {});
    return J({ questions: writerQuestions(doc) });
  }
  if (a.action !== 'ask' && a.action !== 'remind') return J({ ok: true });

  const mine = openQuestions(doc).filter((x) => a.action === 'remind' || x.at === at);
  const sent = await d.send(w!.email, questionsEmail({ title: m.title, firstName: w!.firstName, questions: mine, url, reminder: a.action === 'remind' })).catch(() => ({ ok: false as const, error: 'send failed' }));
  if (!sent.ok) return J({ ok: true, asked: mine.length, emailed: false, error: 'The questions are in the room, but the email did not go out. Use Send reminder to try again.' });
  const ids = new Set(mine.map((x) => x.id));
  for (let i = 0; i < 4; i++) {
    const cur = await d.read(roomId), now = readQuestions(cur?.value);
    if ((await d.write(roomId, { ...now, items: now.items.map((x) => (ids.has(x.id) ? { ...x, emailedAt: at } : x)) }, cur ? cur.etag : null)) === 'ok') break;
  }
  return J({ ok: true, asked: mine.length, emailed: true });
}
