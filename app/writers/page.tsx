// The writer's workspace: a project shelf (one production card per script in their own account), the plan meter and
// the way to submit the next script. Rooms granted on writers/access.json (the first rooms) still show here as before.
// A writer only ever sees their own account. A signed-out visitor gets the landing (GEN-WRITERS-021-HERO-001) when
// WRITERS_LANDING=on, else /writers/join as before; staff can preview the landing with ?preview=1
// (lib/writers-landing-core.ts writersEntry, tested).
import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/session';
import { homeFor } from '@/lib/home';
import { roomsFor, loadAccess, loadManifest, sharedRoomsFor } from '@/lib/writers';
import { writerView, type WriterView } from '@/lib/writers-accounts';
import { ensureAccount } from '@/lib/writers-account-handlers';
import { accountDeps, accountOf, jobStatus } from '@/lib/writers-accounts-deps';
import { loadWriterState } from '@/components/writers/data';
import { Shelf, TeamShelf, type ShelfRoom, type TeamGroup } from '@/components/writers/Shelf';
import { chosenCover, mediaUrl } from '@/components/writers/shared';
import { landingFlagOn, previewParam, writersEntry } from '@/lib/writers-landing-core';
import { landingMedia } from '@/lib/writers-landing-media';
import { WritersLanding } from '@/components/writers/landing/Landing';
import { openCount } from '@/lib/writers-questions-deps';
import './writers.css';
import './landing.css';

export const metadata = {
  title: "Writer's Room",
  description: 'Turn your screenplay into an expressive table read. Cast your characters. Direct their performances. Hear your story take shape.',
  // Public indexing is the operator's decision; until then, noindex like every writer surface.
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

/** questions waiting on the writer, per released project */
async function loadAsks(projects: { projectId: string; roomId: string | null; released?: boolean }[]): Promise<Record<string, number>> {
  return Object.fromEntries(await Promise.all(projects.filter((p) => p.roomId && p.released).map(async (p) => [p.projectId, await openCount(p.roomId as string)] as const)));
}

async function loadRooms(ids: string[]): Promise<ShelfRoom[]> {
  return (await Promise.all(ids.map(async (id) => {
    const [m, s, asks] = await Promise.all([loadManifest(id), loadWriterState(id), openCount(id)]);
    return m ? { m, asks, cover: s?.cover ?? null, answered: m.corrections.filter((c) => s?.corrections[c.line]).length } : null;
  }))).filter((x) => x !== null);
}

/** the cover on each open project's card: the one the writer chose, else the first */
async function loadCovers(projects: { projectId: string; roomId: string | null }[]): Promise<Record<string, string | null>> {
  return Object.fromEntries(await Promise.all(projects.filter((p) => p.roomId).map(async (p) => {
    const [m, st] = await Promise.all([loadManifest(p.roomId as string), loadWriterState(p.roomId as string)]).catch(() => [null, null] as const);
    const c = m ? chosenCover(m, st?.cover ?? null) : null;
    return [p.projectId, m && c ? mediaUrl(m.roomId, (c.thumb ?? c.media).path) : null] as const;
  })));
}

/** Staff only: every writer with work, their own scripts (released or not) plus the rooms given to their email. */
async function teamGroups(): Promise<TeamGroup[]> {
  const [accounts, access] = await Promise.all([accountDeps.listAccounts(), loadAccess()]);
  const byRoom = access.rooms.map((r) => ({ roomId: r.roomId, emails: r.emails.map((e) => e.toLowerCase()) }));
  const groups = await Promise.all([...accounts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(async (a) => {
    const base = writerView(a, Date.now()), real = new Map(a.projects.map((p) => [p.projectId, p]));
    const view = { ...base, projects: base.projects.map((p) => ({ ...p, roomId: real.get(p.projectId)?.roomId ?? null })) };
    const mine = byRoom.filter((r) => a.emails.some((e) => r.emails.includes(e.toLowerCase()))).map((r) => r.roomId);
    const [rooms, covers, jobs] = await Promise.all([loadRooms(mine), loadCovers(view.projects),
      Promise.all(view.projects.map((p) => { const j = p.released ? null : real.get(p.projectId)?.jobId; return j ? jobStatus(j).catch(() => null) : null; }))]);
    return { key: a.accountId, who: a.emails[0] ?? 'Writer', view, jobs, rooms, covers, mine };
  }));
  const placed = new Set(groups.flatMap((g) => g.mine));
  const rest = await Promise.all(byRoom.filter((r) => !placed.has(r.roomId)).map(async (r) => ({ key: r.roomId, who: r.emails[0] ?? 'Team only', view: null, jobs: [], rooms: await loadRooms([r.roomId]), covers: {} })));
  return [...groups, ...rest].filter((g) => g.rooms.length || g.view?.projects.length);
}

export default async function WritersWorkspace({ searchParams }: { searchParams: Promise<{ preview?: string | string[] }> }) {
  const [v, sp] = await Promise.all([getViewer(), searchParams]);
  const entry = writersEntry({ signedIn: !!v, staff: !!v?.staff, flagOn: landingFlagOn(process.env.WRITERS_LANDING), preview: previewParam(sp.preview) });
  if (entry === 'landing') return <WritersLanding media={landingMedia()} preview={!!v} />;
  if (entry === 'join' || !v) redirect('/writers/join');
  if (v.staff) return <TeamShelf groups={await teamGroups()} />;
  // A first-time writer arriving from the email button: create their (empty) account now that the inbox is proven.
  let account = await accountOf(v.email);
  if (!account && homeFor(v).startsWith('/signin')) account = (await ensureAccount(v.email, accountDeps).catch(() => null))?.value ?? null;
  const view: WriterView | null = account ? writerView(account, Date.now()) : null;
  const projects = view?.projects ?? [];
  const jobs = await Promise.all(projects.map((p) => (p.released ? null : (account?.projects.find((x) => x.projectId === p.projectId)?.jobId ?? null))).map((j) => (j ? jobStatus(j).catch(() => null) : null)));

  // rooms given to them, then rooms shared with them for review (a room listed both ways shows once)
  const ids = [...new Set([...(await roomsFor(v)), ...(await sharedRoomsFor(v.email).catch(() => [] as string[]))])];
  // a reviewer is never asked anything: only rooms given to this person carry the badge
  const given = new Set(await roomsFor(v));
  const [loaded, covers, asks] = await Promise.all([loadRooms(ids), loadCovers(projects), loadAsks(projects)]);
  const rooms = loaded.map((r) => (given.has(r.m.roomId) ? r : { ...r, asks: 0 }));
  return <Shelf staff={!!v.staff} view={view} jobs={jobs} rooms={rooms} covers={covers} asks={asks} />;
}
