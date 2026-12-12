// Writer dashboard: "Your scripts" (one card per room this writer may open), the upload entry point and how the
// Writer's Room works. Every figure comes from the room manifests; a room whose manifest can't be read is left out.
import Link from 'next/link';
import { requireViewer } from '@/lib/session';
import { roomsFor, loadManifest, type RoomManifest } from '@/lib/writers';
import { loadWriterState } from '@/components/writers/data';
import { WritersHeader } from '@/components/writers/WritersHeader';
import { PressMeter } from '@/components/writers/Press';
import { chosenCover, mediaUrl, KIND_LABEL, TIER_LABEL } from '@/components/writers/shared';
import './writers.css';

export const metadata = { title: "Writer's Room", robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const STEPS = [
  { t: 'Upload', d: 'Send your script as PDF, Final Draft or Fountain. You get a receipt that proves what you sent and when.' },
  { t: 'Cast', d: 'We cast a voice for every character from your own pages.' },
  { t: 'Table read', d: 'Your whole script, read aloud, scene by scene.' },
  { t: 'Room', d: 'Your private Writer’s Room: listen, meet the cast, confirm fixes and pick your cover.' },
];

function ScriptCard({ m, cover }: { m: RoomManifest; cover: string | null }) {
  const c = chosenCover(m, cover);
  return (
    <Link href={`/writers/${m.roomId}`} className="wr-script" aria-label={`Open the Writer's Room for ${m.title}`}>
      <div className="art">
        {c ? <img src={mediaUrl(m.roomId, (c.thumb ?? c.media).path)} alt="" loading="lazy" /> : <span className="none">Cover coming</span>}
      </div>
      <div className="body">
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span className="wr-tier">{TIER_LABEL[m.tier]}</span>
          <span className="wr-muted" style={{ fontSize: 13 }}>{KIND_LABEL[m.kind] ?? m.kind}</span>
        </span>
        <h3>{m.title}</h3>
        <PressMeter m={m} />
      </div>
    </Link>
  );
}

export default async function WritersDashboard() {
  const v = await requireViewer();
  const ids = await roomsFor(v);
  const rooms = (
    await Promise.all(ids.map(async (id) => {
      const [m, s] = await Promise.all([loadManifest(id), loadWriterState(id)]);
      return m ? { m, cover: s?.cover ?? null } : null;
    }))
  ).filter((x): x is NonNullable<typeof x> => !!x);

  return (
    <div className="wr">
      <WritersHeader current="dashboard" staff={!!v.staff} />
      <main className="wr-main">
        <div className="wr-intro">
          <p className="wr-eyebrow">Genovus Writer&rsquo;s Room</p>
          <h1>Hear your script come alive.</h1>
          <p className="wr-soft">Your pages, cast and read aloud in a private room that is yours alone.</p>
        </div>

        <section aria-labelledby="wr-yours" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="wr-head">
            <h2 id="wr-yours" style={{ margin: 0, fontSize: 24 }}>Your scripts</h2>
            {rooms.length ? <Link href="/writers/upload" className="wr-btn small">+ Upload another script</Link> : null}
          </div>
          {rooms.length ? (
            <div className="wr-scripts">
              {rooms.map((r) => <ScriptCard key={r.m.roomId} m={r.m} cover={r.cover} />)}
            </div>
          ) : (
            <div className="wr-empty">
              <h2>Your first table read starts here.</h2>
              <p className="wr-soft" style={{ fontSize: 16, lineHeight: 1.55 }}>
                {ids.length
                  ? 'Your room is being prepared. We’ll email you the moment your table read is ready.'
                  : 'Upload a script and we’ll cast it, read it aloud and open a private room for you. We’ll email you when it’s ready.'}
              </p>
              <Link href="/writers/upload" className="wr-btn primary">Upload a script</Link>
            </div>
          )}
        </section>

        <section aria-labelledby="wr-how" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h2 id="wr-how" style={{ margin: 0, fontSize: 20 }}>How the Writer&rsquo;s Room works</h2>
          <ol className="wr-steps">
            {STEPS.map((s) => <li key={s.t}><b>{s.t}</b><span>{s.d}</span></li>)}
          </ol>
        </section>

        {rooms.length ? (
          <section className="wr-upload-strip" aria-labelledby="wr-up">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <h2 id="wr-up">Upload a new script</h2>
              <p className="wr-soft">PDF, Final Draft (.fdx) or Fountain. Private to you, never used to train a model.</p>
            </div>
            <Link href="/writers/upload" className="wr-btn">Choose a script</Link>
          </section>
        ) : null}

        <p className="wr-privacy"><b>Private to you.</b> Never used to train a model. Delete any time: just ask us to delete it.</p>
      </main>
    </div>
  );
}
