// The Enterprise Brain (Agent Universe): the enterprise drawn as one mind. Seven departments are constellations inside
// a translucent Genovus egg, Helix is the core, and the synapses between departments are REAL handoffs: two
// consecutive ledger events on the same production that belong to different departments. Nothing animates that the
// ledger did not record; departments with no recent work stay dim. Pure functions only: the Brain room, Helix's brief
// and the drawers all read from here, so they always agree. Department ids match `dept()` in the private publisher
// (Projects/genovus-mission-control/publish.py), which tags every event and order for both the staff and the
// presentation snapshots.
import type { FeedItem, MissionState, MOrder, MProject } from '@/lib/mission';

export type DeptId = 'direction' | 'engineering' | 'rnd' | 'production' | 'datacenter' | 'quality' | 'delivery';
export type Dept = {
  id: DeptId; name: string; who: string; color: string; owns: string;
  /** where its work lives: an Enterprise room id, or an app route */
  room: string; roomLabel: string;
  /** what to ask Helix from this department's drawer */
  ask: string;
};

export const DEPARTMENTS: Dept[] = [
  { id: 'direction', name: 'Direction', who: 'Operator · creative director', color: '#F2B36B', owns: 'Direction, reviews and the decisions only a person makes.', room: 'mission', roomLabel: 'Mission Control', ask: 'What is waiting on direction right now, and what should I decide first?' },
  { id: 'engineering', name: 'Engineering', who: 'Claude Code workers', color: '#7FB8E0', owns: 'The platform itself: builds, integrations, releases and their evidence.', room: 'swis', roomLabel: 'Engineering Chamber', ask: 'What did Engineering ship, what is it building, and what is blocked?' },
  { id: 'rnd', name: 'R&D Lab', who: 'Sonic Forge · technique research', color: '#B89BE8', owns: 'New instruments and techniques before they become recipes.', room: 'sound', roomLabel: 'Sound Suite', ask: 'Where is R&D on the Sonic Forge work, and what is next?' },
  { id: 'production', name: 'Production', who: 'Cuts, beat maps, client builds', color: '#9FB3E8', owns: 'Turning direction into cuts, scores and client-ready versions.', room: 'motion', roomLabel: 'Motion Studio', ask: 'What is Production working on for each client, and what is late?' },
  { id: 'datacenter', name: 'Data Center', who: 'GPU room · Studio PC', color: '#8FD0C8', owns: 'Compute: GPU sessions, renders and their measured cost.', room: 'data', roomLabel: 'Data Center', ask: 'How is the Data Center running: sessions, failures, capacity and spend?' },
  { id: 'quality', name: 'Quality', who: 'Contract · Validation · Story agents', color: '#9BD99A', owns: 'Checks before anything ships: contracts, validation, story logic.', room: 'swis', roomLabel: 'Engineering Chamber', ask: 'What did Quality check, what failed its gate, and what needs a re-check?' },
  { id: 'delivery', name: 'Client Delivery', who: 'Client rooms · receipts', color: '#E6A0C4', owns: 'Versions published to clients and the receipts sent back to Direction.', room: 'client', roomLabel: 'Client Workspace', ask: 'What did clients receive recently, and who is waiting on us?' },
];
export const deptById = (id?: string | null) => DEPARTMENTS.find((d) => d.id === id);

const DAY = 86_400_000;
/** Infer a department for events from snapshots published before the publisher tagged them. */
export function deptOf(e: FeedItem & { dept?: string }): DeptId {
  if (e.dept && deptById(e.dept)) return e.dept as DeptId;
  const k = e.kind, a = e.agent ?? '';
  if (k === 'direction.received' || k === 'review.received') return 'direction';
  if (k === 'version.published' || k === 'receipt.sent') return 'delivery';
  if (k === 'gpu.session' || /^(GPU room|Studio PC|Data Center)/.test(a)) return 'datacenter';
  if (a.startsWith('Agent:')) return 'quality';
  return 'engineering';
}
export const orderDept = (o: MOrder & { dept?: string }): DeptId =>
  (deptById(o.dept)?.id) ?? (o.lane === 'rnd' ? 'rnd' : o.lane === 'production' || o.lane === 'planning' ? 'production' : 'engineering');

export type DeptState = 'active' | 'recent' | 'dormant';
export type DeptStat = {
  dept: Dept; state: DeptState; total: number; d1: number; d7: number; verified: number; lastAt: string | null; lastTitle: string | null;
  running: MOrder[]; queued: MOrder[]; completed: number; failed: number; successRate: number | null;
  agents: string[]; recent: FeedItem[]; inFrom: [DeptId, number][]; outTo: [DeptId, number][]; projects: [string, number][];
  gpuMinutes: number | null;
};
export type Link = { a: DeptId; b: DeptId; n: number; lastAt: string };
/** One handoff, in time order: what the Brain animates (live) or replays (history, labelled). */
export type Handoff = { from: DeptId; to: DeptId; at: string; seq: number; project: string; title: string };
export type ProjectNode = { p: MProject; weights: [DeptId, number][]; lastAt: string | null; open: number };
export type Brain = { stats: DeptStat[]; links: Link[]; handoffs: Handoff[]; projects: ProjectNode[]; size: number; generatedAt: string };

const GAP = 6 * 3600 * 1000; // two events further apart than this are not one handoff

export function computeBrain(m: MissionState, now = Date.now()): Brain {
  const feed = [...m.feed].sort((x, y) => (x.seq ?? 0) - (y.seq ?? 0) || Date.parse(x.at) - Date.parse(y.at));
  const handoffs: Handoff[] = [];
  const lastBy = new Map<string, { d: DeptId; t: number }>();
  for (const e of feed) {
    const d = deptOf(e), t = Date.parse(e.at);
    const prev = lastBy.get(e.project);
    if (prev && prev.d !== d && t - prev.t >= 0 && t - prev.t < GAP) handoffs.push({ from: prev.d, to: d, at: e.at, seq: e.seq ?? 0, project: e.project, title: e.title ?? e.text ?? e.kind });
    lastBy.set(e.project, { d, t });
  }
  const linkMap = new Map<string, Link>();
  for (const h of handoffs) {
    const [a, b] = [h.from, h.to].sort() as [DeptId, DeptId];
    const k = `${a}|${b}`;
    const l = linkMap.get(k) ?? { a, b, n: 0, lastAt: h.at };
    l.n++; if (h.at > l.lastAt) l.lastAt = h.at;
    linkMap.set(k, l);
  }
  const stats: DeptStat[] = DEPARTMENTS.map((dept) => {
    const evs = feed.filter((e) => deptOf(e) === dept.id);
    const last = evs[evs.length - 1];
    const os = m.orders.filter((o) => orderDept(o) === dept.id);
    const running = os.filter((o) => o.state === 'running');
    const completed = os.filter((o) => o.state === 'completed').length, failed = os.filter((o) => o.state === 'failed').length;
    const lastT = last ? Date.parse(last.at) : 0;
    const state: DeptState = running.length || now - lastT < 30 * 60_000 ? 'active' : now - lastT < DAY ? 'recent' : 'dormant';
    const tally = (xs: string[]) => [...xs.reduce((a, k) => a.set(k, (a.get(k) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
    return {
      dept, state, total: evs.length,
      d1: evs.filter((e) => now - Date.parse(e.at) < DAY).length, d7: evs.filter((e) => now - Date.parse(e.at) < 7 * DAY).length,
      verified: evs.filter((e) => e.level === 'verified').length, lastAt: last?.at ?? null, lastTitle: last ? last.title ?? last.text ?? last.kind : null,
      running, queued: os.filter((o) => o.state === 'queued'), completed, failed, successRate: completed + failed ? completed / (completed + failed) : null,
      agents: [...new Set(evs.map((e) => e.agent).filter((a): a is string => !!a))],
      recent: evs.slice(-8).reverse(),
      inFrom: tally(handoffs.filter((h) => h.to === dept.id).map((h) => h.from)) as [DeptId, number][],
      outTo: tally(handoffs.filter((h) => h.from === dept.id).map((h) => h.to)) as [DeptId, number][],
      projects: tally(evs.map((e) => e.project)),
      gpuMinutes: dept.id === 'datacenter' ? m.projects.reduce((a, p) => a + (p.gpu_minutes ?? 0), 0) : null,
    };
  });
  const projects: ProjectNode[] = m.projects.map((p) => {
    const evs = feed.filter((e) => e.project === p.slug);
    const w = new Map<DeptId, number>();
    for (const e of evs) w.set(deptOf(e), (w.get(deptOf(e)) ?? 0) + 1);
    return { p, weights: [...w].sort((a, b) => b[1] - a[1]), lastAt: evs[evs.length - 1]?.at ?? p.last_activity_at ?? null, open: m.orders.filter((o) => o.project === p.slug && o.state !== 'completed' && o.state !== 'cancelled' && o.state !== 'declined').length };
  });
  // The egg grows with the world: every agent identity and production that exists makes it a little larger.
  const agents = new Set(stats.flatMap((s) => s.agents));
  const size = DEPARTMENTS.length + projects.length + Math.max(agents.size, m.capacity.workers.length);
  return { stats, links: [...linkMap.values()], handoffs, projects, size, generatedAt: m.generated_at };
}

const ago = (iso: string | null, now = Date.now()) => {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 2 * 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
};

/** One department in one line of facts (Helix reads it from the screen and from his brief). */
export function deptFacts(s: DeptStat, now = Date.now()): string {
  return `${s.state}; ${s.d1} events in 24 h, ${s.d7} in 7 days; orders ${s.running.length} running, ${s.queued.length} queued, ${s.completed} completed, ${s.failed} failed; last: ${s.lastTitle ?? 'none'} (${ago(s.lastAt, now)})`;
}

/** The ENTERPRISE section of Helix's brief: departments, productions, orders and the blueprint, from the live snapshots. */
export function brainBriefLines(m: MissionState | null, swis: { generated_at: string; components: { id: string; name: string; state: string; why?: string }[]; decisions?: { title: string; why: string }[] } | null, now = Date.now()): string[] {
  if (!m) return ['GENOVUS ENTERPRISE (Mission Control, Agent Universe)', '- the live mission snapshot could not be read just now.'];
  const b = computeBrain(m, now);
  const age = Math.round((now - Date.parse(m.generated_at)) / 60000);
  const lines = [
    `GENOVUS ENTERPRISE (Mission Control + the Agent Universe brain; snapshot ${age} min old; rooms: /console/enterprise/<mission|swis|agents|sound|data|...>)`,
    `- Capacity: ${m.capacity.workers.map((w) => `${w.name} (${w.state}${w.current ? `, on ${w.current}` : ''})`).join('; ')}. ${m.capacity.parallel_note}`,
    '- Departments (the brain):',
    ...b.stats.map((s) => `  - ${s.dept.name} [${s.dept.who}]: ${deptFacts(s, now)}${s.running.length ? `; running: ${s.running.map((o) => `${o.order} ${o.title ?? ''}`).join(', ')}` : ''}`),
    `- Handoffs between departments (from the ledger): ${b.links.sort((x, y) => y.n - x.n).slice(0, 8).map((l) => `${deptById(l.a)!.name}-${deptById(l.b)!.name} ${l.n}`).join(', ') || 'none'}.`,
    '- Productions:',
    ...m.projects.map((p) => `  - ${p.title} (${p.client}; stage ${p.stage ?? 'n/a'}): ${p.milestones.filter((x) => x.status === 'evidence').length}/${p.milestones.length} milestones with evidence; ${p.versions} versions; last verified ${ago(p.last_verified_at, now)}${p.open_orders?.length ? `; open orders ${p.open_orders.join(', ')}` : ''}`),
    `- Orders (live work first): ${[...m.orders.filter((o) => o.state === 'running' || o.state === 'queued'), ...m.orders.filter((o) => o.state !== 'running' && o.state !== 'queued')].slice(0, 16).map((o) => {
      const a = o.attempts[o.attempts.length - 1];
      return `${o.order} [${o.state}${a?.worker ? `, ${a.worker}` : ''}${o.depends?.length ? `, after ${o.depends.join('+')}` : ''}] ${o.title ?? ''}${a?.note ? ` (latest: ${String(a.note).slice(0, 100)})` : ''}`;
    }).join('; ')}.`,
  ];
  const j = m.journal;
  if (j) {
    lines.push(`- WITH THE OPERATOR TODAY (the operator and Claude Code decide in chat; you are the operator's digital twin and must be step for step with it. When asked "where are we" or "catch me up", lead with what is waiting on the operator, then the running orders, then today's decisions):`);
    lines.push(`  - Waiting on the operator: ${j.open_asks.length ? j.open_asks.map((x) => `${x.title}${x.order ? ` [${x.order}]` : ''}`).join(' | ') : 'nothing'}.`);
    lines.push(...j.recent.slice(0, 12).map((x) => `  - ${x.kind === 'resolved' ? 'Resolved' : x.kind === 'note' ? 'Note' : 'Decided'} ${ago(x.at, now)}: ${x.title}${x.detail ? ` (${x.detail.slice(0, 120)})` : ''}`));
  }
  if (swis) {
    const not = swis.components.filter((c) => c.state !== 'operational');
    lines.push(`- Engineering Chamber (SWIS, checked ${ago(swis.generated_at, now)}): ${swis.components.length - not.length} of ${swis.components.length} parts operational. Not operational: ${not.map((c) => `${c.name} [${c.id}] ${c.state}${c.why ? ` (${c.why.slice(0, 80)})` : ''}`).join('; ') || 'none'}.`);
    lines.push(`- Decisions waiting on the operator: ${(swis.decisions ?? []).map((d) => `${d.title} (${d.why})`).join('; ') || 'none'}.`);
  }
  const drafts = m.orders.filter((o) => o.state === 'draft');
  if (drafts.length) lines.push(`- Draft orders waiting for the operator's approval: ${drafts.map((o) => `${o.order} (${o.project}) ${o.title ?? ''}${o.drafted_by ? `, drafted by ${o.drafted_by}` : ''}`).join('; ')}.`);
  const verdicts = m.feed.filter((f) => f.kind === 'version.verdict').slice(0, 4);
  if (verdicts.length) lines.push(`- Latest version verdicts: ${verdicts.map((f) => `${f.title ?? ''} (${ago(f.at, now)})`).join('; ')}.`);
  const needs = m.scoring?.needs ?? [];
  if (needs.length) lines.push(`- ${needs.length} item${needs.length > 1 ? 's' : ''} need${needs.length > 1 ? '' : 's'} your score: ${needs.map((x) => x.title).join('; ')}. They play in the Sound Suite (/console/enterprise/sound, "Needs scoring" at the top); blind letters stay sealed until the operator submits scores there. Never state a score or which letter is which: you do not know them.`);
  const sovi = m.bridge?.sovi ?? [];
  if (sovi.length) lines.push(`- From Sovi (director, non-authorizing) via the bridge, newest first: ${sovi.slice(0, 6).map((x) => `${x.created_et} ${x.kind}: ${x.summary || x.title}`.slice(0, 180)).join(' | ')}.`);
  const fs = m.steward;
  if (fs) lines.push(stewardBriefLine(fs, now));
  lines.push('- Delegation: you can open any Enterprise room and explain anything on it. You do not start work yourself: when asked to delegate, draft it with mc_draft_order (project, title, done-when, lane, budget); it stays a draft, never claimable, until the operator approves it (mc_approve_order). Never put an order in drafts (drafts are only messages to people). Claude Code picks up approved orders. To show the details of a department, open the page "Agent Universe · <name> department".');
  return lines;
}

const STEWARD_KIND: Record<string, string> = {
  stray_unfiled: 'production files sitting in Desktop/Downloads', unregistered_new: 'new files not in the registry', missing_path: 'missing paths',
  unversioned: 'deliverables without v#.#', disk_low: 'C: low on space', internal_in_client_share: 'internal files in client-shared Drive folders',
  drive_unverified: 'Drive folders not verified', registry_missing: 'productions without a registry entry',
};

/** Helix's one line for the File Steward. Counts and kinds only: never file names or paths (presentation-safe). */
export function stewardBriefLine(fs: { generated_at: string; attention: number; by_kind: Record<string, number>; c_free_gb: number | null }, now = Date.now()): string {
  const kinds = Object.entries(fs.by_kind ?? {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${STEWARD_KIND[k] ?? k.replace(/_/g, ' ')}`);
  const disk = fs.c_free_gb != null ? ` C: has ${fs.c_free_gb} GB free.` : '';
  return fs.attention
    ? `- File steward (checked ${ago(fs.generated_at, now)}, read-only): ${fs.attention} item${fs.attention > 1 ? 's' : ''} need${fs.attention > 1 ? '' : 's'} attention: ${kinds.join('; ')}.${disk} Fixes are proposals for the operator; nothing is moved, renamed, deleted or re-shared automatically. Don't read out file names or paths.`
    : `- File steward (checked ${ago(fs.generated_at, now)}, read-only): every production's files are in order.${disk}`;
}
