// The writer's project shelf, from data the page has already loaded and authorised: their book(s), their scripts, and any
// other rooms given to or shared with them.
import Link from 'next/link';
import type { RoomManifest } from '@/lib/writers';
import type { WriterView } from '@/lib/writers-accounts';
import { shelfChrome } from '@/lib/writers-landing-core';
import { SUGGEST, shelfLine } from '@/lib/writers-helix';
import { WritersHeader } from './WritersHeader';
import { PressMeter } from './Press';
import { ProjectCard, PlanMeter } from './ProjectShelf';
import { Helix } from './Helix';
import { chosenCover, mediaUrl, roomFacts, TIER_LABEL } from './shared';

const STEPS = [
  { t: 'Submit', d: 'Send your script as PDF, Final Draft, Fountain or Word. You get a fingerprinted receipt the moment it arrives.' },
  { t: 'Read and cast', d: 'We read every page and cast a voice for each character from your own words.' },
  { t: 'Table read', d: 'Your whole script, performed aloud, scene by scene.' },
  { t: 'Your room', d: 'A private room for the production: listen, meet the cast, confirm fixes and choose your cover.' },
];

function RoomCard({ m, cover, staff, asks }: { asks?: number; m: RoomManifest; cover: string | null; staff: boolean }) {
  const c = chosenCover(m, cover);
  return (
    <Link href={`/writers/${m.roomId}`} className="wr-script" aria-label={`Open the Writer's Room for ${m.title}`}>
      <div className="art">
        {c ? <img src={mediaUrl(m.roomId, (c.thumb ?? c.media).path)} alt="" loading="lazy" /> : <span className="none">Cover coming</span>}
      </div>
      <div className="body">
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {staff ? <span className="wr-tier">{TIER_LABEL[m.tier]}</span> : null}
          <span className="wr-muted" style={{ fontSize: 13 }}>{roomFacts(m)}</span>
        </span>
        <h3>{m.title}</h3>
        <Asks n={asks} />
        <PressMeter m={m} />
      </div>
    </Link>
  );
}

function BookCard({ m, cover, answered, asks }: { asks?: number; m: RoomManifest; cover: string | null; answered: number }) {
  const e = m.edit!, c = chosenCover(m, cover), total = m.corrections.length;
  return (
    <Link href={`/writers/${m.roomId}`} className="wr-book" aria-label={`Open the first edit of ${m.title}`}>
      <span className="wr-book-art" aria-hidden="true">{c ? <img src={mediaUrl(m.roomId, (c.thumb ?? c.media).path)} alt="" /> : <><b>{m.title}</b><i>First edit</i></>}</span>
      <span className="wr-book-body">
        <span className="wr-proj-top"><span className="wr-tier">Novel</span><span className="wr-badge ready">{e.applied ? `Version ${e.version.replace(/^v/, '')} ready` : 'First edit ready'}</span><Asks n={asks} /></span>
        <strong className="wr-book-t">{m.title}</strong>
        <span className="wr-soft">{!answered ? `${e.choices.length} choices only you can make, ${e.notes.length} smaller notes and a continuity review.` : `${e.applied ? 'Your answers are in the manuscript. ' : ''}${total - answered ? `${total - answered} left to answer.` : 'Nothing left for you to do.'}`}</span>
        <span className="wr-muted">{m.pages} pages · {answered} of {total} answered</span>
        <span className="wr-proj-cta">Open the edit <span aria-hidden="true">→</span></span>
      </span>
    </Link>
  );
}

export type ShelfRoom = { m: RoomManifest; cover: string | null; answered?: number; /** questions waiting on the writer */ asks?: number };
const Asks = ({ n }: { n?: number }) => (n ? <span className="wr-badge ask">{n} {n === 1 ? 'question' : 'questions'} for you</span> : null);
export function Shelf({ staff, view, jobs, rooms, covers, asks = {} }: { asks?: Record<string, number>; staff: boolean; view: WriterView | null; jobs: (string | null)[]; rooms: ShelfRoom[]; covers: Record<string, string | null> }) {
  const projects = view?.projects ?? [];
  const quota = view?.quota ?? 3, used = view?.used ?? 0;
  const full = used >= quota;
  const empty = !projects.length && !rooms.length;
  const waiting = [...rooms.map((r) => ({ id: r.m.roomId, title: r.m.title, n: r.asks ?? 0 })), ...projects.map((p) => ({ id: p.roomId ?? '', title: p.title, n: asks[p.projectId] ?? 0 }))].filter((x) => x.n && x.id);
  // invited / pilot writers (rooms given to them, nothing self-submitted): no submission meter, one Submit (the header)
  const books = rooms.filter((r) => r.m.edit), others = rooms.filter((r) => !r.m.edit);
  const chrome = shelfChrome({ staff: staff, ownProjects: projects.length, rooms: rooms.length });

  return (
    <div className="wr">
      <WritersHeader current="dashboard" staff={staff} quiet={!chrome.shelfSubmit} />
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
                <p className="wr-soft">{books.length ? 'Everything you’ve given us, from first edit to full performance, in one place.' : 'Each script is prepared as a production: read, cast, performed and given its own room.'}</p>
              </div>
              <div className="wr-shelf-actions">
                {view && chrome.planMeter ? <PlanMeter used={used} quota={quota} label={view.planLabel} /> : null}
                {!chrome.shelfSubmit ? null : full ? <Link href="/writers/upload" className="wr-btn">Upgrade to submit more</Link> : <Link href="/writers/upload" className="wr-btn primary">+ Submit a script</Link>}
              </div>
            </div>

            {waiting.map((x) => (
              <Link key={x.id} href={`/writers/${x.id}#wr-questions`} className="wr-ask-strip">
                <b>{x.n} quick {x.n === 1 ? 'question' : 'questions'} for you on {x.title}</b><span>Answer now →</span>
              </Link>
            ))}

            <Helix surface="shelf" suggest={SUGGEST.shelf} line={projects.length || !rooms.length
              ? `${books.map((b) => `The first edit of ${b.m.title} is ready for you. `).join('')}${shelfLine(projects.map((p, k) => ({ title: p.title, released: p.released, step: p.steps.find((s) => s.state === 'current')?.label ?? null, job: jobs[k] ?? null })), Math.max(0, quota - used))}`
              : rooms.length === 1 ? `${rooms[0].m.title} is open and ready to hear.` : `${rooms.length} rooms are open and ready to hear.`} />

            {books.length ? (
              <section aria-labelledby="wr-books" className="wr-shelf">
                <h2 id="wr-books" className="wr-shelf-h">{books.length === 1 ? 'Your book' : 'Your books'}</h2>
                {books.map((b) => <BookCard key={b.m.roomId} m={b.m} cover={b.cover} answered={b.answered ?? 0} asks={b.asks} />)}
              </section>
            ) : null}

            {projects.length ? (
              <section aria-labelledby="wr-projects" className="wr-shelf">
                <h2 id="wr-projects" className={books.length ? 'wr-shelf-h' : 'sr-only'}>{books.length ? 'Your scripts' : 'Your projects'}</h2>
                <ul className="wr-projects" role="list">
                  {projects.map((p, k) => <li key={p.projectId}><ProjectCard p={p} job={jobs[k] ?? null} cover={covers[p.projectId] ?? null} asks={asks[p.projectId]} /></li>)}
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

            {others.length ? (
              <section aria-labelledby="wr-rooms" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <h2 id="wr-rooms" style={{ margin: 0, fontSize: 22 }}>Your rooms</h2>
                <div className="wr-scripts">
                  {others.map((r) => <RoomCard key={r.m.roomId} m={r.m} cover={r.cover} staff={staff} asks={r.asks} />)}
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

/** The team's view of /writers: every writer's shelf, grouped by writer, newest work first (staff only; the page decides). */
export type TeamGroup = { key: string; who: string; view: WriterView | null; jobs: (string | null)[]; rooms: ShelfRoom[]; covers: Record<string, string | null> };
export function TeamShelf({ groups }: { groups: TeamGroup[] }) {
  const n = (k: number, w: string) => (k ? `${k} ${w}${k === 1 ? '' : 's'}` : null);
  return (
    <div className="wr">
      <WritersHeader current="dashboard" staff />
      <main className="wr-main" id="main">
        <div className="wr-intro">
          <p className="wr-eyebrow">Writer&rsquo;s Room · team view</p>
          <h1>Every writer&rsquo;s productions</h1>
          <p className="wr-soft">Only the Genovus team sees this page. Each writer sees only their own work.</p>
        </div>
        {groups.map((g) => {
          const books = g.rooms.filter((r) => r.m.edit), others = g.rooms.filter((r) => !r.m.edit), projects = g.view?.projects ?? [];
          return (
            <section key={g.key} aria-labelledby={`wr-g-${g.key}`} className="wr-shelf">
              <h2 id={`wr-g-${g.key}`} className="wr-shelf-h">{g.who} <span className="wr-muted" style={{ fontSize: 15, fontWeight: 400 }}>{[n(projects.length + others.length, 'script'), n(books.length, 'book')].filter(Boolean).join(' · ')}</span></h2>
              <div style={{ display: 'grid', gap: 18 }}>
                {books.map((b) => <BookCard key={b.m.roomId} m={b.m} cover={b.cover} answered={b.answered ?? 0} asks={b.asks} />)}
                {projects.length ? <ul className="wr-projects" role="list">{projects.map((p, k) => <li key={p.projectId}><ProjectCard p={p} job={g.jobs[k] ?? null} cover={g.covers[p.projectId] ?? null} team /></li>)}</ul> : null}
                {others.length ? <div className="wr-scripts">{others.map((r) => <RoomCard key={r.m.roomId} m={r.m} cover={r.cover} staff asks={r.asks} />)}</div> : null}
              </div>
            </section>
          );
        })}
        <div><Link href="/writers/upload" className="wr-btn">+ Submit a script</Link></div>
      </main>
    </div>
  );
}
