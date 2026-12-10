// Request handlers for the Sound Laboratory routes (GEN-SONIC-LAB-019 v1.1), with their I/O injected so the plain-Node
// tests (scripts/test-sound-lab.mts) exercise the real auth, presentation, Range, sealing and write-once paths against
// synthetic data. The route files only wire the real Blob/session dependencies. No server-only imports here.
import { cleanRange, labView, resolveLabMedia, SET_ID, validateLabSubmission, validateManifest,
  type LabManifest, type LabReveal, type LabSubmission } from './sound-lab.ts';

type Viewer = { userId: string; staff: { role: string; name: string } | null } | null;
type BlobRes = { statusCode: number; stream: ReadableStream<Uint8Array> | null; headers: Headers } | null;
export type LabDeps = {
  viewer: () => Promise<Viewer>;
  manifest: () => Promise<unknown>;
  submission: (set: string) => Promise<LabSubmission | null>;
  save: (s: LabSubmission) => Promise<'ok' | 'exists'>;
  /** the sealed key: the store re-checks that a submission exists before reading it */
  reveal: (set: string, letters: string[]) => Promise<LabReveal | null>;
  blob: (key: string, range: string | null) => Promise<BlobRes>;
  now?: () => number;
};
const H = { 'cache-control': 'no-store' };
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: H });
const NO = (status: number, msg: string) => new Response(msg, { status, headers: H });

async function manifest(d: LabDeps): Promise<LabManifest | null> {
  const r = validateManifest(await d.manifest().catch(() => null));
  return r.ok ? r.m : null;
}

export async function labMediaGET(req: Request, d: LabDeps): Promise<Response> {
  const v = await d.viewer();
  if (!v?.staff) return NO(401, 'staff only');
  const q = new URL(req.url).searchParams;
  if (q.get('view') === 'present') return NO(404, 'not found');
  const r = resolveLabMedia(v, q, await manifest(d));
  if (!r.ok) return NO(r.status, r.error);
  const range = cleanRange(req.headers.get('range'));
  const res = await d.blob(r.key, range).catch(() => null);
  if (!res || res.statusCode !== 200 || !res.stream) return NO(404, 'not found');
  const partial = Boolean(range && res.headers.get('content-range'));
  const headers = new Headers({ 'content-type': r.type, 'cache-control': 'private, max-age=300', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' });
  for (const h of ['content-length', 'content-range']) { const x = res.headers.get(h); if (x) headers.set(h, x); }
  return new Response(res.stream, { status: partial ? 206 : 200, headers });
}

async function view(d: LabDeps) {
  const m = await manifest(d);
  if (!m) return null;
  const scored: Record<string, LabSubmission | null> = {};
  for (const s of m.blind) scored[s.set_id] = await d.submission(s.set_id);
  const out: ReturnType<typeof labView> & { reveal: Record<string, LabReveal> } = { ...labView(m, scored), reveal: {} };
  // the sealed key is read ONLY for a set that already has a submitted score
  for (const s of m.blind) if (scored[s.set_id]) { const r = await d.reveal(s.set_id, s.letters); if (r) out.reveal[s.set_id] = r; }
  return out;
}

export async function labGET(req: Request, d: LabDeps): Promise<Response> {
  const v = await d.viewer();
  if (!v?.staff) return J({ error: 'staff only' }, 401);
  if (new URL(req.url).searchParams.get('view') === 'present') return J({ mode: 'presentation', withheld: true });
  const out = await view(d);
  return out ? J({ ...out, can_submit: v.staff.role === 'admin' }) : J({ error: 'no laboratory media yet' }, 404);
}

export async function labPOST(req: Request, d: LabDeps): Promise<Response> {
  const v = await d.viewer();
  if (!v?.staff) return J({ error: 'staff only' }, 401);
  if (v.staff.role !== 'admin') return J({ error: 'Only a staff admin submits laboratory scores.' }, 403);
  const q = new URL(req.url).searchParams;
  if (q.get('view') === 'present') return J({ error: 'Scoring is off in presentation mode.' }, 403);
  const set = q.get('set') ?? '';
  if (!SET_ID.test(set)) return J({ error: 'bad request' }, 400);
  const m = await manifest(d);
  const bs = m?.blind.find((s) => s.set_id === set);
  if (!bs) return J({ error: 'unknown blind set' }, 404);
  const chk = validateLabSubmission(await req.json().catch(() => null), bs);
  if (!chk.ok) return J({ error: chk.error }, 400);
  const now = (d.now ?? Date.now)();
  const sub: LabSubmission = {
    schema: 'sonic.labscores/1', lab: 'sound-lab', set_id: set, submitted_at: new Date(now).toISOString(),
    reviewer: { id: v.userId, name: v.staff.name, role: v.staff.role }, sheet: 'component competency (0-10, target 8; not CSI)', criteria: bs.criteria, letters: chk.letters,
  };
  try {
    if ((await d.save(sub)) === 'exists') return J({ error: 'This blind set already has submitted scores; they cannot be changed.' }, 409);
  } catch {
    return J({ error: 'Could not save the scores just now; nothing was submitted.' }, 502);
  }
  return J({ ok: true, ...(await view(d)), can_submit: true });
}
