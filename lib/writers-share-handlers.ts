// /api/writers/share handlers with injected I/O (tested in scripts/test-writers.mts with a mocked sender: no real
// email). Only the room's owner (its writer / producer) and staff may see or change who it is shared with.
//   GET  ?r=<roomId>                                   -> { downloads, people[{email,name,role,at}], cap }
//   POST {roomId, action:'invite', people:[{email,name?}], from?}   adds reviewers, emails each new one
//   POST {roomId, action:'revoke', email}              removes a reviewer (their next request is refused)
//   POST {roomId, action:'downloads', on}              may reviewers download the original script?
import { ROOM_ID, type RoomManifest } from './writers-core.ts';
import { sameOrigin } from './writers-handlers.ts';
import type { Viewer } from './session.ts';
import {
  applyDownloads, applyInvite, applyRevoke, canShareRole, displayName, ownerShareView, readShares, roomShare, shareInviteCopy, validateShareAction,
  type Role, type ShareDoc,
} from './writers-share.ts';

export type InviteMail = { to: string; roomId: string; copy: ReturnType<typeof shareInviteCopy> };
export type ShareDeps = {
  viewer: () => Promise<Viewer | null>;
  role: (v: Viewer, roomId: string) => Promise<Role | null>;
  manifest: (roomId: string) => Promise<RoomManifest | null>;
  readShares: () => Promise<{ value: unknown; etag: string } | null>;
  writeShares: (value: ShareDoc, etag: string | null) => Promise<'ok' | 'conflict'>;
  /** does this address already open the room as its writer (access.json / their own account)? */
  hasRoom: (email: string, roomId: string) => Promise<boolean>;
  /** makes sure the person can sign in (passwordless), then sends the branded invite; the link lands in the room */
  sendInvite: (m: InviteMail, origin: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  now?: () => number;
};

const H = { 'cache-control': 'private, no-store' };
const J = (body: unknown, status = 200) => Response.json(body, { status, headers: H });
const ERR = (status: number, error: string) => J({ error }, status);
const MAX_BODY = 16 * 1024;

async function gate(d: ShareDeps, roomId: string): Promise<{ v: Viewer; role: Role } | Response> {
  const v = await d.viewer();
  if (!v) return ERR(401, 'sign in first');
  if (!ROOM_ID.test(roomId)) return ERR(404, 'not found');
  const role = await d.role(v, roomId);
  if (!role) return ERR(404, 'not found');
  if (!canShareRole(role)) return ERR(403, 'Only the writer can share this room.');
  return { v, role };
}

export async function shareGET(req: Request, d: ShareDeps): Promise<Response> {
  const g = await gate(d, new URL(req.url).searchParams.get('r') ?? '');
  if (g instanceof Response) return g;
  const doc = readShares((await d.readShares().catch(() => null))?.value);
  return J(ownerShareView(roomShare(doc, new URL(req.url).searchParams.get('r')!)));
}

export async function sharePOST(req: Request, d: ShareDeps): Promise<Response> {
  if (!sameOrigin(req)) return ERR(403, 'not allowed');
  if (!/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return ERR(415, 'send JSON');
  const text = await req.text().catch(() => '');
  if (text.length > MAX_BODY) return ERR(413, 'too large');
  let body: unknown;
  try { body = JSON.parse(text); } catch { return ERR(400, 'bad JSON'); }
  const chk = validateShareAction(body);
  if (!chk.ok) return ERR(400, chk.error);
  const a = chk.a;
  const g = await gate(d, a.roomId);
  if (g instanceof Response) return g;
  const m = await d.manifest(a.roomId);
  if (!m) return ERR(404, 'not found');
  const nowMs = (d.now ?? Date.now)();
  const by = g.v.email;

  if (a.action === 'invite') {
    const owners = new Set<string>();
    for (const p of a.people) if (await d.hasRoom(p.email, a.roomId).catch(() => false)) owners.add(p.email);
    for (let i = 0; i < 5; i++) {
      const cur = await d.readShares();
      const r = applyInvite(readShares(cur?.value), a.roomId, a.people, by, nowMs, (e) => owners.has(e));
      if (typeof r === 'string') return ERR(409, r);
      if (!r.added.length) return J({ ...ownerShareView(roomShare(r.doc, a.roomId)), added: [], skipped: r.skipped, unsent: [] });
      if ((await d.writeShares(r.doc, cur ? cur.etag : null)) !== 'ok') continue;
      const inviter = a.from || displayName(by, g.v.staff?.name ?? null);
      const unsent: string[] = [];
      for (const p of r.added) {
        const s = await d.sendInvite({ to: p.email, roomId: a.roomId, copy: shareInviteCopy({ inviter, title: m.title, name: p.name }) }, new URL(req.url).origin).catch(() => ({ ok: false as const, error: 'send failed' }));
        if (!s.ok) unsent.push(p.email);
      }
      return J({ ...ownerShareView(roomShare(r.doc, a.roomId)), added: r.added.map((p) => p.email), skipped: r.skipped, unsent });
    }
    return ERR(503, 'The room is busy, please try again.');
  }

  for (let i = 0; i < 5; i++) {
    const cur = await d.readShares();
    const doc = readShares(cur?.value);
    const next = a.action === 'revoke' ? applyRevoke(doc, a.roomId, a.email, by, nowMs) : applyDownloads(doc, a.roomId, a.on, by, nowMs);
    if (!next) return J(ownerShareView(roomShare(doc, a.roomId)));          // already removed: nothing to do
    if ((await d.writeShares(next, cur ? cur.etag : null)) === 'ok') return J(ownerShareView(roomShare(next, a.roomId)));
  }
  return ERR(503, 'The room is busy, please try again.');
}
