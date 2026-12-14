'use client';
// "Your files": the writer's assets in one place. The original script (byte for byte as submitted, downloaded with its
// original filename through /api/writers/source, private to people who may open the room) and the Character Bible
// (its printable view lives in the Bible section; this card asks it to print). No original yet: a quiet line, no error.
import type { RoomManifest } from '@/lib/writers-core';

const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} bytes`);
const KIND: Record<string, string> = { '.pdf': 'PDF', '.fdx': 'Final Draft', '.fountain': 'Fountain', '.docx': 'Word' };

export type FileInfo = { name: string; bytes: number | null } | null;

export function Files({ m, source, hasBible, canDownload = true }: { m: RoomManifest; source: FileInfo; hasBible: boolean; canDownload?: boolean }) {
  const ext = source ? (source.name.match(/\.[A-Za-z0-9]+$/)?.[0] ?? '').toLowerCase() : '';
  return (
    <section className="wr-card wr-files" aria-labelledby="wr-files-h" id="wr-files">
      <div className="wr-head">
        <div>
          <p className="wr-eyebrow">Your asset folder</p>
          <h2 id="wr-files-h">Your files</h2>
        </div>
      </div>
      <ul className="wr-files-list">
        <li>
          <div className="wr-files-what">
            <b>Original script</b>
            {source ? (
              <span className="wr-muted">{source.name}{KIND[ext] ? ` · ${KIND[ext]}` : ''}{source.bytes ? ` · ${size(source.bytes)}` : ''} · exactly as you sent it</span>
            ) : <span className="wr-muted">Your original script will appear here.</span>}
          </div>
          {source && canDownload ? (
            <a className="wr-btn ghost small" href={`/api/writers/source?r=${encodeURIComponent(m.roomId)}`} download={source.name}>Download</a>
          ) : source ? <span className="wr-muted small">Downloads are off for this room</span> : null}
        </li>
        <li>
          <div className="wr-files-what">
            <b>Character Bible</b>
            <span className="wr-muted">{hasBible ? 'Printable, and yours to edit' : 'Build it in a few minutes from your pages'}</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <a className="wr-btn ghost small" href="#wr-bible" onClick={() => window.dispatchEvent(new Event('wr:open-bible'))}>Open</a>
            {hasBible ? <button type="button" className="wr-btn ghost small" onClick={() => window.dispatchEvent(new Event('wr:print-bible'))}>Download the Bible (PDF)</button> : null}
          </div>
        </li>
      </ul>
    </section>
  );
}
