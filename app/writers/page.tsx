// The writer's workspace: a project shelf (one production card per script in their own account), the plan meter and
// the way to submit the next script. Rooms granted on writers/access.json (the first rooms) still show here as before.
// A writer only ever sees their own account. A signed-out visitor gets the landing (GEN-WRITERS-021-HERO-001) when
// WRITERS_LANDING=on, else /writers/join as before; staff can preview the landing with ?preview=1
// (lib/writers-landing-core.ts writersEntry, tested).
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/session';
import { homeFor } from '@/lib/home';
import { roomsFor, loadManifest, sharedRoomsFor, type RoomManifest } from '@/lib/writers';
import { writerView, type WriterView } from '@/lib/writers-accounts';
import { ensureAccount } from '@/lib/writers-account-handlers';
import { accountDeps, accountOf, jobStatus } from '@/lib/writers-accounts-deps';
import { loadWriterState } from '@/components/writers/data';
import { WritersHeader } from '@/components/writers/WritersHeader';
import { PressMeter } from '@/components/writers/Press';
import { ProjectCard, PlanMeter } from '@/components/writers/ProjectShelf';
import { chosenCover, mediaUrl, roomFacts, TIER_LABEL } from '@/components/writers/shared';
import { landingFlagOn, previewParam, shelfChrome, writersEntry } from '@/lib/writers-landing-core';
import { landingMedia } from '@/lib/writers-landing-media';
import { WritersLanding } from '@/components/writers/landing/Landing';
import { Helix } from '@/components/writers/Helix';
import { SUGGEST, shelfLine } from '@/lib/writers-helix';
import './writers.css';
import './landing.css';

export const metadata = {
  title: "Writer's Room",
  description: 'Turn your screenplay into an expressive table read. Cast your characters. Direct their performances. Hear your story take shape.',
  // Public indexing is the operator's decision; until then, noindex like every writer surface.
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

const STEPS = [
  { t: 'Submit', d: 'Send your script as PDF, Final Draft, Fountain or Word. You get a fingerprinted receipt the moment it arrives.' },
  { t: 'Read and cast', d: 'We read every page and cast a voice for each character from your own words.' },
  { t: 'Table read', d: 'Your whole script, performed aloud, scene by scene.' },
  { t: 'Your room', d: 'A private room for the production: listen, meet the cast, confirm fixes and choose your cover.' },
];

function RoomCard({ m, cover, staff }: { m: RoomManifest; cover: string | null; staff: boolean }) {
  const c = chosenCover(m, cover);
  return (
    <Link href={`/writers/${m.roomId}`} className="wr-script" aria-label={`Open the Writer's Room for ${m.title}`}>
      <div className="art">
        {c ? <img src={mediaUrl(m.roomId, (c.thumb ?? c.media).path)} alt="" loading="lazy" /> : <span className="none">{m.edit ? 'First edit ready to review' : 'Cover coming'}</span>}
      </div>
      <div className="body">
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {staff ? <span className="wr-tier">{TIER_LABEL[m.tier]}</span> : null}
          <span className="wr-muted" style={{ fontSize: 13 }}>{roomFacts(m)}</span>
        </span>
        <h3>{m.title}</h3>
        <PressMeter m={m} />
      </div>
    </Link>
  );
}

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
      return m ? { m, cover: s?.cover ?? null } : null;
    }))
  ).filter((x): x is NonNullable<typeof x> => !!x);

  const quota = view?.quota ?? 3, used = view?.used ?? 0;
  const full = used >= quota;
  const empty = !projects.length && !rooms.length;
  // invited / pilot writers (rooms given to them, nothing self-submitted): no submission meter, one Submit (the header)
  const chrome = shelfChrome({ staff: !!v.staff, ownProjects: projects.length, rooms: rooms.length });

  return (
    <div className="wr">
      <WritersHeader current="dashboard" staff={!!v.staff} quiet={!chrome.shelfSubmit} />
      <main className="wr-main" id="main">
        {empty ? (
          <section className="wr-welcome" aria-labelledby="wr-welcome-h">
            <p className="wr-eyebrow">Your Writer&rsquo;s Room</p>
            <h1 id="wr-welcome-h">Every script deserves a premiere.</h1>
            <p className="wr-soft">Send us your pages. We cast every character, perform the full table read and open a private room for your production, ready to share with the people who can make it.</p>
            <div className="wr-welcome-cta">
              <Link href="/writers/upload" className="wr-btn primary big">Submit your first script</Link>
            </div>
            <p className="wr-muted wr-welcome-note">PDF, Final Draft, Fountain or Word, up to 50 MB · {quota} scripts on your plan · private to you</p>
            <Helix surface="shelf" suggest={SUGGEST.shelf} line={shelfLine([], quota)} />
          </section>
        ) : (
          <>
            <div className="wr-shelf-head">
              <div className="wr-intro">
                <p className="wr-eyebrow">Your Writer&rsquo;s Room</p>
                <h1>Your productions</h1>
                <p className="wr-soft">Each script is prepared as a production: read, cast, performed and given its own room.</p>
              </div>
              <div className="wr-shelf-actions">
                {view && chrome.planMeter ? <PlanMeter used={used} quota={quota} label={view.planLabel} /> : null}
                {!chrome.shelfSubmit ? null : full ? <Link href="/writers/upload" className="wr-btn">Upgrade to submit more</Link> : <Link href="/writers/upload" className="wr-btn primary">+ Submit a script</Link>}
              </div>
            </div>

            <Helix surface="shelf" suggest={SUGGEST.shelf} line={projects.length || !rooms.length
              ? shelfLine(projects.map((p, k) => ({ title: p.title, released: p.released, step: p.steps.find((s) => s.state === 'current')?.label ?? null, job: jobs[k] ?? null })), Math.max(0, quota - used))
              : rooms.length === 1 ? `${rooms[0].m.title} is open and ready to hear.` : `${rooms.length} rooms are open and ready to hear.`} />

            {projects.length ? (
              <section aria-labelledby="wr-projects" className="wr-shelf">
                <h2 id="wr-projects" className="sr-only">Your projects</h2>
                <ul className="wr-projects" role="list">
                  {projects.map((p, k) => <li key={p.projectId}><ProjectCard p={p} job={jobs[k] ?? null} /></li>)}
                  {!full ? (
                    <li>
                      <Link href="/writers/upload" className="wr-proj add">
                        <span className="plus" aria-hidden="true">+</span>
                        <span className="t">Submit another script</span>
                        <span className="wr-muted">{quota - used} of {quota} left on your plan</span>
                      </Link>
                    </li>
                  ) : null}
                </ul>
              </section>
            ) : null}

            {rooms.length ? (
              <section aria-labelledby="wr-rooms" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <h2 id="wr-rooms" style={{ margin: 0, fontSize: 22 }}>Your rooms</h2>
                <div className="wr-scripts">
                  {rooms.map((r) => <RoomCard key={r.m.roomId} m={r.m} cover={r.cover} staff={!!v.staff} />)}
                </div>
              </section>
            ) : null}
          </>
        )}

        <section aria-labelledby="wr-how" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h2 id="wr-how" style={{ margin: 0, fontSize: 20 }}>How the Writer&rsquo;s Room works</h2>
          <ol className="wr-steps">
            {STEPS.map((s) => <li key={s.t}><b>{s.t}</b><span>{s.d}</span></li>)}
          </ol>
        </section>

        <p className="wr-privacy"><b>Private to you.</b> Never used to train a model. Delete any time: just ask us to delete it.</p>
      </main>
    </div>
  );
}
