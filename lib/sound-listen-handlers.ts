// Request handlers for the Sound Suite media + listen/score routes, with their I/O injected so the plain-Node tests
// (scripts/test-sound-listen.mts) exercise the real auth, Range, presentation, sealing and key-withholding paths against
// synthetic data. The route files only wire the real Blob/session dependencies. No server-only imports here.
import { cleanRange, csiInboxPayload, listenView, resolveMedia, SET_ID, SLUG, TENANT, validateSubmission, WEIGHTS,
  type MediaManifest, type Reveal, type Submission } from './sound-listen.ts';

type Viewer = { userId: string; staff: { role: string; name: string } | null } | null;
type BlobRes = { statusCode: number; stream: ReadableStream<Uint8Array> | null; headers: Headers } | null;
export type Deps = {
  viewer: () => Promise<Viewer>;
  manifest: (slug: string) => Promise<MediaManifest | null>;
  submitted: (slug: string, set: string) => Promise<boolean>;
  submission: (slug: string, set: string) => Promise<Submission | null>;
  save: (s: Submission) => Promise<'ok' | 'exists'>;
  reveal: (slug: string, set: string, letters: string[]) => Promise<Reveal | null>;
  blob: (key: string, range: string | null) => Promise<BlobRes>;
  /** presentation: may this production's media with this asset tag be shown under the viewer's active set? */
  presentAllows: (userId: string, slug: string, tag: string) => Promise<boolean>;
  inbox: (item: Record<string, unknown>) => Promise<void>;
  itemId: (atMs: number, body: string) => string;
  now?: () => number;
};
const H = { 'cache-control': 'no-store' };
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: H });
const NO = (status: number, msg: string) => new Response(msg, { status, headers: H });

export async function mediaGET(req: Request, d: Deps): Promise<Response> {
  const v = await d.viewer();
  if (!v?.staff) return NO(401, 'staff only');
  const q = new URL(req.url).searchParams;
  const slug = q.get('p') ?? '';
  if (!SLUG.test(slug)) return NO(400, 'bad request');
  const m = await d.manifest(slug);
  const sets = [...new Set((m?.items ?? []).map((i) => i.sealed_by).filter((x): x is string => !!x))];
  const done: Record<string, boolean> = {};
  for (const s of sets) done[s] = await d.submitted(slug, s);
  const r = resolveMedia(v, q, m, (s) => done[s] === true);
  if (!r.ok) return NO(r.status, r.error);
  if (q.get('view') === 'present' && !(await d.presentAllows(v.userId, slug, r.tag))) return NO(404, 'not found');
  const range = cleanRange(req.headers.get('range'));
  const res = await d.blob(r.key, range).catch(() => null);
  if (!res || res.statusCode !== 200 || !res.stream) return NO(404, 'not found');
  const partial = Boolean(range && res.headers.get('content-range'));
  const headers = new Headers({ 'content-type': r.type, 'cache-control': 'private, max-age=300', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' });
  for (const h of ['content-length', 'content-range']) { const x = res.headers.get(h); if (x) headers.set(h, x); }
  return new Response(res.stream, { status: partial ? 206 : 200, headers });
}

async function view(slug: string, d: Deps) {
  const m = await d.manifest(slug);
  if (!m || m.schema !== 'sonic.media/1' || m.production !== slug || m.tenant_id !== TENANT) return null;
  const scored: Record<string, Submission | null> = {};
  for (const s of m.blind) scored[s.set_id] = await d.submission(slug, s.set_id);
  const out: ReturnType<typeof listenView> & { reveal: Record<string, Reveal> } = { ...listenView(m, scored), reveal: {} };
  // the sealed key is read ONLY for a set that already has a submitted score
  for (const s of m.blind) if (scored[s.set_id]) { const r = await d.reveal(slug, s.set_id, s.letters); if (r) out.reveal[s.set_id] = r; }
  return out;
}

export async function listenGET(req: Request, d: Deps): Promise<Response> {
  const v = await d.viewer();
  if (!v?.staff) return J({ error: 'staff only' }, 401);
  const q = new URL(req.url).searchParams;
  if (q.get('view') === 'present') return J({ mode: 'presentation', withheld: true });
  const slug = q.get('p') ?? '';
  if (!SLUG.test(slug)) return J({ error: 'bad production id' }, 400);
  const out = await view(slug, d);
  return out ? J({ ...out, can_submit: v.staff.role === 'admin' }) : J({ error: 'no listening media yet' }, 404);
}

export async function listenPOST(req: Request, d: Deps): Promise<Response> {
  const v = await d.viewer();
  if (!v?.staff) return J({ error: 'staff only' }, 401);
  if (v.staff.role !== 'admin') return J({ error: 'Only a staff admin submits blind scores.' }, 403);
  const q = new URL(req.url).searchParams;
  if (q.get('view') === 'present') return J({ error: 'Scoring is off in presentation mode.' }, 403);
  const slug = q.get('p') ?? '', set = q.get('set') ?? '';
  if (!SLUG.test(slug) || !SET_ID.test(set)) return J({ error: 'bad request' }, 400);
  const m = await d.manifest(slug);
  const bs = m && m.production === slug && m.tenant_id === TENANT ? m.blind.find((s) => s.set_id === set) : undefined;
  if (!bs) return J({ error: 'unknown blind set' }, 404);
  const chk = validateSubmission(await req.json().catch(() => null), bs);
  if (!chk.ok) return J({ error: chk.error }, 400);
  const now = (d.now ?? Date.now)();
  const who = { id: v.userId, name: v.staff.name, role: v.staff.role };
  const sub: Submission = { schema: 'sonic.blindscores/1', production: slug, set_id: set, submitted_at: new Date(now).toISOString(), reviewer: who, rubric: 'CSI v1', weights: WEIGHTS, letters: chk.letters };
  try {
    if ((await d.save(sub)) === 'exists') return J({ error: 'This blind set already has submitted scores; they cannot be changed.' }, 409);
  } catch {
    return J({ error: 'Could not save the scores just now; nothing was submitted.' }, 502);
  }
  // the ledger record: a Mission Control inbox item the studio PC applies (inbox.py pull -> csi.scored)
  const payload = csiInboxPayload(sub);
  const id = d.itemId(now, JSON.stringify(payload));
  let ledger: 'queued' | 'failed' = 'queued';
  try { await d.inbox({ schema: 'mc.inbox/1', id, kind: 'csi', by: who, at: sub.submitted_at, payload }); }
  catch { ledger = 'failed'; console.error(`[sound-listen] inbox write failed for ${set}`); }
  return J({ ok: true, ledger, ...(await view(slug, d)), can_submit: true });
}
