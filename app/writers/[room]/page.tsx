// The Writer's Room for one script: cover, table read, cast, Printing Press, Helix, script health and cover choice.
// Only the writer(s) on the access list and staff may open it; anyone else gets a plain 404.
import { QUESTIONS_KEY, readQuestions, writerQuestions } from '@/lib/writers-questions';
import { PastQuestions, Questions } from '@/components/writers/Questions';
import { readState } from '@/lib/writers';
import { notFound } from 'next/navigation';
import { requireViewer } from '@/lib/session';
import { loadManifest, loadShares, roomRole } from '@/lib/writers';
import { canDownloadRule, canEditRole, labelsFor, ownerShareView, roomShare } from '@/lib/writers-share';
import { Share } from '@/components/writers/Share';
import { loadBibleView, loadWriterState } from '@/components/writers/data';
import { Bible } from '@/components/writers/Bible';
import { roomSource, VIEWABLE_SOURCE } from '@/lib/writers-core';
import { WritersHeader } from '@/components/writers/WritersHeader';
import { RoomStateProvider, OneSoundAtATime } from '@/components/writers/RoomState';
import { HeroCover, CoverChoice } from '@/components/writers/Covers';
import { TableRead, FoleyFeature } from '@/components/writers/TableRead';
import { Cast } from '@/components/writers/Cast';
import { PressBoard } from '@/components/writers/Press';
import { RoomHelix } from '@/components/writers/RoomHelix';
import { roomLine } from '@/lib/writers-helix';
import { EditReview } from '@/components/writers/EditReview';
import { ScriptHealth } from '@/components/writers/ScriptHealth';
import { KIND_LABEL, WRITER_KIND, roomFacts, shortSha } from '@/components/writers/shared';
import { WelcomeCard } from '@/components/writers/Welcome';
import { RevisionNote } from '@/components/writers/RevisionNote';
import { manifestVariant, roomVersionLabel } from '@/lib/writers-revisions';
import '../writers.css';
import '../bible-edition.css';

export const metadata = { title: "Writer's Room", robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function WritersRoom({ params, searchParams }: { params: Promise<{ room: string }>; searchParams: Promise<{ [k: string]: string | string[] | undefined }> }) {
  const v = await requireViewer();
  const { room } = await params;
  const role = await roomRole(v, room);
  if (!role) notFound();
  // living rooms: ?rev=next opens the STAGED revision for staff only; a writer always gets the live room
  const variant = manifestVariant(!!v.staff, (await searchParams).rev);
  const [m, rawState, shares] = await Promise.all([loadManifest(room, variant), loadWriterState(room), loadShares()]);
  const share = roomShare(shares, room);
  const label = labelsFor(share);
  // people are shown by first name (who said what), never by email
  const editor = canEditRole(role);
  // a reviewer sees only their own notes, and none of the writer's notes on flagged fixes
  const mine = (n: { by?: string }) => editor || (n.by ?? '').toLowerCase() === v.email.toLowerCase();
  const state = rawState ? {
    ...rawState,
    notes: rawState.notes.filter(mine).map((n) => ({ ...n, by: n.by ? label(n.by) : undefined })),
    corrections: editor ? rawState.corrections : Object.fromEntries(Object.entries(rawState.corrections).map(([k, c]) => [k, { decision: c.decision, at: c.at }])),
  } : rawState;
  if (!m) notFound();
  const [bible, qdoc] = await Promise.all([loadBibleView(m), editor ? readState<unknown>(room, QUESTIONS_KEY) : null]);
  const questions = writerQuestions(readQuestions(qdoc));
  const left = (xs?: { line: number }[]) => (xs ?? []).filter((x) => !(state?.corrections as Record<number, unknown> | undefined)?.[x.line]).length;
  const openChoices = left(m.edit?.choices), openNotes = left(m.edit?.notes), openRest = openNotes + left(m.edit?.asks);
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
          {editor ? <Questions roomId={m.roomId} initial={questions} staff={staff} /> : null}
          {m.edit ? null : <WelcomeCard roomId={m.roomId} firstName={v.staff?.name ? v.staff.name.split(/\s+/)[0] : null} />}
          {m.revision?.version ? <RevisionNote roomId={m.roomId} version={m.revision.version} summary={m.revision.summary ?? ''} preview={variant === 'next'} /> : null}
          <section className={'wr-hero' + (m.edit && !m.covers.length ? ' book' : '')} aria-labelledby="wr-title">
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
                {m.edit ? (
                  <>
                    {openChoices ? <a href="#wr-choices" className="wr-btn primary">Start with your {openChoices} {openChoices === 1 ? 'choice' : 'choices'}</a>
                      : openRest ? <a href={openNotes ? '#wr-notes' : '#wr-asks'} className="wr-btn primary">{openRest} left to answer</a> : null}
                    <a href="#wr-continuity" className="wr-btn ghost">Continuity review</a>
                    {roomSource(m, true) && canDownloadRule(role, share) ? <a href={`/api/writers/source?r=${m.roomId}&f=word`} className="wr-btn ghost">Word copy with tracked changes</a> : null}
                    {src && canDownloadRule(role, share) ? <a href={`/api/writers/source?r=${m.roomId}`} className="wr-btn ghost">{m.edit.applied ? `Download your manuscript, version ${m.edit.version.replace(/^v/, '')}` : 'Download the annotated manuscript'}</a> : null}
                  </>
                ) : (
                  <>
                    <a href="#listen" className="wr-btn primary">▶ Play the table read</a>
                    <a href="#wr-cast" className="wr-btn ghost">Meet the cast</a>
                  </>
                )}
              </div>
            </div>
          </section>

          {readAlong ? <TableRead m={m} /> : null}

          <div className="wr-cols">
            <div className="wide">
              {m.edit ? <EditReview m={m} canAnswer={editor} /> : readAlong ? null : <TableRead m={m} />}
              <FoleyFeature m={m} />
              <Cast m={m} />
              {editor ? <Share roomId={m.roomId} title={m.title} initial={ownerShareView(share)} defaultFrom={v.staff?.name ? v.staff.name.split(/\s+/)[0] : ''} /> : null}
              {m.edit ? null : <Bible m={m} initial={bible} readOnly={!editor}
                script={src ? { name: src.name, bytes: src.bytes, viewable: VIEWABLE_SOURCE(src.type), canDownload: canDownloadRule(role, share) } : null} />}
              {editor ? <PressBoard m={m} staff={staff} /> : null}
              {editor && !m.edit ? <ScriptHealth m={m} /> : null}
              {editor ? <CoverChoice m={m} /> : null}
              {editor ? <PastQuestions items={questions} /> : null}
            </div>
            <aside className="side" aria-label="Helix">
              <RoomHelix m={m} role={role} line={roomLine(m, role)} />
            </aside>
          </div>

          {editor ? (
            <p className="wr-privacy">
              <b>Private to you{share.people.length ? ' and the people you shared it with' : ''}.</b> Never used to train a model. Delete any time: just ask us to delete it.
            </p>
          ) : (
            <p className="wr-privacy">
              <b>Shared with you for review.</b> Please keep it within your team. Your notes go straight to the writer.
            </p>
          )}
        </main>
      </RoomStateProvider>
    </div>
  );
}
