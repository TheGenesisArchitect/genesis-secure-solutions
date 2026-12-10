// Client reference upload: multipart { file, production?, note?, as? }. Size and type are checked against the bytes
// (lib/client-workspace.ts checkUpload: 4 MB, images / PDF / MP3 / WAV / MP4 / text); stored in PRIVATE Blob under the
// account's own prefix with a server-made name; listed for staff in the Client Workspace inbox.
import { NextResponse } from 'next/server';
import { addUpload, checkUpload, UPLOAD_MAX_BYTES } from '@/lib/client-workspace';
import { clientContext, mutateState, putPrivate } from '@/lib/client-workspace-server';

export const dynamic = 'force-dynamic';
const H = { 'cache-control': 'no-store' };

export async function POST(req: Request) {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > UPLOAD_MAX_BYTES + 64 * 1024) return NextResponse.json({ error: `Files up to ${UPLOAD_MAX_BYTES / 1024 / 1024} MB for now. For bigger files, send a link in a request.` }, { status: 413, headers: H });
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  const { viewer, pf, ctx } = await clientContext(typeof form?.get('as') === 'string' ? String(form!.get('as')) : null);
  if (!viewer) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: H });
  if (!ctx) return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: H });
  if (!ctx.canWrite) return NextResponse.json({ error: 'Preview is read-only.' }, { status: 403, headers: H });
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a file.' }, { status: 400, headers: H });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chk = checkUpload(file.name, bytes.byteLength, bytes.slice(0, 1024));
  if (!chk.ok) return NextResponse.json({ error: chk.error }, { status: chk.status, headers: H });
  const now = new Date().toISOString();
  const r = await mutateState(ctx.account.key, (st) => addUpload(pf, ctx, st, { production: form!.get('production') || null, note: form!.get('note'), name: chk.name, mime: chk.mime, bytes: bytes.byteLength }, now, Math.random().toString(36).slice(2, 6)));
  if (r.status !== 200 || !r.state) return NextResponse.json(r.body, { status: r.status, headers: H });
  const u = r.state.uploads[0];
  await putPrivate(u.key, bytes, chk.mime);
  return NextResponse.json(r.body, { headers: H });
}
