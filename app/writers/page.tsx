// The writer's workspace: a project shelf (one production card per script in their own account), the plan meter and
// the way to submit the next script. Rooms granted on writers/access.json (the first rooms) still show here as before.
// A writer only ever sees their own account. A signed-out visitor gets the landing (GEN-WRITERS-021-HERO-001) when
// WRITERS_LANDING=on, else /writers/join as before; staff can preview the landing with ?preview=1
// (lib/writers-landing-core.ts writersEntry, tested).
import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/session';
import { homeFor } from '@/lib/home';
import { roomsFor, loadManifest, sharedRoomsFor } from '@/lib/writers';
import { writerView, type WriterView } from '@/lib/writers-accounts';
import { ensureAccount } from '@/lib/writers-account-handlers';
import { accountDeps, accountOf, jobStatus } from '@/lib/writers-accounts-deps';
import { loadWriterState } from '@/components/writers/data';
import { Shelf } from '@/components/writers/Shelf';
import { chosenCover, mediaUrl } from '@/components/writers/shared';
import { landingFlagOn, previewParam, writersEntry } from '@/lib/writers-landing-core';
import { landingMedia } from '@/lib/writers-landing-media';
import { WritersLanding } from '@/components/writers/landing/Landing';
import './writers.css';
import './landing.css';

export const metadata = {
  title: "Writer's Room",
  description: 'Turn your screenplay into an expressive table read. Cast your characters. Direct their performances. Hear your story take shape.',
  // Public indexing is the operator's decision; until then, noindex like every writer surface.
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function WritersWorkspace({ searchParams }: { searchParams: Promise<{ preview?: string | string[] }> }) {
  const [v, sp] = await Promise.all([getViewer(), searchParams]);
  const entry = writersEntry({ signedIn: !!v, staff: !!v?.staff, flagOn: landingFlagOn(process.env.WRITERS_LANDING), preview: previewParam(sp.preview) });
  if (entry === 'landing') return <WritersLanding media={landingMedia()} preview={!!v} />;
  if (entry === 'join' || !v) redirect('/writers/join');
  // A first-time writer arriving from the email button: create their (empty) account now that the inbox is proven.
  let account = await accountOf(v.email);
  if (!account && homeFor(v).startsWith('/signin')) account = (await ensureAccount(v.email, accountDeps).catch(() => null))?.value ?? null;
  const view: WriterView | null = account ? writerView(account, Date.now()) : null;
  const projects = view?.projects ?? [];
  const jobs = await Promise.all(projects.map((p) => (p.released ? null : (account?.projects.find((x) => x.projectId === p.projectId)?.jobId ?? null))).map((j) => (j ? jobStatus(j).catch(() => null) : null)));

  // rooms given to them, then rooms shared with them for review (a room listed both ways shows once)
  const ids = [...new Set([...(await roomsFor(v)), ...(await sharedRoomsFor(v.email).catch(() => [] as string[]))])];
  const rooms = (
    await Promise.all(ids.map(async (id) => {
      const [m, s] = await Promise.all([loadManifest(id), loadWriterState(id)]);
      return m ? { m, cover: s?.cover ?? null, answered: m.corrections.filter((c) => s?.corrections[c.line]).length } : null;
    }))
  ).filter((x): x is NonNullable<typeof x> => !!x);

  // the cover on each open project's card: the one the writer chose, else the first
  const covers = Object.fromEntries(await Promise.all(projects.filter((p) => p.released && p.roomId).map(async (p) => {
    const [m, st] = await Promise.all([loadManifest(p.roomId as string), loadWriterState(p.roomId as string)]).catch(() => [null, null] as const);
    const c = m ? chosenCover(m, st?.cover ?? null) : null;
    return [p.projectId, m && c ? mediaUrl(m.roomId, (c.thumb ?? c.media).path) : null] as const;
  })));
  return <Shelf staff={!!v.staff} view={view} jobs={jobs} rooms={rooms} covers={covers} />;
}
