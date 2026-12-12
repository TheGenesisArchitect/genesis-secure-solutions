// Writer's Room, production view (staff): every room with its tier and Printing Press progress, what writers have
// answered or asked for (from each room's state), and the upload inbox. All read server-side from private Blob.
import Link from 'next/link';
import { ConsoleShell } from '@/components/ConsoleShell';
import { Panel, Chip, Bar, Empty } from '@/components/ui';
import { requireStaff } from '@/lib/session';
import { roomsFor, loadManifest } from '@/lib/writers';
import { loadInbox, loadWriterState } from '@/components/writers/data';
import { pressCount, TIER_LABEL, KIND_LABEL, shortSha } from '@/components/writers/shared';

export const metadata = { title: 'Writers', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const REQUEST_LABEL: Record<string, string> = {
  request_bible: 'Character Bible',
  request_teaser: 'Teaser',
  foley_all: 'Room sound, every scene',
  listening_room: 'Listening room',
};

const MONO = { fontFamily: 'var(--mono)' } as const;
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export default async function WritersConsole() {
  const v = await requireStaff();
  const ids = await roomsFor(v);
  const [rooms, inbox] = await Promise.all([
    Promise.all(ids.map(async (id) => {
      const [m, s] = await Promise.all([loadManifest(id), loadWriterState(id)]);
      return { id, m, s };
    })),
    loadInbox(),
  ]);

  const answers = rooms.flatMap(({ id, m, s }) =>
    m && s ? m.corrections.filter((c) => c.writer_to_confirm && s.corrections[c.line]).map((c) => ({ id, title: m.title, c, a: s.corrections[c.line] })) : [],
  );
  const requests = rooms.flatMap(({ id, m, s }) => (m && s ? Object.entries(s.requests).map(([item, r]) => ({ id, title: m.title, item, at: r.at })) : []));

  return (
    <ConsoleShell title="Writers" crumbs={[{ href: '/console', label: 'Console' }, { label: 'Writers' }]} actions={<Link href="/writers" className="btn small">Open the writer view</Link>}>
      <div style={{ display: 'grid', gap: 16 }}>
        <Panel title="Rooms" sub="Every Writer's Room on the access list. Writers see only their own; the team sees the whole press.">
          {rooms.length ? (
            <div className="table-wrap">
              <table className="t">
                <thead><tr><th scope="col">Script</th><th scope="col">Tier</th><th scope="col">Printing Press</th><th scope="col">Writer to confirm</th><th scope="col">Requests</th><th scope="col">Received</th></tr></thead>
                <tbody>
                  {rooms.map(({ id, m, s }) => {
                    if (!m) {
                      return (
                        <tr key={id}>
                          <th scope="row" style={{ textAlign: 'left' }}><span style={MONO}>{id}</span></th>
                          <td colSpan={5}><Chip kind="pending">No manifest yet</Chip> <span className="muted">On the access list, but no room package has been published.</span></td>
                        </tr>
                      );
                    }
                    const p = pressCount(m);
                    const toConfirm = m.corrections.filter((c) => c.writer_to_confirm);
                    const open = s ? toConfirm.filter((c) => !s.corrections[c.line]).length : null;
                    const reqs = s ? Object.keys(s.requests) : null;
                    return (
                      <tr key={id}>
                        <th scope="row" style={{ textAlign: 'left' }}>
                          <Link href={`/writers/${id}`}>{m.title}</Link>
                          <div className="muted" style={{ fontSize: 12, fontWeight: 400 }}>{KIND_LABEL[m.kind] ?? m.kind} · {m.pages} pages · <span style={MONO}>{id}</span></div>
                        </th>
                        <td><Chip kind="info">{TIER_LABEL[m.tier]}</Chip></td>
                        <td style={{ minWidth: 160 }}>
                          {p.total ? (
                            <div style={{ display: 'grid', gap: 6 }}>
                              <span className="num">{p.done} of {p.total} plates</span>
                              <Bar value={p.done} total={p.total} done={p.done === p.total} />
                              {p.next ? <span className="muted" style={{ fontSize: 12 }}>Next: {p.next.label}</span> : null}
                            </div>
                          ) : <span className="muted">No plates listed</span>}
                        </td>
                        <td>
                          {!toConfirm.length ? <span className="muted">None</span>
                            : open === null ? <span className="muted">{toConfirm.length} flagged · state unavailable</span>
                            : open ? <Chip kind="pending">{open} of {toConfirm.length} waiting</Chip>
                            : <Chip kind="done">All {toConfirm.length} answered</Chip>}
                        </td>
                        <td>{reqs === null ? <span className="muted">State unavailable</span> : reqs.length ? reqs.map((r) => REQUEST_LABEL[r] ?? r).join(', ') : <span className="muted">None</span>}</td>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>{m.received_et}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No rooms yet">Rooms appear here once writers/access.json lists them.</Empty>
          )}
        </Panel>

        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))' }}>
          <Panel title="Writer answers on flagged fixes" sub="Lines the writer was asked to confirm. A change means the read needs that line re-voiced.">
            {answers.length ? (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
                {answers.map(({ id, title, c, a }) => (
                  <li key={`${id}-${c.line}`} style={{ display: 'grid', gap: 4, paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>
                    <div className="row" style={{ gap: 8 }}>
                      {a.decision === 'change' ? <Chip kind="pending">Change</Chip> : <Chip kind="done">Looks right</Chip>}
                      <b>{title}</b><span className="muted" style={{ ...MONO, fontSize: 12 }}>line {c.line} · scene {c.scene}</span>
                    </div>
                    <span className="soft" style={{ fontSize: 13 }}>Script: {c.script}</span>
                    <span style={{ fontSize: 13 }}>Read as: {c.read_as}</span>
                    {a.note ? <span style={{ fontSize: 13 }}>Writer&rsquo;s note: &ldquo;{a.note}&rdquo;</span> : null}
                  </li>
                ))}
              </ul>
            ) : <Empty title="No answers yet">When a writer confirms or changes a flagged line, it shows here.</Empty>}
          </Panel>

          <Panel title="Writer requests" sub="Asked for from the Copilot panel in the room.">
            {requests.length ? (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                {requests.map((r) => (
                  <li key={`${r.id}-${r.item}`} className="row" style={{ gap: 8 }}>
                    <Chip kind="new">{REQUEST_LABEL[r.item] ?? r.item}</Chip>
                    <Link href={`/writers/${r.id}`}>{r.title}</Link>
                    {r.at ? <span className="muted" style={{ fontSize: 12 }}>{r.at}</span> : null}
                  </li>
                ))}
              </ul>
            ) : <Empty title="No requests yet" />}
          </Panel>
        </div>

        <Panel title="Upload inbox" sub="New scripts as received. Each is queued for the worker that builds the room.">
          {inbox === null ? (
            <div className="notice err" role="alert">The upload inbox couldn&rsquo;t be read right now.</div>
          ) : inbox.length ? (
            <div className="table-wrap">
              <table className="t">
                <thead><tr><th scope="col">Title</th><th scope="col">Writer</th><th scope="col">File</th><th scope="col">Received (ET)</th><th scope="col">SHA-256</th><th scope="col">Status</th></tr></thead>
                <tbody>
                  {inbox.map((r) => (
                    <tr key={r.uploadId}>
                      <th scope="row" style={{ textAlign: 'left' }}>{r.title}<div className="muted" style={{ ...MONO, fontSize: 11, fontWeight: 400 }}>{r.uploadId}</div></th>
                      <td>{r.email ? <a href={`mailto:${r.email}`}>{r.email}</a> : <span className="muted">Not recorded</span>}</td>
                      <td>{r.original_filename}{Number.isFinite(r.bytes) ? <span className="muted"> · {size(r.bytes)}</span> : null}</td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}>{r.received_et}</td>
                      <td title={r.sha256} style={{ ...MONO, fontSize: 12 }}>{shortSha(r.sha256)}</td>
                      <td><Chip kind={r.status}>{String(r.status).replace(/_/g, ' ')}</Chip></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty title="Inbox is empty">Uploads from /writers/upload land here with their receipt.</Empty>}
        </Panel>
      </div>
    </ConsoleShell>
  );
}
