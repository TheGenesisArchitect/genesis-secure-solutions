// The Writer's Room for one script: cover, table read, cast, Printing Press, Copilot, script health and cover choice.
// Only the writer(s) on the access list and staff may open it; anyone else gets a plain 404.
import { notFound } from 'next/navigation';
import { requireViewer } from '@/lib/session';
import { canOpen, loadManifest } from '@/lib/writers';
import { loadBibleView, loadWriterState } from '@/components/writers/data';
import { Bible } from '@/components/writers/Bible';
import { Files } from '@/components/writers/Files';
import { roomSource } from '@/lib/writers-core';
import { WritersHeader } from '@/components/writers/WritersHeader';
import { RoomStateProvider, OneSoundAtATime } from '@/components/writers/RoomState';
import { HeroCover, CoverChoice } from '@/components/writers/Covers';
import { TableRead, FoleyFeature } from '@/components/writers/TableRead';
import { Cast } from '@/components/writers/Cast';
import { PressBoard } from '@/components/writers/Press';
import { Copilot } from '@/components/writers/Copilot';
import { ScriptHealth } from '@/components/writers/ScriptHealth';
import { KIND_LABEL, WRITER_KIND, roomFacts, shortSha } from '@/components/writers/shared';
import { WelcomeCard } from '@/components/writers/Welcome';
import { RevisionNote } from '@/components/writers/RevisionNote';
import { manifestVariant, roomVersionLabel } from '@/lib/writers-revisions';
import '../writers.css';

export const metadata = { title: "Writer's Room", robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function WritersRoom({ params, searchParams }: { params: Promise<{ room: string }>; searchParams: Promise<{ [k: string]: string | string[] | undefined }> }) {
  const v = await requireViewer();
  const { room } = await params;
  if (!(await canOpen(v, room))) notFound();
  // living rooms: ?rev=next opens the STAGED revision for staff only; a writer always gets the live room
  const variant = manifestVariant(!!v.staff, (await searchParams).rev);
  const [m, state] = await Promise.all([loadManifest(room, variant), loadWriterState(room)]);
  if (!m) notFound();
  const bible = await loadBibleView(m);
  const version = roomVersionLabel(m);
  const src = roomSource(m);
  const staff = !!v.staff;
  // With a read-along the table read gets the full width (player + script side by side); otherwise it keeps its column.
  const readAlong = Boolean(m.read.full && m.read.script?.path);

  return (
    <div className="wr">
      <WritersHeader current="room" label={version ? `${m.title} · ${version}` : m.title} staff={!!v.staff} />
      <RoomStateProvider roomId={m.roomId} initial={state}>
        <OneSoundAtATime />
        <main className="wr-main">
          {variant === 'next' ? (
            <p className="wr-tip" role="status" style={{ margin: 0 }}>
              <b>Staff preview of the staged revision{version ? ` ${version}` : ''}.</b> The writer still hears the live version until you publish it in the console.
            </p>
          ) : null}
          <WelcomeCard roomId={m.roomId} firstName={v.staff?.name ? v.staff.name.split(/\s+/)[0] : null} />
          {m.revision?.version ? <RevisionNote roomId={m.roomId} version={m.revision.version} summary={m.revision.summary ?? ''} preview={variant === 'next'} /> : null}
          <section className="wr-hero" aria-labelledby="wr-title">
            <HeroCover m={m} />
            <div className="copy">
              <p className="wr-eyebrow">{(staff ? KIND_LABEL[m.kind] : WRITER_KIND[m.kind]) ?? m.kind}{m.setting ? ` · ${m.setting}` : ''}</p>
              <h1 id="wr-title">{m.title}</h1>
              {staff ? (
                <div className="wr-facts">
                  <span>{m.pages} {m.pages === 1 ? 'page' : 'pages'}</span>
                  {m.acts.length ? <span>{m.acts.length} {m.acts.length === 1 ? 'act' : 'acts'} · {m.scenes.length} {m.scenes.length === 1 ? 'scene' : 'scenes'}</span> : null}
                  <span>{m.tier.toUpperCase()} tier</span>
                  {version ? <span title="The version of this room">Version {version}</span> : null}
                </div>
              ) : (
                <div className="wr-facts"><span>{roomFacts(m)}</span>{version ? <span title="The version of this room">Version {version}</span> : null}</div>
              )}
              {m.summary ? <p className="summary">{m.summary}</p> : null}
              <p className="wr-receipt">
                Received <b>{m.received_et}</b>
                {staff && m.receipt_sha256 ? <> · receipt SHA-256 <b title={m.receipt_sha256}>{shortSha(m.receipt_sha256)}</b></> : null}
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <a href="#listen" className="wr-btn primary">▶ Play the table read</a>
                <a href="#wr-cast" className="wr-btn ghost">Meet the cast</a>
              </div>
            </div>
          </section>

          {readAlong ? <TableRead m={m} /> : null}

          <div className="wr-cols">
            <div className="wide">
              {readAlong ? null : <TableRead m={m} />}
              <FoleyFeature m={m} />
              <Cast m={m} />
              <Files m={m} source={src ? { name: src.name, bytes: src.bytes } : null} hasBible={Boolean(bible?.bible)} />
              <Bible m={m} initial={bible} />
              <PressBoard m={m} staff={staff} />
              <ScriptHealth m={m} />
              <CoverChoice m={m} />
            </div>
            <aside className="side" aria-label="Copilot">
              <Copilot m={m} />
            </aside>
          </div>

          <p className="wr-privacy">
            <b>Private to you.</b> Never used to train a model. Delete any time: just ask us to delete it.
          </p>
        </main>
      </RoomStateProvider>
    </div>
  );
}
