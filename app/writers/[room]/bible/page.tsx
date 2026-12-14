// The Character Bible, PRINTED EDITION: a print-first document (cover, contents, the story, one chapter per character,
// a closing page), also good on screen. Same access as the room: signed out -> sign-in; no role -> plain 404. Reviewers
// may read and print it. `?print=1` opens the print dialog once fonts and images are ready. Never indexed.
// The document comes from the pure renderer in lib/writers-bible-print.ts (fed the writer's VIEW of the bible: no
// usage, no emails, no answeredBy, no internal ids), the same one the static preview script uses.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getViewer, requireViewer } from '@/lib/session';
import { loadManifest, readState, roomRole } from '@/lib/writers';
import { loadBibleView, loadWriterState } from '@/components/writers/data';
import { chosenCover, mediaUrl } from '@/components/writers/shared';
import { canEditRole } from '@/lib/writers-share';
import { printModel, renderBiblePrint, renderEmptyEdition } from '@/lib/writers-bible-print';
import { EditionBar } from './EditionBar';
import '../../bible-edition.css';
import './print.css';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ room: string }> }): Promise<Metadata> {
  const robots = { index: false, follow: false };
  const v = await getViewer();
  const { room } = await params;
  const m = v && (await roomRole(v, room)) ? await loadManifest(room) : null;
  // the browser's "Save as PDF" names the file after the title
  return { title: { absolute: m ? `${m.title} — Character Bible` : 'Character Bible' }, robots };
}

export default async function BiblePrintEdition({ params, searchParams }: { params: Promise<{ room: string }>; searchParams: Promise<{ [k: string]: string | string[] | undefined }> }) {
  const v = await requireViewer();
  const { room } = await params;
  const role = await roomRole(v, room);
  if (!role) notFound();
  const m = await loadManifest(room);
  if (!m) notFound();
  const [view, state] = await Promise.all([loadBibleView(m), loadWriterState(room)]);
  const autoPrint = (await searchParams).print === '1';
  const b = view?.bible ?? null;
  if (!b) {
    return (
      <>
        <EditionBar roomId={m.roomId} canPrint={false} autoPrint={false} />
        <div dangerouslySetInnerHTML={{ __html: renderEmptyEdition(m.title) }} />
      </>
    );
  }
  const cover = chosenCover(m, state?.cover ?? null);
  // the writer's name for the cover, set by the studio in room state 'writer' ({ name }); survives every new version
  const who = await readState<{ name?: unknown }>(m.roomId, 'writer').catch(() => null);
  const writerName = typeof who?.name === 'string' ? who.name.trim().slice(0, 80) : '';
  const model = printModel(b, m, { coverUrl: cover ? mediaUrl(m.roomId, cover.media.path) : null, coverLabel: cover?.label, nowMs: Date.now(), reviewer: !canEditRole(role), preparedFor: writerName || null });
  const { html, css } = renderBiblePrint(model);
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <EditionBar roomId={m.roomId} canPrint autoPrint={autoPrint} />
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </>
  );
}
