// Writer's Room, production view (staff): every room with its tier and Printing Press progress, what writers have
// answered or asked for (from each room's state), and the upload inbox. All read server-side from private Blob.
import Link from 'next/link';
import { ConsoleShell } from '@/components/ConsoleShell';
import { Panel, Chip, Bar, Empty } from '@/components/ui';
import { requireStaff } from '@/lib/session';
import { roomsFor, loadManifest, loadShares } from '@/lib/writers';
import { loadBibleStaff, loadInbox, loadWriterState } from '@/components/writers/data';
import { effectiveBuild } from '@/lib/writers-bible';
import { pressCount, TIER_LABEL, KIND_LABEL, shortSha } from '@/components/writers/shared';
import { formatET } from '@/lib/writers-handlers';
import { accountDeps, jobStatus } from '@/lib/writers-accounts-deps';
import { FORMAT_LABEL, STEP_LABEL, calibrationOn, isAgent, usedSlots, type Account, type Project } from '@/lib/writers-accounts';
import { MoveAccount, ReleaseProject, ReviewDecision, RevisionActions } from '@/components/writers/AccountActions';
import { revisionsOf, rollbackTarget } from '@/lib/writers-revisions';

/** Who reviewed it (agent vs staff), the verdict and the evidence, for the Review column. */
function ReviewCell({ p }: { p: Project }) {
  const r = p.release;
  if (!r) return <span className="muted">Not reviewed</span>;
  const who = r.releasedBy.replace(/^(agent|staff):/, '');
  return (
    <div style={{ display: 'grid', gap: 4, fontSize: 12 }}>
      <span className="row" style={{ gap: 6 }}>
        <Chip kind={isAgent(r.releasedBy) ? 'info' : 'new'}>{isAgent(r.releasedBy) ? 'Agent' : 'Staff'}</Chip>
        <span>verdict <b>{r.verdict}</b></span>
      </span>
      <span className="muted" style={{ fontFamily: 'var(--mono)' }}>{who}</span>
      {r.reviewRef ? <span className="muted" style={{ fontFamily: 'var(--mono)', wordBreak: 'break-all' }} title="Reviewer Agent report">{r.reviewRef}</span> : null}
      <span>{r.state === 'recommended' ? <Chip kind="pending">Recommended, waiting on staff</Chip> : r.state === 'held' ? <Chip kind="blocked">Held</Chip> : <Chip kind="done">Released</Chip>}</span>
      {r.decidedBy ? <span className="muted">{r.state === 'held' ? 'Held' : 'Approved'} by {r.decidedBy.replace(/^staff:/, '')}</span> : null}
    </div>
  );
}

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
  const [rooms, inbox, accounts] = await Promise.all([
    Promise.all(ids.map(async (id) => {
      const [m, s] = await Promise.all([loadManifest(id), loadWriterState(id)]);
      return { id, m, s };
    })),
    loadInbox(),
    accountDeps.listAccounts().then((l) => l.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))).catch(() => null as Account[] | null),
  ]);
  const jobs = new Map<string, string | null>();
  await Promise.all((accounts ?? []).flatMap((a) => a.projects).filter((p) => p.jobId && (!p.releasedAt || p.revisions?.staged))
    .map(async (p) => { jobs.set(p.jobId as string, await jobStatus(p.jobId as string).catch(() => null)); }));
  const now = Date.now();

  const answers = rooms.flatMap(({ id, m, s }) =>
    m && s ? m.corrections.filter((c) => c.writer_to_confirm && s.corrections[c.line]).map((c) => ({ id, title: m.title, c, a: s.corrections[c.line] })) : [],
  );
  const requests = rooms.flatMap(({ id, m, s }) => (m && s ? Object.entries(s.requests).map(([item, r]) => ({ id, title: m.title, item, at: r.at })) : []));
  const notes = rooms.flatMap(({ id, m, s }) => (m && s ? s.notes.map((n) => ({ id, title: m.title, n, scene: n.scene !== undefined ? m.scenes.find((x) => x.n === n.scene) : undefined })) : []))
    .sort((a, b) => b.n.at.localeCompare(a.n.at));
  const et = (at: string) => { const t = Date.parse(at); return Number.isFinite(t) ? formatET(t) : at; };

  // Character Bible (self-serve): every room on the access list plus every released account room
  const bibleIds = [...new Set([...ids, ...(accounts ?? []).flatMap((a) => a.projects).filter((p) => p.releasedAt && p.roomId).map((p) => p.roomId as string)])];
  const bibles = (await Promise.all(bibleIds.map(async (id) => {
    const [b, m] = await Promise.all([loadBibleStaff(id), rooms.find((r) => r.id === id)?.m ?? loadManifest(id)]);
    return b && m && (b.head.versions.length || b.head.build) ? { id, m, ...b } : null;
  }))).filter((x): x is NonNullable<typeof x> => !!x);
  // Room sharing: who each room is shared with, and every share / revoke / downloads change
  const shares = await loadShares().catch(() => null);
  const shareRooms = shares ? (await Promise.all(Object.entries(shares.rooms).filter(([, r]) => r.people.length || r.log.length).map(async ([id, r]) => {
    const m = rooms.find((x) => x.id === id)?.m ?? (await loadManifest(id));
    return { id, title: m?.title ?? id, r };
  }))) : [];
  const shareLog = shareRooms.flatMap(({ id, title, r }) => r.log.map((l) => ({ id, title, l }))).sort((a, b) => b.l.at.localeCompare(a.l.at)).slice(0, 200);
  const bibleEdits = bibles.flatMap(({ id, m, head }) => head.versions.filter((e) => e.kind === 'edit' || e.kind === 'answer' || e.kind === 'restore')
    .map((e) => ({ id, title: m.title, e, who: e.characterId ? m.characters.find((c) => c.id === e.characterId)?.name ?? e.characterId : null })))
    .sort((a, b) => b.e.at.localeCompare(a.e.at)).slice(0, 200);

  return (
    <ConsoleShell title="Writers" crumbs={[{ href: '/console', label: 'Console' }, { label: 'Writers' }]} actions={<><Link href="/console/writers/follow-ups" className="btn small">Work queue</Link> <Link href="/console/enterprise/writers" className="btn small primary">Open the Writer&rsquo;s Room (Enterprise)</Link> <Link href="/writers" className="btn small">Open the writer view</Link></>}>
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

          <Panel title="Writer notes" sub="Notes to the studio from the Copilot panel in the room, newest first.">
            {notes.length ? (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10, maxHeight: 560, overflowY: 'auto' }}>
                {notes.map(({ id, title, n, scene }) => (
                  <li key={`${id}-${n.id}`} style={{ display: 'grid', gap: 4, paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <Link href={`/writers/${id}`}><b>{title}</b></Link>
                      {n.scene !== undefined ? <span className="muted" style={{ ...MONO, fontSize: 12 }}>scene {n.scene}{scene?.title ? ` · ${scene.title}` : ''}</span> : null}
                      <span className="muted" style={{ fontSize: 12 }}>{et(n.at)}</span>
                    </div>
                    <span style={{ fontSize: 13, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{n.text}</span>
                    {n.by ? <span className="muted" style={{ ...MONO, fontSize: 11 }}>{n.by}</span> : null}
                  </li>
                ))}
              </ul>
            ) : <Empty title="No notes yet">When a writer saves a note in their room, it shows here.</Empty>}
          </Panel>
        </div>

        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))' }}>
          <Panel title="Character Bibles" sub="Built by writers on demand in their room (no approval step). Cost is staff-only. When a writer changes their bible after the last performance, stage a re-perform: run the direction + fix for that room.">
            {bibles.length ? (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
                {bibles.map(({ id, m, head, usage }) => {
                  const b = effectiveBuild(head, now);
                  const cur = head.versions.find((x) => x.v === head.current);
                  const stale = head.performanceStale && (!m.revision?.at || !head.staleSince || m.revision.at < head.staleSince);
                  const usd = (usage?.builds ?? []).reduce((a, x) => a + (x.usd_est || 0), 0);
                  return (
                    <li key={id} style={{ display: 'grid', gap: 4, paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <Link href={`/writers/${id}#wr-bible`}><b>{m.title}</b></Link>
                        {cur ? <Chip kind="info">v{cur.label}</Chip> : null}
                        {b ? <Chip kind={b.state === 'done' ? 'done' : b.state === 'failed' ? 'blocked' : 'pending'}>{b.state === 'building' ? `Building · ${b.progress.stage}` : b.state === 'failed' ? 'Last build failed' : 'Built'}</Chip> : null}
                        {stale ? <Chip kind="pending">Bible changed since last performance — stage re-perform</Chip> : null}
                      </div>
                      <span className="muted" style={{ fontSize: 12 }}>{head.versions.length} versions · {head.builds.length} builds recorded{usage?.builds?.length ? ` · $${usd.toFixed(2)} est. across ${usage.builds.length} builds` : ''}</span>
                      {b?.state === 'failed' && b.detail ? <span className="muted" style={{ ...MONO, fontSize: 11 }}>{b.detail}</span> : null}
                    </li>
                  );
                })}
              </ul>
            ) : <Empty title="No bibles yet">When a writer builds their Character Bible, it shows here.</Empty>}
          </Panel>

          <Panel title="Writer bible edits" sub="Every edit, answer and restore in a writer's Character Bible, newest first. Each is a version; nothing is overwritten.">
            {bibleEdits.length ? (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10, maxHeight: 560, overflowY: 'auto' }}>
                {bibleEdits.map(({ id, title, e, who }) => (
                  <li key={`${id}-${e.v}`} style={{ display: 'grid', gap: 4, paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <Chip kind={e.kind === 'answer' ? 'done' : e.kind === 'restore' ? 'pending' : 'new'}>{e.kind === 'answer' ? 'Answer' : e.kind === 'restore' ? `Restored v${e.from}` : 'Edit'}</Chip>
                      <Link href={`/writers/${id}#wr-bible`}><b>{title}</b></Link>
                      {who ? <span>{who}</span> : null}
                      {e.field && e.kind === 'edit' ? <span className="muted" style={{ ...MONO, fontSize: 12 }}>{e.field}</span> : null}
                      <span className="muted" style={{ fontSize: 12 }}>v{e.label} · {et(e.at)}</span>
                    </div>
                    {e.text ? <span style={{ fontSize: 13, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{e.text}</span> : null}
                    <span className="muted" style={{ ...MONO, fontSize: 11 }}>{e.by}</span>
                  </li>
                ))}
              </ul>
            ) : <Empty title="No bible edits yet" />}
          </Panel>
        </div>

        <Panel title="Room sharing" sub="Writers share their room with their team for review. Reviewers listen, read along, see the cast and the Character Bible, and leave notes; they cannot edit, build, choose or share. Every share, removal and downloads change is listed, newest first.">
          {shareRooms.length ? (
            <div style={{ display: 'grid', gap: 14 }}>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                {shareRooms.map(({ id, title, r }) => (
                  <li key={id} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <Link href={`/writers/${id}`}><b>{title}</b></Link>
                    <Chip kind={r.people.length ? 'done' : 'new'}>{r.people.length} reviewer{r.people.length === 1 ? '' : 's'}</Chip>
                    <span className="muted" style={{ fontSize: 12 }}>downloads {r.downloads ? 'on' : 'off'}</span>
                    {r.people.length ? <span className="muted" style={{ ...MONO, fontSize: 11 }}>{r.people.map((p) => p.email).join(', ')}</span> : null}
                  </li>
                ))}
              </ul>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6, maxHeight: 360, overflowY: 'auto' }}>
                {shareLog.map(({ id, title, l }, k) => (
                  <li key={`${id}-${k}`} className="row" style={{ gap: 8, flexWrap: 'wrap', fontSize: 13 }}>
                    <Chip kind={l.action === 'share' ? 'done' : l.action === 'revoke' ? 'blocked' : 'pending'}>{l.action === 'share' ? 'Shared' : l.action === 'revoke' ? 'Removed' : l.action === 'downloads_on' ? 'Downloads on' : 'Downloads off'}</Chip>
                    <b>{title}</b>
                    {l.email ? <span style={{ ...MONO, fontSize: 12 }}>{l.email}</span> : null}
                    <span className="muted" style={{ fontSize: 12 }}>by {l.by} · {et(l.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : <Empty title="No rooms shared yet">When a writer shares their room for review, it shows here.</Empty>}
        </Panel>

        <Panel title="Writer accounts" sub={`Self-serve writers (Tier 1 = 3 submissions). A room stays hidden from the writer until it is released. Reviewer Agent calibration is ${calibrationOn(process.env.WRITERS_REVIEWER_CALIBRATION) ? 'ON: agent releases wait here for your Approve or Hold' : 'OFF: agent releases open rooms directly'}. Move re-points an account from a stand-in address to the writer's real email; every project is kept.`}>
          {accounts === null ? (
            <div className="notice err" role="alert">Writer accounts couldn&rsquo;t be read right now.</div>
          ) : accounts.length ? (
            <div style={{ display: 'grid', gap: 14 }}>
              {accounts.map((a) => (
                <div key={a.accountId} style={{ display: 'grid', gap: 10, paddingBottom: 14, borderBottom: '1px solid var(--line)' }}>
                  <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                    <b>{a.emails.join(', ')}</b>
                    <Chip kind="info">{a.plan === 'tier1' ? 'Tier 1' : a.plan}</Chip>
                    <span className="num">{usedSlots(a, now)} of {a.quota} used</span>
                    {a.upgradeRequestedAt ? <Chip kind="new">Upgrade requested</Chip> : null}
                    <span className="muted" style={{ ...MONO, fontSize: 11 }}>{a.accountId}</span>
                  </div>
                  {a.projects.length ? (
                    <div className="table-wrap">
                      <table className="t">
                        <thead><tr><th scope="col">Project</th><th scope="col">Status</th><th scope="col">Job</th><th scope="col">File</th><th scope="col">Review</th><th scope="col">Room</th></tr></thead>
                        <tbody>
                          {a.projects.map((p) => (
                            <tr key={p.projectId}>
                              <th scope="row" style={{ textAlign: 'left' }}>{p.title}<div className="muted" style={{ fontSize: 12, fontWeight: 400 }}>{FORMAT_LABEL[p.format]} · v{p.version} · <span style={MONO}>{p.projectId}</span></div></th>
                              <td>{p.status === 'uploading' ? <Chip kind="pending">Uploading</Chip> : <Chip kind={p.releasedAt ? 'done' : 'pending'}>{p.releasedAt ? 'Released' : STEP_LABEL[p.status]}</Chip>}</td>
                              <td>{p.jobId ? <span><span style={MONO}>{p.jobId}</span> {jobs.get(p.jobId) ? <span className="muted">· {jobs.get(p.jobId)}</span> : null}</span> : <span className="muted">None</span>}</td>
                              <td>{p.source.name}{p.source.bytes ? <span className="muted"> · {size(p.source.bytes)}</span> : null}{p.source.sha256 ? <div title={p.source.sha256} style={{ ...MONO, fontSize: 11 }}>{shortSha(p.source.sha256)}</div> : null}</td>
                              <td style={{ minWidth: 180 }}><ReviewCell p={p} /></td>
                              <td>{p.releasedAt && p.roomId ? (
                                  <div style={{ display: 'grid', gap: 6 }}>
                                    <span><Link href={`/writers/${p.roomId}`} style={MONO}>{p.roomId}</Link> <span className="muted">· live {revisionsOf(p).live}</span></span>
                                    <RevisionActions accountId={a.accountId} projectId={p.projectId} roomId={p.roomId} live={revisionsOf(p).live}
                                      staged={revisionsOf(p).staged ? { version: revisionsOf(p).staged!.version, summary: revisionsOf(p).staged!.summary } : null}
                                      rollbackTo={rollbackTarget(revisionsOf(p))} />
                                    {revisionsOf(p).history.length ? (
                                      <details style={{ fontSize: 12 }}><summary className="muted">History ({revisionsOf(p).history.length})</summary>
                                        <ul style={{ margin: '4px 0 0', paddingLeft: 16 }}>
                                          {[...revisionsOf(p).history].reverse().map((h, k) => (
                                            <li key={k}>{h.action} <b>{h.version}</b>{h.from ? <span className="muted"> from {h.from}</span> : null} · {et(h.at)} · <span style={MONO}>{h.by.replace(/^staff:/, '')}</span>{h.summary ? <div className="muted">{h.summary}</div> : null}</li>
                                          ))}
                                        </ul>
                                      </details>
                                    ) : null}
                                  </div>
                                )
                                : p.status === 'uploading' ? <span className="muted">Not received</span>
                                : p.release?.state === 'recommended' ? (
                                  <div style={{ display: 'grid', gap: 6 }}>
                                    <Link href={`/writers/${p.release.roomId}`} style={MONO}>Preview {p.release.roomId}</Link>
                                    <ReviewDecision accountId={a.accountId} projectId={p.projectId} />
                                  </div>
                                ) : <ReleaseProject accountId={a.accountId} projectId={p.projectId} roomId={p.roomId ?? p.release?.roomId ?? null} />}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : <span className="muted">No projects yet.</span>}
                  <MoveAccount accountId={a.accountId} emails={a.emails} />
                </div>
              ))}
            </div>
          ) : <Empty title="No writer accounts yet">Accounts appear when writers sign up at /writers/join.</Empty>}
        </Panel>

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
