// The real I/O behind /api/writers/share (server only): the viewer's role in the room, writers/shares.json (ETag
// guarded), and the invite: a passwordless account for the reviewer if they have none, a one-time sign-in link that
// lands in the room, and the branded email from the platform sender (lib/email.ts, hello@genovus.io).
import 'server-only';
import { getViewer } from '@/lib/session';
import { adminDb } from '@/lib/supabase/admin';
import { emailConfigured, sendEmail, writerShareEmail } from '@/lib/email';
import { readJson, writeJson } from '@/lib/writers-accounts-deps';
import { loadManifest, ownsRoom, roomRole } from '@/lib/writers';
import { SHARES_KEY } from '@/lib/writers-share';
import type { ShareDeps } from '@/lib/writers-share-handlers';

export const shareDeps: ShareDeps = {
  viewer: () => getViewer().catch(() => null),
  role: roomRole,
  manifest: (roomId) => loadManifest(roomId),
  readShares: async () => {
    const r = await readJson(SHARES_KEY);
    return r ? { value: r.json, etag: r.etag } : null;
  },
  writeShares: (value, etag) => writeJson(SHARES_KEY, value, etag),
  // a stand-in viewer (no staff powers) asks the same ownership question the room asks
  hasRoom: (email, roomId) => ownsRoom({ userId: '', email, staff: null, memberships: [], networks: [] } as never, roomId),
  sendInvite: async (m, origin) => {
    if (!emailConfigured()) return { ok: false, error: 'email not configured' };
    const admin = adminDb();
    let { data: userId } = await admin.rpc('user_id_by_email', { p_email: m.to });
    if (!userId) userId = (await admin.auth.admin.createUser({ email: m.to, email_confirm: true })).data.user?.id ?? null;
    if (!userId) return { ok: false, error: 'could not create the sign-in' };
    const { data } = await admin.auth.admin.generateLink({ type: 'magiclink', email: m.to });
    const p = data?.properties;
    if (!p?.hashed_token || !p.email_otp) return { ok: false, error: 'no sign-in link' };
    const link = `${origin}/auth/continue?t=${encodeURIComponent(p.hashed_token)}&next=${encodeURIComponent(`/writers/${m.roomId}`)}`;
    const sent = await sendEmail(writerShareEmail(m.to, m.copy, link, p.email_otp, origin));
    if (sent.ok) console.log(`[writers] share invite sent (${sent.id})`);
    return sent.ok ? { ok: true } : { ok: false, error: sent.error };
  },
};
