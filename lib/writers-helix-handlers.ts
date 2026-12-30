// Helix in the Writer's Room: request handlers with their I/O injected (tested in scripts/test-writers-helix.mts).
//   GET  ?r=<roomId>                      -> { turns } this person's own thread, minus rooms they can no longer open
//   POST { surface, roomId?, question }   -> { turn }  same-origin JSON only, 60 questions a day per person
import { ROOM_ID, type ReadScript, type RoomManifest } from './writers-core.ts';
import { sameOrigin, makeUploadId, readNotes } from './writers-handlers.ts';
import type { Viewer } from './session.ts';
import { HELIX_DAY_CAP, checkAnswer, historyFor, readThread, reserve, roomContext, settle, validateAsk, visibleTurns, type Exchange, type HelixUsage, type ShelfFact, type Thread } from './writers-helix.ts';

export type HelixCall = (x: { context: string | null; facts: string; history: { q: string; a: string }[]; question: string }) => Promise<{ raw: unknown; usage: HelixUsage }>;
export type HelixDeps = {
  viewer: () => Promise<Viewer | null>;
  canOpen: (v: Viewer, roomId: string) => Promise<boolean>;
  canEdit: (v: Viewer, roomId: string) => Promise<boolean>;
  manifest: (roomId: string) => Promise<RoomManifest | null>;
  script: (m: RoomManifest) => Promise<ReadScript | null>;
  notes: (roomId: string) => Promise<unknown>;
  labels: (roomId: string) => Promise<(email: string) => string>;
  shelf: (v: Viewer) => Promise<ShelfFact[]>;
  readThread: (email: string) => Promise<{ value: unknown; etag: string } | null>;
  writeThread: (email: string, t: Thread, etag: string | null) => Promise<'ok' | 'conflict'>;
  call: HelixCall;
  now?: () => number;
  /** what failed, never what was asked or answered */
  report?: (what: string) => void;
};
/** Error class, HTTP status and our own stop reason only: provider messages can echo the request. */
export const failure = (e: unknown): string => {
  const x = e as { name?: unknown; status?: unknown; message?: unknown } | null, msg = typeof x?.message === 'string' ? x.message : '';
  return [typeof x?.name === 'string' ? x.name : 'Error', typeof x?.status === 'number' ? x.status : '', /^stopped: [a-z_]+$/.test(msg) || msg === 'ANTHROPIC_API_KEY is not set' ? msg : ''].filter(Boolean).join(' ');
};
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
const ERR = (status: number, error: string) => J({ error }, status);
const DOWN = 'Helix couldn’t answer just now. Please ask again in a moment.';

/** Read-modify-write on the person's thread (ETag-guarded). `f` returning null refuses. */
async function update(d: HelixDeps, email: string, f: (t: Thread) => Thread | null): Promise<Thread | null | 'busy'> {
  for (let i = 0; i < 5; i++) {
    if (i) await new Promise((r) => setTimeout(r, 120 * i));
    const cur = await d.readThread(email);
    const next = f(readThread(cur?.value));
    if (!next) return null;
    if ((await d.writeThread(email, next, cur?.etag ?? null)) === 'ok') return next;
  }
  return 'busy';
}

export async function helixGET(req: Request, d: HelixDeps): Promise<Response> {
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  try {
    const t = readThread((await d.readThread(v.email))?.value);
    const rooms = [...new Set(t.exchanges.map((e) => e.roomId).filter((r): r is string => !!r && ROOM_ID.test(r)))];
    const open = new Set((await Promise.all(rooms.map(async (r) => ((await d.canOpen(v, r)) ? r : null)))).filter((r): r is string => !!r));
    return J({ turns: visibleTurns(t, open) });
  } catch { return ERR(502, 'Helix couldn’t open your conversation just now.'); }
}

export async function helixPOST(req: Request, d: HelixDeps): Promise<Response> {
  if (!sameOrigin(req)) return ERR(403, 'not allowed');
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return ERR(415, 'send JSON');
  const body = await req.text().catch(() => '');
  if (body.length > 8000) return ERR(413, 'too large');
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return ERR(400, 'bad JSON'); }
  const ask = validateAsk(parsed);
  if (!ask.ok) return ERR(400, ask.error);
  const v = await d.viewer();
  if (!v) return ERR(401, 'Your session has ended. Sign in again to ask Helix.');
  const { roomId } = ask;
  let m: RoomManifest | null = null;
  if (roomId) {
    if (!(await d.canOpen(v, roomId))) return ERR(404, 'not found');
    m = await d.manifest(roomId);
    if (!m) return ERR(404, 'not found');
  }   // no room: the shelf and upload page admit anyone signed in, and facts below are only their own

  const now = (d.now ?? Date.now)();
  const x: Exchange = { id: makeUploadId(), at: new Date(now).toISOString(), surface: ask.surface, roomId, q: ask.question };
  try {
    const t = await update(d, v.email, (cur) => reserve(cur, x, now));
    if (t === 'busy') return ERR(503, DOWN);
    if (!t) return ERR(429, `That’s ${HELIX_DAY_CAP} questions today, the most I can take. I’ll be ready again tomorrow.`);
    const script = m ? await d.script(m) : null;
    const facts: string[] = [`The person is on: ${ask.surface === 'room' ? 'the room for this script' : ask.surface === 'upload' ? 'the page where they submit a script' : 'their project shelf'}.`];
    if (m && roomId) {
      // a reviewer sees only their own notes (the room's own rule); the writer and staff see everyone's, by first name
      const [editor, label, raw] = await Promise.all([d.canEdit(v, roomId), d.labels(roomId), d.notes(roomId)]);
      facts.push(editor ? 'They are the writer or the writer’s team.' : 'They are a reviewer the writer invited: they can listen and leave notes for the writer, nothing else.');
      const notes = readNotes(raw).filter((n) => editor || n.by?.toLowerCase() === v.email.toLowerCase()).slice(-40);
      if (notes.length) facts.push(`<notes>\n${notes.map((n) => `${label(n.by)}${n.scene !== undefined ? `, scene ${n.scene}` : ''}: ${n.text}`).join('\n')}\n</notes>`);
    } else {
      const shelf = await d.shelf(v);
      facts.push(shelf.length ? `<projects>\n${shelf.map((p) => `${p.title}: ${p.released ? 'room open' : `in production${p.step ? `, ${p.step}` : ''}`}`).join('\n')}\n</projects>` : 'They have no projects yet.');
      facts.push('How it works: they submit a PDF, Final Draft, Fountain or Word file and get a fingerprinted receipt; we read every page and cast each character; the whole script is performed as a table read; a private room opens with the read, the cast, a Character Bible they can build and edit, and cover choices. Their words are never changed, the script is private to them, the Genovus team and anyone they share the room with, and it is never used to train a model. They can ask us to delete it any time.');
    }
    const r = await d.call({ context: m ? roomContext(m, script) : null, facts: facts.join('\n'), history: historyFor(t, roomId, x.id), question: ask.question });
    const a = checkAnswer(r.raw, m, script);
    if (!a) { d.report?.('unusable answer'); return ERR(502, DOWN); }
    // the answer is shown even if saving it lost a race; it just won't be there on the next visit
    const saved = await update(d, v.email, (cur) => settle(cur, x.id, a, r.usage)).catch(() => 'busy' as const);
    return J({ turn: { id: x.id, roomId, q: x.q, a }, saved: saved !== 'busy' });
  } catch (e) { d.report?.(failure(e)); return ERR(502, DOWN); }
}
