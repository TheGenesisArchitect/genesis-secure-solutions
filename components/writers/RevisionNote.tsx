'use client';
// Living rooms: after staff publish a revision, the writer sees ONE small plain-text note ("New version v0.2: ...") from
// the manifest's `revision` field. It is shown once, only for a version newer than the last one seen in this browser,
// and can be dismissed.
// In a staff preview of a staged revision it is shown but never remembered.
import { useEffect, useState } from 'react';
import { cmpVersion, validVersion } from '@/lib/writers-revisions';

const KEY = (roomId: string) => `wr-rev-seen:${roomId}`;

export function RevisionNote({ roomId, version, summary, preview = false }: { roomId: string; version: string; summary: string; preview?: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let seen: string | null = null;
    try { seen = window.localStorage.getItem(KEY(roomId)); } catch { /* private mode: show it */ }
    // only a NEWER version than the one already seen (a rollback never announces itself as "new")
    const fresh = !seen || !validVersion(seen) || cmpVersion(version, seen) > 0;
    if (preview || fresh) setShow(true);
    if (!preview && fresh) { try { window.localStorage.setItem(KEY(roomId), version); } catch { /* ignore */ } }
  }, [roomId, version, preview]);
  if (!show) return null;
  return (
    <div className="wr-tip" role="status" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <span><span className="wr-new" style={{ marginRight: 10 }}>Updated</span>New version {version}{summary ? `: ${summary}` : ''}</span>
      <button type="button" className="wr-btn ghost" style={{ minHeight: 36, padding: '6px 12px' }} onClick={() => setShow(false)} aria-label="Dismiss the update note">Dismiss</button>
    </div>
  );
}
