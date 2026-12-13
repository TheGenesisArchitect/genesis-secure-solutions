// Writer's Room sharing (operator 2026-12-13: "we need an easy share feature ... distribute our work internally to their
// teams for review"). Pure rules, no I/O (tested in scripts/test-writers.mts).
//
// Storage: ONE private doc, writers/shares.json (writers.shares/1), written with an ETag guard. Per room:
//   people     reviewers {email, name?, role:'reviewer', invitedBy, at}: listen, read along, Meet the Cast, the Character
//              Bible, leave notes. Never edit the bible, build, pick covers, confirm corrections, request work or share.
//   downloads  may reviewers download "Your files" (the original script)? Default ON (operator decision 2026-12-13).
//   invites    send times (a rolling day caps invites per room); log: every share / revoke / downloads change.
// A share never grants staff powers and never touches writers/access.json or anyone's account. Revoking takes effect
// on the reviewer's next request (every room request re-reads the doc).
export const SHARES_KEY = 'writers/shares.json';
export const SHARE_CAP = 25;                 // reviewers per room
export const INVITES_PER_DAY = 20;           // invite emails per room per rolling 24 h
export const SHARE_LOG_CAP = 300;
const DAY_MS = 24 * 3600_000;
const EMAIL = /^[^@\s<>"',;]+@[^@\s<>"',;]+\.[^@\s<>"',;]+$/;

export type Role = 'staff' | 'owner' | 'reviewer';
export type Person = { email: string; name?: string; role: 'reviewer'; invitedBy: string; at: string };
export type ShareLog = { at: string; by: string; action: 'share' | 'revoke' | 'downloads_on' | 'downloads_off'; email?: string };
export type RoomShare = { downloads: boolean; people: Person[]; invites: string[]; log: ShareLog[] };
export type ShareDoc = { schema: 'writers.shares/1'; rooms: Record<string, RoomShare> };

export const emptyShares = (): ShareDoc => ({ schema: 'writers.shares/1', rooms: {} });
const lc = (s: string) => s.trim().toLowerCase();

/** The stored doc, keeping only well-formed rooms and people. */
export function readShares(v: unknown): ShareDoc {
  const d = v as Partial<ShareDoc> | null;
  if (!d || typeof d !== 'object' || d.schema !== 'writers.shares/1' || !d.rooms || typeof d.rooms !== 'object') return emptyShares();
  const rooms: Record<string, RoomShare> = {};
  for (const [id, r] of Object.entries(d.rooms)) {
    if (!/^[a-z0-9]{10,32}$/.test(id) || !r || typeof r !== 'object') continue;
    rooms[id] = {
      downloads: r.downloads !== false,
      people: (Array.isArray(r.people) ? r.people : []).filter((p) => p && typeof p.email === 'string' && EMAIL.test(p.email)).map((p) => ({ ...p, email: lc(p.email), role: 'reviewer' as const })),
      invites: (Array.isArray(r.invites) ? r.invites : []).filter((x) => typeof x === 'string'),
      log: (Array.isArray(r.log) ? r.log : []).filter((x) => x && typeof x.at === 'string'),
    };
  }
  return { schema: 'writers.shares/1', rooms };
}

export const roomShare = (d: ShareDoc, roomId: string): RoomShare => d.rooms[roomId] ?? { downloads: true, people: [], invites: [], log: [] };
export const isReviewer = (d: ShareDoc, roomId: string, email: string) => roomShare(d, roomId).people.some((p) => p.email === lc(email));
/** Rooms shared with this address (a reviewer may be in several). */
export const sharedRoomsOf = (d: ShareDoc, email: string) => Object.entries(d.rooms).filter(([, r]) => r.people.some((p) => p.email === lc(email))).map(([id]) => id);

/** Owners and staff outrank a share: a writer who is also listed as a reviewer is still the writer. */
export function roleRule(x: { staff: boolean; owner: boolean; reviewer: boolean }): Role | null {
  return x.staff ? 'staff' : x.owner ? 'owner' : x.reviewer ? 'reviewer' : null;
}
export const canEditRole = (r: Role | null) => r === 'staff' || r === 'owner';
export const canShareRole = canEditRole;
export const canDownloadRule = (r: Role | null, s: RoomShare) => r === 'staff' || r === 'owner' || (r === 'reviewer' && s.downloads);

/** A first name for people: the name they were given, else the email's local part ("rashad.k2" -> "Rashad"). */
export function displayName(email: string, name?: string | null): string {
  const n = (name ?? '').trim().split(/\s+/)[0];
  if (n) return n.slice(0, 40);
  const w = (email.split('@')[0] ?? '').split(/[._+\-\d]+/).find((x) => x.length > 0) ?? '';
  return w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : 'Someone';
}

/** email -> the label the room shows next to their notes. Reviewers by their given name; everyone else by local part. */
export function labelsFor(s: RoomShare): (email: string) => string {
  const by = new Map(s.people.map((p) => [p.email, p.name]));
  return (email: string) => displayName(email, by.get(lc(email)));
}

export type ShareAction =
  | { action: 'invite'; roomId: string; people: { email: string; name?: string }[]; from?: string }
  | { action: 'revoke'; roomId: string; email: string }
  | { action: 'downloads'; roomId: string; on: boolean };

const cleanName = (s: unknown) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) : '');

export function validateShareAction(b: unknown): { ok: true; a: ShareAction } | { ok: false; error: string } {
  const o = (b ?? {}) as Record<string, unknown>;
  const roomId = typeof o.roomId === 'string' ? o.roomId : '';
  if (!/^[a-z0-9]{10,32}$/.test(roomId)) return { ok: false, error: 'bad room id' };
  if (o.action === 'invite') {
    if (!Array.isArray(o.people) || !o.people.length || o.people.length > SHARE_CAP) return { ok: false, error: `Add 1 to ${SHARE_CAP} people at a time.` };
    const people: { email: string; name?: string }[] = [];
    for (const p of o.people as unknown[]) {
      const x = (p ?? {}) as { email?: unknown; name?: unknown };
      const email = typeof x.email === 'string' ? lc(x.email) : '';
      if (!EMAIL.test(email) || email.length > 200) return { ok: false, error: `That email does not look right: ${String(x.email ?? '').slice(0, 80)}` };
      if (people.some((q) => q.email === email)) continue;
      const name = cleanName(x.name);
      people.push({ email, ...(name ? { name } : {}) });
    }
    const from = cleanName(o.from);
    return { ok: true, a: { action: 'invite', roomId, people, ...(from ? { from } : {}) } };
  }
  if (o.action === 'revoke') {
    const email = typeof o.email === 'string' ? lc(o.email) : '';
    return EMAIL.test(email) ? { ok: true, a: { action: 'revoke', roomId, email } } : { ok: false, error: 'bad email' };
  }
  if (o.action === 'downloads') return typeof o.on === 'boolean' ? { ok: true, a: { action: 'downloads', roomId, on: o.on } } : { ok: false, error: 'on must be true or false' };
  return { ok: false, error: 'unknown action' };
}

export const INVITE_CAP_MSG = `A room can have up to ${SHARE_CAP} reviewers. Remove someone to add another.`;
export const INVITE_RATE_MSG = `That is ${INVITES_PER_DAY} invitations from this room today. You can send more tomorrow.`;

/** Add reviewers. Already-listed people are skipped (no second email); owners and staff are skipped (they already
 *  have the room). Refuses the whole batch past the cap or the day's invites. */
export function applyInvite(d: ShareDoc, roomId: string, people: { email: string; name?: string }[], by: string, nowMs: number,
  skip: (email: string) => boolean = () => false): { doc: ShareDoc; added: Person[]; skipped: { email: string; why: 'already' | 'has_room' }[] } | string {
  const r = roomShare(d, roomId);
  const at = new Date(nowMs).toISOString();
  const skipped: { email: string; why: 'already' | 'has_room' }[] = [];
  const fresh: Person[] = [];
  for (const p of people) {
    if (r.people.some((x) => x.email === p.email)) skipped.push({ email: p.email, why: 'already' });
    else if (p.email === lc(by) || skip(p.email)) skipped.push({ email: p.email, why: 'has_room' });
    else fresh.push({ email: p.email, ...(p.name ? { name: p.name } : {}), role: 'reviewer', invitedBy: lc(by), at });
  }
  if (r.people.length + fresh.length > SHARE_CAP) return INVITE_CAP_MSG;
  const recent = r.invites.filter((x) => nowMs - Date.parse(x) < DAY_MS);
  if (recent.length + fresh.length > INVITES_PER_DAY) return INVITE_RATE_MSG;
  const log: ShareLog[] = fresh.map((p) => ({ at, by: lc(by), action: 'share', email: p.email }));
  const next: RoomShare = { ...r, people: [...r.people, ...fresh], invites: [...recent, ...fresh.map(() => at)], log: [...r.log, ...log].slice(-SHARE_LOG_CAP) };
  return { doc: { ...d, rooms: { ...d.rooms, [roomId]: next } }, added: fresh, skipped };
}

export function applyRevoke(d: ShareDoc, roomId: string, email: string, by: string, nowMs: number): ShareDoc | null {
  const r = roomShare(d, roomId);
  if (!r.people.some((p) => p.email === lc(email))) return null;
  const at = new Date(nowMs).toISOString();
  const next: RoomShare = { ...r, people: r.people.filter((p) => p.email !== lc(email)), log: [...r.log, { at, by: lc(by), action: 'revoke' as const, email: lc(email) }].slice(-SHARE_LOG_CAP) };
  return { ...d, rooms: { ...d.rooms, [roomId]: next } };
}

export function applyDownloads(d: ShareDoc, roomId: string, on: boolean, by: string, nowMs: number): ShareDoc {
  const r = roomShare(d, roomId);
  const at = new Date(nowMs).toISOString();
  const next: RoomShare = { ...r, downloads: on, log: [...r.log, { at, by: lc(by), action: on ? 'downloads_on' as const : 'downloads_off' as const }].slice(-SHARE_LOG_CAP) };
  return { ...d, rooms: { ...d.rooms, [roomId]: next } };
}

/** Room state as people see it: every `by` (an email) becomes a first name, so a reviewer never sees the writer's
 *  address and the writer sees who left which note. */
export function labelState<S extends { cover: { by: string } | null; corrections: Record<string, { by: string }>; requests: { by: string }[]; notes: { by: string }[] }>(s: S, label: (email: string) => string): S {
  const L = (by: unknown) => (typeof by === 'string' && by.includes('@') ? label(by) : typeof by === 'string' ? by : '');
  return {
    ...s,
    cover: s.cover ? { ...s.cover, by: L(s.cover.by) } : null,
    corrections: Object.fromEntries(Object.entries(s.corrections).map(([k, c]) => [k, { ...c, by: L(c.by) }])),
    requests: s.requests.map((r) => ({ ...r, by: L(r.by) })),
    notes: s.notes.map((n) => ({ ...n, by: L(n.by) })),
  };
}

/** What the owner's Share panel shows: people with their role and when, and the downloads switch. No log, no invite
 *  times, no one else's rooms. */
export const ownerShareView = (s: RoomShare) => ({
  downloads: s.downloads,
  people: s.people.map((p) => ({ email: p.email, name: displayName(p.email, p.name), role: p.role, at: p.at })),
  cap: SHARE_CAP,
});

/** The invite email's words: warm, short, one button. Only the inviter's first name, the title and the room link;
 *  never an email address, room id, receipt hash, tier or anything internal. */
export function shareInviteCopy(x: { inviter: string; title: string; name?: string }): { subject: string; preheader: string; heading: string; body: string[]; button: string } {
  const who = x.inviter.trim() || 'A writer';
  const title = x.title.replace(/\s+/g, ' ').trim().slice(0, 120) || 'a script';
  return {
    subject: `${who} shared ${title} with you on Genovus`,
    preheader: `Listen to the full-cast table read of ${title}.`,
    heading: `${who} shared ${title} with you`,
    body: [
      `${x.name ? `Hi ${x.name}, ` : ''}${who} would like your ears on ${title}: a full-cast table read you can listen to and read along with, the cast, and the Character Bible.`,
      'Leave a note on any scene; it goes straight to them. No password to create. The button signs you in on this device.',
    ],
    button: 'Open the room',
  };
}
