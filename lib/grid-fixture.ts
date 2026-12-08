// Project Grid (GEN-PROJECT-GRID-016 P0-B): a SYNTHETIC, client-neutral registry that follows PROJECT_TEMPLATE v1.0.
// Every account, project, person-role, count, byte and cent below is invented for the cockpit. Nothing here maps to a
// real client, folder, Drive id, bucket, provider or invoice. No DB, no Blob, no uploads, no payments: pure data.
// The Project Tree is a permission-filtered virtual projection; `legacy` names the existing project-root folder alias
// the node would resolve to (00_source, 05_review ...), never a real path.

export type GridRole = 'staff' | 'reviewer' | 'billing';
export type GrantRole = 'owner' | 'reviewer' | 'billing' | 'contributor';
export type GridView = 'project' | 'review' | 'invoice' | 'milestones' | 'resources' | 'list';

export const GRID_AS_OF = '2026-12-08T15:00:00Z';   // fixed clock: freshness is computed against this, never Date.now()
export const GRID_TEMPLATE_VERSION = '1.0';
export const GRID_LABEL = 'Project Grid · synthetic fixture · no client data · invoices are drafts';

export const ROLE_COPY: Record<GridRole, string> = { staff: 'Staff', reviewer: 'Client reviewer', billing: 'Billing' };
/** Which "View as" role a project grant projects to. Contributors are staff-side (specifically granted). */
export const GRANT_VIEW: Record<GrantRole, GridRole> = { owner: 'staff', contributor: 'staff', reviewer: 'reviewer', billing: 'billing' };

export type GridNode = {
  id: string; label: string; legacy?: string; virtual?: boolean;
  /** human-readable visibility rule, as written in PROJECT_TEMPLATE */
  visibility: string;
  /** machine-readable visibility: the tree is filtered on this field, never on ids */
  visibleTo: GridRole[];
  files: number; versions: number; bytes: number; fresh: string;
  permission: string; view: GridView; children?: GridNode[];
};

export type Milestone = { id: string; label: string; due: string; status: 'done' | 'active' | 'planned'; amount_cents: number };
export type ReviewNote = { id: string; tc: string; at: string; by: string; text: string; internal?: boolean };
export type ReviewVersion = { id: string; label: string; version: string; duration: string; posted: string; status: 'approved' | 'in review' | 'changes requested'; notes: ReviewNote[] };
export type InvoiceLine = { label: string; qty: number; unit_cents: number };
export type DraftInvoice = {
  number: string; status: 'draft'; watermark: 'DRAFT · not issued'; currency: 'USD'; bill_to: string; period: string;
  lines: InvoiceLine[]; deposit_applied_cents: number; tax_cents: number;
  /** staff ledger only: hidden from billing, reviewer and presentation */
  internal: { direct_cost_cents: number; contingency_cents: number; note: string };
};
export type TeamGrant = { who: string; org: string; role: GrantRole; scope: string; granted: string; revocable: true };
export type ResourceEnvelope = {
  mode: 'plan_only'; max_projects_target: number; local_subagent_limit_reported: number; max_cloud_workers: null;
  project_spend_cap: null; enterprise_spend_cap: null; max_volume_gb: null; allowed_regions: string[]; expiry: null;
  warn_fraction: number; plan_fraction: number; headroom_fraction: number; default_warm_workers: number; destructive_actions: string;
  /** synthetic planning inputs (bytes); no provider, rate or volume exists */
  demand: { stored: number; reserved_inputs: number; peak_working: number; forecast_incoming: number; model_cache: number };
};
export type Activity = { at: string; who: string; what: string; node: string; visibleTo: GridRole[]; decision?: boolean };
export type GridProject = {
  id: string; slug: string; name: string; kind: string; stage: 'intake' | 'development' | 'production' | 'review' | 'delivery';
  identity: { tenant_id: string; client_id: string; project_id: string; template_version: string; owner_id: string; cost_center_id: string; membership_policy: string; aliases: string[] };
  milestones: Milestone[]; reviews: ReviewVersion[]; invoice: DraftInvoice; team: TeamGrant[]; envelope: ResourceEnvelope;
  activity: Activity[]; tree: GridNode[];
};
export type GridAccount = { id: string; name: string; type: 'internal' | 'client' | 'agency'; tenant_id: string; note: string; projects: GridProject[] };

// ---------------------------------------------------------------- helpers (integer math, no locale, no clock)
const MB = 1_000_000, GB = 1_000_000_000;
const ago = (h: number) => new Date(Date.parse(GRID_AS_OF) - Math.round(h * 3600_000)).toISOString();
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const S: GridRole[] = ['staff'], SR: GridRole[] = ['staff', 'reviewer'], SB: GridRole[] = ['staff', 'billing'];

const PERMISSION = (v: GridRole[]) =>
  v.length === 1 ? 'Staff only · locked to clients' :
  v.includes('reviewer') && v.includes('billing') ? 'Staff, project reviewers and billing contacts' :
  v.includes('reviewer') ? 'Staff + project reviewers (approved versions only)' : 'Staff + billing contacts (no raw assets)';

type Leaf = [label: string, vis: GridRole[], files: number, versions: number, mb: number, hoursAgo: number, view?: GridView];
function section(pid: string, id: string, label: string, opts: { legacy?: string; virtual?: boolean; visibility: string; visibleTo: GridRole[]; view?: GridView }, leaves: Leaf[], self?: [files: number, versions: number, mb: number, hoursAgo: number]): GridNode {
  const children = leaves.map(([l, vis, files, versions, mb, h, view]): GridNode => ({
    id: `${pid}.${id}.${l.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`, label: l, visibility: opts.visibility,
    visibleTo: vis, files, versions, bytes: mb * MB, fresh: ago(h), permission: PERMISSION(vis), view: view ?? 'list',
  }));
  const [f, v, mb, h] = self ?? [0, 0, 0, Math.min(...leaves.map((x) => x[5]))];
  return { id: `${pid}.${id}`, label, legacy: opts.legacy, virtual: opts.virtual, visibility: opts.visibility, visibleTo: opts.visibleTo,
    files: f, versions: v, bytes: mb * MB, fresh: ago(h), permission: PERMISSION(opts.visibleTo), view: opts.view ?? 'list', children: children.length ? children : undefined };
}

/** Governance nodes every project shares (PROJECT_TEMPLATE tree). `k` scales the synthetic counts per project. */
function governance(pid: string, k: number, opts: { film: boolean; workstreams?: GridNode[] }): GridNode[] {
  const r = (n: number) => Math.max(1, Math.round(n * k));
  const nodes: GridNode[] = [
    section(pid, 'commission', 'Commission & Scope', { virtual: true, visibility: 'authorized contract parties', visibleTo: SB }, [
      ['Brief', S, 3, 4, 2, 70], ['Quote & SOW', SB, 2, 3, 1, 96], ['Milestones', SB, 1, 5, 0, 20, 'milestones'],
      ['Rights & consent', S, r(4), r(4), 3, 140], ['Change orders', SB, 1, 1, 0, 52],
    ]),
    section(pid, 'source', 'Source Vault', { legacy: '00_source', visibility: 'staff and specifically granted contributors', visibleTo: S }, [
      ['Client intake', S, r(42), r(42), r(18_400), 30], ['Originals immutable', S, r(120), r(120), r(212_000), 160],
      ['Scripts & reference', S, r(16), r(31), r(140), 44], ['Media manifest', S, 1, r(9), 1, 30], ['Proxy mapping', S, 1, r(6), 1, 31],
    ]),
  ];
  if (opts.film) nodes.push(
    section(pid, 'direction', 'Creative Blueprint', { legacy: '01_direction', visibility: 'staff; explicit approved projection', visibleTo: S }, [
      ['Narrative & character', S, r(9), r(22), r(60), 26], ['Storyboards', S, r(64), r(90), r(2_300), 12], ['Score map', S, r(3), r(8), r(14), 50],
      ['Stage plans', S, r(5), r(7), r(40), 75], ['Production orders', S, r(12), r(12), 1, 6],
    ]),
  );
  nodes.push(
    section(pid, 'resources', 'Data Center & Resources', { legacy: '00_datacenter', visibility: 'staff only', visibleTo: S, view: 'resources' }, [
      ['Worker assignments', S, 0, 0, 0, 8, 'resources'], ['Volumes', S, 0, 0, 0, 8, 'resources'], ['Tool pins', S, r(4), r(4), 0, 90],
      ['Capacity policy', S, 1, 1, 0, 8, 'resources'], ['Reservations', S, 0, 0, 0, 8, 'resources'],
    ]),
  );
  if (opts.film) nodes.push(
    section(pid, 'workbench', 'Production Workbench', { visibility: 'staff only', visibleTo: S }, [
      ['Editorial', S, r(38), r(71), r(46_000), 4], ['Sound', S, r(22), r(40), r(8_800), 9], ['Motion', S, r(30), r(55), r(61_000), 3],
      ['Stage', S, r(6), r(9), r(900), 70], ['R&D', S, r(8), r(14), r(3_100), 120], ['Attempt staging', S, r(14), r(14), r(22_000), 2],
    ]),
  );
  if (opts.workstreams) nodes.push(...opts.workstreams);
  nodes.push(
    section(pid, 'receipts', 'Execution Receipts', { legacy: '02_receipts', visibility: 'staff only', visibleTo: S }, [], [r(26), r(26), 3, 5]),
    section(pid, 'evidence', 'Evidence & QC', { legacy: '03_evidence', visibility: 'staff only; approved excerpts via review', visibleTo: S }, [], [r(48), r(60), r(1_900), 7]),
    section(pid, 'notes', 'Internal Direction', { legacy: '04_notes', visibility: 'staff only', visibleTo: S }, [], [r(19), r(33), 2, 11]),
    section(pid, 'review', 'Collaboration Sandbox', { legacy: '05_review', visibility: 'project reviewers, approved asset versions only', visibleTo: SR, view: 'review' }, [
      ['Review versions', SR, r(6), r(6), r(4_800), 5, 'review'], ['Time-pinned feedback', SR, 1, r(17), 0, 3, 'review'],
      ['Approvals', SR, r(3), r(3), 0, 27], ['Living Project Book', SR, 1, r(8), r(35), 22],
    ]),
    section(pid, 'delivery', 'Delivery & Archive', { legacy: '06_delivery', visibility: 'explicit release grants (none granted in fixture)', visibleTo: S }, [
      ['Accepted masters', S, 0, 0, 0, 400], ['Manifest', S, 1, 1, 0, 400], ['Download receipts', S, 0, 0, 0, 400], ['Retention', S, 1, 1, 0, 400],
    ]),
    section(pid, 'billing', 'Commercial & Billing', { virtual: true, visibility: 'billing roles, separate staff cost ledger', visibleTo: SB, view: 'invoice' }, [
      ['Agreed milestones', SB, 1, 2, 0, 20, 'milestones'], ['Invoice drafts', SB, 1, 1, 0, 2, 'invoice'], ['Issued invoices', SB, 0, 0, 0, 400],
      ['Payments', SB, 0, 0, 0, 400], ['Credits & change orders', SB, 0, 0, 0, 400],
    ]),
  );
  return nodes;
}

const ENVELOPE = (stored: number, peak: number): ResourceEnvelope => ({
  mode: 'plan_only', max_projects_target: 4, local_subagent_limit_reported: 2, max_cloud_workers: null, project_spend_cap: null,
  enterprise_spend_cap: null, max_volume_gb: null, allowed_regions: [], expiry: null, warn_fraction: 0.7, plan_fraction: 0.8,
  headroom_fraction: 0.2, default_warm_workers: 0, destructive_actions: 'explicit approval',
  demand: { stored: stored * GB, reserved_inputs: Math.round(stored * 0.1) * GB, peak_working: peak * GB, forecast_incoming: 12 * GB, model_cache: 38 * GB },
});

const TEAM = (client: string, reviewer: string, billing: string): TeamGrant[] => [
  { who: 'Producer (Genovus)', org: 'Genovus Studio', role: 'owner', scope: 'whole project', granted: ago(900), revocable: true },
  { who: 'Editor (Genovus)', org: 'Genovus Studio', role: 'contributor', scope: 'Source Vault, Workbench', granted: ago(700), revocable: true },
  { who: reviewer, org: client, role: 'reviewer', scope: 'Collaboration Sandbox · approved versions', granted: ago(500), revocable: true },
  { who: billing, org: client, role: 'billing', scope: 'Commercial & Billing · milestones', granted: ago(500), revocable: true },
];

const notes = (seed: string, rows: [tc: string, h: number, by: string, text: string, internal?: boolean][]): ReviewNote[] =>
  rows.map(([tc, h, by, text, internal], i) => ({ id: `${seed}-n${i + 1}`, tc, at: ago(h), by, text, internal }));

// ---------------------------------------------------------------- the registry
function project(p: Omit<GridProject, 'tree'> & { k: number; film: boolean; workstreams?: (pid: string) => GridNode[] }): GridProject {
  const { k, film, workstreams, ...rest } = p;
  return { ...rest, tree: governance(p.slug, k, { film, workstreams: workstreams?.(p.slug) }) };
}

export const GRID_ACCOUNTS: GridAccount[] = [
  {
    id: 'acct-genovus-studio', name: 'Genovus Studio', type: 'internal', tenant_id: uuid(0x100),
    note: 'Internal production account · invoices are internal chargeback drafts to a cost center',
    projects: [
      project({
        id: 'prj-lantern', slug: 'lantern', name: 'Lantern Row', kind: 'Animated series · pilot episode', stage: 'production', k: 1.2, film: true,
        identity: { tenant_id: uuid(0x100), client_id: uuid(0x101), project_id: uuid(0x111), template_version: GRID_TEMPLATE_VERSION, owner_id: 'staff:producer', cost_center_id: 'CC-INT-ANIM', membership_policy: 'explicit project grants', aliases: ['lantern-row', 'series-pilot'] },
        milestones: [
          { id: 'm1', label: 'Bible & animatic', due: '2026-11-20', status: 'done', amount_cents: 0 },
          { id: 'm2', label: 'Pilot layout & blocking', due: '2026-12-18', status: 'active', amount_cents: 0 },
          { id: 'm3', label: 'Pilot final & mix', due: '2027-01-29', status: 'planned', amount_cents: 0 },
        ],
        reviews: [
          { id: 'r1', label: 'Pilot animatic', version: 'v1.3', duration: '00:11:40:00', posted: ago(30), status: 'approved', notes: notes('lr1', [
            ['00:00:42:10', 29, 'Reviewer · showrunner', 'Hold the wide two beats longer before the title.'],
            ['00:04:05:02', 28, 'Reviewer · showrunner', 'Love the lantern reveal. Keep this timing.'],
          ]) },
          { id: 'r2', label: 'Act one blocking', version: 'v0.4', duration: '00:03:52:12', posted: ago(5), status: 'in review', notes: notes('lr2', [
            ['00:01:12:04', 4, 'Reviewer · showrunner', 'Eyeline drifts off the doorway here; match the animatic.'],
            ['00:02:30:00', 3, 'Staff · editor', 'Temp sound only; mix pass scheduled after lock.', true],
          ]) },
        ],
        invoice: { number: 'DRAFT-GS-0101', status: 'draft', watermark: 'DRAFT · not issued', currency: 'USD', bill_to: 'Cost center CC-INT-ANIM (internal chargeback)', period: '2026-12',
          lines: [{ label: 'Layout & blocking · pilot (milestone 2)', qty: 1, unit_cents: 640_000 }, { label: 'Storyboard revisions', qty: 12, unit_cents: 4_500 }],
          deposit_applied_cents: 0, tax_cents: 0, internal: { direct_cost_cents: 418_000, contingency_cents: 41_800, note: 'Estimate only · no provider charges reconciled' } },
        team: TEAM('Genovus Studio', 'Showrunner (internal)', 'Studio finance (internal)'),
        envelope: ENVELOPE(260, 180),
        activity: [
          { at: ago(3), who: 'Reviewer · showrunner', what: 'Left 1 time-pinned note on Act one blocking v0.4', node: 'lantern.review.time-pinned-feedback', visibleTo: SR },
          { at: ago(5), who: 'Editor (Genovus)', what: 'Posted Act one blocking v0.4 for review', node: 'lantern.review.review-versions', visibleTo: SR },
          { at: ago(6), who: 'Producer (Genovus)', what: 'Decision: hold lighting pass until blocking is approved', node: 'lantern.direction.production-orders', visibleTo: S, decision: true },
          { at: ago(8), who: 'Producer (Genovus)', what: 'Capacity plan refreshed (plan only, no lease)', node: 'lantern.resources', visibleTo: S },
          { at: ago(20), who: 'Studio finance (internal)', what: 'Milestone 2 chargeback draft prepared (not issued)', node: 'lantern.billing.invoice-drafts', visibleTo: SB },
        ],
      }),
      project({
        id: 'prj-signal', slug: 'signal', name: 'Studio Signal', kind: 'Podcast & social channel', stage: 'review', k: 0.35, film: true,
        identity: { tenant_id: uuid(0x100), client_id: uuid(0x101), project_id: uuid(0x112), template_version: GRID_TEMPLATE_VERSION, owner_id: 'staff:producer', cost_center_id: 'CC-INT-SOCIAL', membership_policy: 'explicit project grants', aliases: ['studio-signal'] },
        milestones: [
          { id: 'm1', label: 'Season format', due: '2026-11-10', status: 'done', amount_cents: 0 },
          { id: 'm2', label: 'Episodes 1-4 cut', due: '2026-12-12', status: 'active', amount_cents: 0 },
        ],
        reviews: [
          { id: 'r1', label: 'Episode 3 · full cut', version: 'v2.0', duration: '00:28:14:00', posted: ago(9), status: 'changes requested', notes: notes('ss1', [
            ['00:06:31:00', 8, 'Reviewer · channel lead', 'Trim the cold open tangent by ~20 s.'],
            ['00:19:02:15', 7, 'Reviewer · channel lead', 'Lower third misspells the guest title.'],
          ]) },
          { id: 'r2', label: 'Clip pack · vertical 9:16', version: 'v1.1', duration: '00:01:30:00', posted: ago(2), status: 'in review', notes: [] },
        ],
        invoice: { number: 'DRAFT-GS-0102', status: 'draft', watermark: 'DRAFT · not issued', currency: 'USD', bill_to: 'Cost center CC-INT-SOCIAL (internal chargeback)', period: '2026-12',
          lines: [{ label: 'Episode edit', qty: 4, unit_cents: 85_000 }, { label: 'Vertical clip pack', qty: 4, unit_cents: 22_500 }],
          deposit_applied_cents: 0, tax_cents: 0, internal: { direct_cost_cents: 251_000, contingency_cents: 25_100, note: 'Estimate only · no provider charges reconciled' } },
        team: TEAM('Genovus Studio', 'Channel lead (internal)', 'Studio finance (internal)'),
        envelope: ENVELOPE(40, 25),
        activity: [
          { at: ago(2), who: 'Editor (Genovus)', what: 'Posted Clip pack v1.1 for review', node: 'signal.review.review-versions', visibleTo: SR },
          { at: ago(7), who: 'Reviewer · channel lead', what: 'Requested changes on Episode 3 v2.0', node: 'signal.review.approvals', visibleTo: SR, decision: true },
          { at: ago(12), who: 'Producer (Genovus)', what: 'Pinned caption style tool version', node: 'signal.resources.tool-pins', visibleTo: S },
        ],
      }),
    ],
  },
  {
    id: 'acct-northwind', name: 'Northwind Pictures', type: 'client', tenant_id: uuid(0x200),
    note: 'Client account (fictional) · access to one title never implies access to another',
    projects: [
      project({
        id: 'prj-low-tide', slug: 'lowtide', name: 'Low Tide', kind: 'Feature film · finishing', stage: 'review', k: 1.6, film: true,
        identity: { tenant_id: uuid(0x200), client_id: uuid(0x201), project_id: uuid(0x211), template_version: GRID_TEMPLATE_VERSION, owner_id: 'staff:producer', cost_center_id: 'CC-NW-LOWTIDE', membership_policy: 'explicit project grants', aliases: ['low-tide', 'nw-feature-01'] },
        milestones: [
          { id: 'm1', label: 'Deposit & intake', due: '2026-10-15', status: 'done', amount_cents: 1_000_000 },
          { id: 'm2', label: 'Picture lock', due: '2026-12-11', status: 'active', amount_cents: 1_800_000 },
          { id: 'm3', label: 'Final mix & delivery', due: '2027-01-22', status: 'planned', amount_cents: 1_450_000 },
        ],
        reviews: [
          { id: 'r1', label: 'Reel 2 · fine cut', version: 'v3.2', duration: '00:19:48:06', posted: ago(26), status: 'approved', notes: notes('lt1', [
            ['01:02:14:08', 25, 'Reviewer · director', 'This is the one. Approved for reel 2.'],
          ]) },
          { id: 'r2', label: 'Reel 3 · fine cut', version: 'v2.1', duration: '00:21:05:18', posted: ago(5), status: 'in review', notes: notes('lt2', [
            ['02:03:40:12', 4, 'Reviewer · director', 'The cut to the pier lands a beat early; let her finish the line.'],
            ['02:11:02:00', 3, 'Reviewer · producer', 'Can we audition the alternate take here?'],
            ['02:15:30:20', 2, 'Staff · editor', 'Alt take is in Source Vault, needs conform before posting.', true],
          ]) },
        ],
        invoice: { number: 'DRAFT-NW-0002', status: 'draft', watermark: 'DRAFT · not issued', currency: 'USD', bill_to: 'Northwind Pictures (fictional) · accounts payable', period: '2026-12',
          lines: [{ label: 'Milestone 2 · picture lock', qty: 1, unit_cents: 1_800_000 }, { label: 'Change order CO-01 · extra review round', qty: 1, unit_cents: 175_000 }],
          deposit_applied_cents: 250_000, tax_cents: 0, internal: { direct_cost_cents: 1_212_500, contingency_cents: 121_250, note: 'Estimate only · no provider charges reconciled' } },
        team: TEAM('Northwind Pictures', 'Director (Northwind)', 'Accounts payable (Northwind)'),
        envelope: ENVELOPE(1_400, 620),
        activity: [
          { at: ago(2), who: 'Staff · editor', what: 'Internal note: alt take needs conform', node: 'lowtide.review.time-pinned-feedback', visibleTo: S },
          { at: ago(3), who: 'Reviewer · producer', what: 'Asked for the alternate take on Reel 3', node: 'lowtide.review.time-pinned-feedback', visibleTo: SR },
          { at: ago(5), who: 'Editor (Genovus)', what: 'Posted Reel 3 fine cut v2.1 for review', node: 'lowtide.review.review-versions', visibleTo: SR },
          { at: ago(14), who: 'Producer (Genovus)', what: 'Decision: change order CO-01 drafted for the extra review round', node: 'lowtide.commission.change-orders', visibleTo: SB, decision: true },
          { at: ago(18), who: 'Producer (Genovus)', what: 'Milestone 2 invoice drafted (not issued)', node: 'lowtide.billing.invoice-drafts', visibleTo: SB },
          { at: ago(26), who: 'Reviewer · director', what: 'Approved Reel 2 fine cut v3.2', node: 'lowtide.review.approvals', visibleTo: SR, decision: true },
        ],
      }),
      project({
        id: 'prj-paper-kites', slug: 'kites', name: 'Paper Kites', kind: 'Short film · development', stage: 'development', k: 0.5, film: true,
        identity: { tenant_id: uuid(0x200), client_id: uuid(0x201), project_id: uuid(0x212), template_version: GRID_TEMPLATE_VERSION, owner_id: 'staff:producer', cost_center_id: 'CC-NW-KITES', membership_policy: 'explicit project grants', aliases: ['paper-kites'] },
        milestones: [
          { id: 'm1', label: 'Treatment & look book', due: '2026-12-20', status: 'active', amount_cents: 400_000 },
          { id: 'm2', label: 'Animatic', due: '2027-02-05', status: 'planned', amount_cents: 650_000 },
        ],
        reviews: [
          { id: 'r1', label: 'Look book', version: 'v0.2', duration: 'still frames · 18', posted: ago(40), status: 'in review', notes: notes('pk1', [
            ['frame 07', 39, 'Reviewer · director', 'Warmer dusk palette, closer to frame 3.'],
          ]) },
        ],
        invoice: { number: 'DRAFT-NW-0003', status: 'draft', watermark: 'DRAFT · not issued', currency: 'USD', bill_to: 'Northwind Pictures (fictional) · accounts payable', period: '2026-12',
          lines: [{ label: 'Milestone 1 · treatment & look book', qty: 1, unit_cents: 400_000 }],
          deposit_applied_cents: 100_000, tax_cents: 0, internal: { direct_cost_cents: 236_000, contingency_cents: 23_600, note: 'Estimate only · no provider charges reconciled' } },
        team: TEAM('Northwind Pictures', 'Director (Northwind)', 'Accounts payable (Northwind)'),
        envelope: ENVELOPE(60, 30),
        activity: [
          { at: ago(39), who: 'Reviewer · director', what: 'Left 1 frame note on Look book v0.2', node: 'kites.review.time-pinned-feedback', visibleTo: SR },
          { at: ago(48), who: 'Producer (Genovus)', what: 'Milestone 1 invoice drafted (not issued)', node: 'kites.billing.invoice-drafts', visibleTo: SB },
        ],
      }),
    ],
  },
  {
    id: 'acct-harbor', name: 'Harbor Insurance Agency', type: 'agency', tenant_id: uuid(0x300),
    note: 'Agency variant (fictional) · Website, Social and Leads/Growth workstreams instead of film nodes',
    projects: [
      project({
        id: 'prj-harbor-growth', slug: 'harbor', name: 'Harbor Growth Program', kind: 'Agency retainer · website, social, leads', stage: 'production', k: 0.25, film: false,
        identity: { tenant_id: uuid(0x300), client_id: uuid(0x301), project_id: uuid(0x311), template_version: GRID_TEMPLATE_VERSION, owner_id: 'staff:producer', cost_center_id: 'CC-HB-GROWTH', membership_policy: 'explicit project grants', aliases: ['harbor-growth'] },
        milestones: [
          { id: 'm1', label: 'Site relaunch', due: '2026-11-30', status: 'done', amount_cents: 300_000 },
          { id: 'm2', label: 'December social calendar', due: '2026-12-31', status: 'active', amount_cents: 120_000 },
          { id: 'm3', label: 'Q1 lead campaign', due: '2027-03-31', status: 'planned', amount_cents: 240_000 },
        ],
        reviews: [
          { id: 'r1', label: 'Homepage hero video', version: 'v1.1', duration: '00:00:30:00', posted: ago(10), status: 'approved', notes: notes('hb1', [
            ['00:00:12:00', 9, 'Reviewer · agency owner', 'Approved. Swap the phone number card at the end.'],
          ]) },
          { id: 'r2', label: 'December posts · week 2', version: 'v1.0', duration: '6 posts', posted: ago(3), status: 'in review', notes: [] },
        ],
        invoice: { number: 'DRAFT-HB-0007', status: 'draft', watermark: 'DRAFT · not issued', currency: 'USD', bill_to: 'Harbor Insurance Agency (fictional)', period: '2026-12',
          lines: [{ label: 'Social calendar · December', qty: 1, unit_cents: 120_000 }, { label: 'Landing page variant', qty: 2, unit_cents: 35_000 }],
          deposit_applied_cents: 0, tax_cents: 0, internal: { direct_cost_cents: 112_000, contingency_cents: 11_200, note: 'Estimate only · no provider charges reconciled' } },
        team: TEAM('Harbor Insurance Agency', 'Agency owner (Harbor)', 'Office manager (Harbor)'),
        envelope: ENVELOPE(8, 4),
        activity: [
          { at: ago(3), who: 'Editor (Genovus)', what: 'Posted December posts week 2 for review', node: 'harbor.review.review-versions', visibleTo: SR },
          { at: ago(9), who: 'Reviewer · agency owner', what: 'Approved Homepage hero video v1.1', node: 'harbor.review.approvals', visibleTo: SR, decision: true },
          { at: ago(24), who: 'Producer (Genovus)', what: 'Lead report refreshed (synthetic)', node: 'harbor.growth.reporting', visibleTo: S },
          { at: ago(30), who: 'Producer (Genovus)', what: 'December social invoice drafted (not issued)', node: 'harbor.billing.invoice-drafts', visibleTo: SB },
        ],
        workstreams: (pid) => [
          section(pid, 'website', 'Website', { visibility: 'staff; approved previews via review', visibleTo: S }, [['Pages', S, 14, 40, 60, 30], ['Forms & tracking', S, 3, 6, 1, 70], ['SEO', S, 5, 9, 1, 100]]),
          section(pid, 'social', 'Social', { visibility: 'staff; approved posts via review', visibleTo: S }, [['Content calendar', S, 1, 12, 0, 3], ['Post drafts', S, 24, 31, 900, 3], ['Published log', S, 18, 18, 0, 26]]),
          section(pid, 'growth', 'Leads / Growth', { visibility: 'staff only', visibleTo: S }, [['Campaigns', S, 3, 5, 2, 50], ['Lead routing', S, 2, 4, 0, 80], ['Reporting', S, 4, 4, 3, 24]]),
        ],
      }),
    ],
  },
];

// ---------------------------------------------------------------- projections
export const canSee = (n: GridNode, role: GridRole) => n.visibleTo.includes(role);

/** Permission-filtered projection of a tree. Roll-ups are computed over what the role can see (no leakage via totals). */
export type ViewNode = Omit<GridNode, 'children'> & { children?: ViewNode[]; total: { files: number; versions: number; bytes: number; fresh: string } };
export function projectView(nodes: GridNode[], role: GridRole): ViewNode[] {
  return nodes.filter((n) => canSee(n, role)).map((n) => {
    const kids = n.children ? projectView(n.children, role) : undefined;
    const total = { files: n.files, versions: n.versions, bytes: n.bytes, fresh: n.fresh };
    for (const c of kids ?? []) { total.files += c.total.files; total.versions += c.total.versions; total.bytes += c.total.bytes; if (c.total.fresh > total.fresh) total.fresh = c.total.fresh; }
    return { ...n, children: kids?.length ? kids : undefined, total };
  });
}

export const invoiceTotals = (inv: DraftInvoice) => {
  const subtotal = inv.lines.reduce((s, l) => s + l.qty * l.unit_cents, 0);
  const due = subtotal + inv.tax_cents - inv.deposit_applied_cents;
  const internalCost = inv.internal.direct_cost_cents + inv.internal.contingency_cents;
  return { subtotal, due, internalCost, margin: subtotal - internalCost };
};

/** Integer cents -> "$12,345.67" without floats or locale. */
export function usd(cents: number): string {
  const neg = cents < 0, c = Math.abs(Math.trunc(cents));
  const whole = String(Math.trunc(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '−' : ''}$${whole}.${String(c % 100).padStart(2, '0')}`;
}
/** Decimal units (billing basis), bytes internal. */
export function bytes(b: number): string {
  if (b <= 0) return '0 B';
  if (b >= 1e12) return `${(b / 1e12).toFixed(2)} TB`;
  if (b >= GB) return `${(b / GB).toFixed(1)} GB`;
  if (b >= MB) return `${Math.round(b / MB)} MB`;
  return `${Math.round(b / 1000)} kB`;
}
export function freshness(iso: string): string {
  const m = Math.max(0, Math.round((Date.parse(GRID_AS_OF) - Date.parse(iso)) / 60_000));
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}
export const utc = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/** Plan-only capacity proposal (spec section 6): capacity >= demand / plan_fraction, rounded up to 10 GB. No rates, no provisioning. */
export function capacityPlan(e: ResourceEnvelope) {
  const d = e.demand;
  const demand = d.stored + d.reserved_inputs + d.peak_working + d.forecast_incoming;
  const step = 10 * GB;
  const proposed = Math.ceil(demand / e.plan_fraction / step) * step;
  return { demand, proposed, warnAt: Math.round(proposed * e.warn_fraction), planAt: Math.round(proposed * e.plan_fraction), modelCache: d.model_cache };
}
