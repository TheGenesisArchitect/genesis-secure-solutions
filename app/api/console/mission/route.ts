// Mission Control snapshot for the staff console (polled every 2 s while the page is visible). Staff only. `?view=present`
// returns the presentation projection: a separate allowlisted file, never the staff state with fields hidden, filtered
// by the operator's active presentation set (lib/present-sets.ts).
//   ETag / If-None-Match  the snapshot's generated_at as a validator; an unchanged snapshot answers 304 with no body.
//   ?since=<seq>          only feed events newer than the cursor, plus the small summary (projects, orders, capacity).
//   ?evidence=<id>        one event's full envelope for the evidence drawer (staff view only).
import { NextResponse } from 'next/server';
import { getViewer } from '@/lib/session';
import { etagMatches, loadMission, missionEtag, type FeedItem } from '@/lib/mission';
import { presentPayload } from '@/lib/present-apply';
import { nodesTag, withLiveNodes } from '@/lib/nodes-live';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const t0 = performance.now();
  const v = await getViewer();
  if (!v?.staff) return NextResponse.json({ error: 'staff only' }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const view = q.get('view') === 'present' ? 'present' : 'staff';
  const t1 = performance.now();
  const snap = await loadMission(view);
  // staff: the Machines panel reads the two machines live (presentation never carries nodes)
  const raw = view === 'staff' ? await withLiveNodes(snap) : snap;
  if (!raw) return NextResponse.json({ error: 'no snapshot yet' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  // presentation: the operator's active presentation set is applied HERE, so hidden productions, assets and field
  // groups never reach the browser; the validator carries the set's revision so a changed set is never served from 304
  const p = view === 'present' ? await presentPayload(raw, v.userId) : null;
  // staff: the presentation projections stay on the server (they are only the input for the filter above)
  const data = p?.data ?? (raw.present_blocks ? (({ present_blocks: _b, ...rest }) => (void _b, rest as typeof raw))(raw) : raw);
  const etag = p ? `"mc-present-${raw.generated_at}-${p.tag}"` : missionEtag(view, data, nodesTag(data));
  const timing = `auth;dur=${(t1 - t0).toFixed(0)}, snapshot;dur=${(performance.now() - t1).toFixed(0)}`;   // where a poll's time goes
  const headers = { 'cache-control': 'no-store', etag, 'x-mc-generated-at': data.generated_at, 'server-timing': timing };

  const evidence = q.get('evidence');
  if (evidence) {
    if (view !== 'staff') return NextResponse.json({ error: 'evidence is staff only' }, { status: 403, headers });
    const item: FeedItem | undefined = data.feed.find((f) => f.id === evidence) ?? data.refs_index?.[evidence];
    return item ? NextResponse.json({ event: item }, { headers }) : NextResponse.json({ error: 'not in the snapshot' }, { status: 404, headers });
  }

  if (etagMatches(req.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers });

  const sinceRaw = q.get('since');
  // presentation: always the full (set-filtered) payload, so a hide also removes feed items already on screen
  // (a delta would only add; the classic console merges deltas into what it holds)
  if (view === 'staff' && sinceRaw != null && /^\d+$/.test(sinceRaw)) {
    const since = Number(sinceRaw), cursor = data.cursor ?? 0;
    // A cursor ahead of the snapshot means the ledger was rebuilt: hand back the full state and say so.
    if (since > cursor) return NextResponse.json({ ...data, delta: false, reset: true, since }, { headers });
    const { feed, refs_index: _refs, ...summary } = data;
    void _refs;
    return NextResponse.json({ ...summary, delta: true, since, feed: feed.filter((f) => (f.seq ?? 0) > since) }, { headers });
  }
  return NextResponse.json(data, { headers });
}
