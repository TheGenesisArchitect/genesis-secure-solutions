// Client Workspace (vision 13 v0.1 + vision 14 v0.2 board 6): ONE portfolio record per client account, read through two
// doors. Staff open "Client Workspace" in the Enterprise console and see each client's workspace exactly as the client
// sees it, plus a staff-only overlay (what is hidden, client-ready toggles, requests inbox, notes, last visit). Clients
// open "Creative Studio" (/creative-studio) and see only their own productions and only what staff marked client-ready.
//
// Pure functions only (no server, Blob or React imports): the API routes, the staff room, the client door, client Helix
// and the plain-Node security checks (scripts/test-client-workspace.mts) all run this same code. Runtime imports stay
// relative with a .ts extension so plain Node can run the tests; `@/` is used for types only.
//
// Rules this file enforces (each one has a test):
// - Visibility is fail-closed: an asset reaches a client only when a staff flag says client_ready. Internal work
//   (blind exam sets, studies, unreleased surprises) is marked internal and needs an ADMIN plus an explicit confirm.
// - A client is resolved from the signed-in session (tenant membership), never from a query parameter. Another
//   account's assets, hidden assets and unknown ids all answer 404 (existence is never revealed).
// - Clients never flag anything. Staff preview ("see what the client sees") is read-only unless fixture mode.
// - The client projection carries no costs, lint, hashes, Blob keys, journal, worker or Sovi text.
import type { MissionState } from '@/lib/mission';
import { linkHref, type Registry } from './production-registry.ts';
import { clientFiles, type ClientFile } from './asset-files.ts';

// ---------------------------------------------------------------- portfolio record (assembled server-side) ----

export type AssetKind = 'trailer' | 'cut' | 'take' | 'magazine' | 'delivery' | 'document' | 'score' | 'still';
export const KIND_LABEL: Record<AssetKind, string> = {
  trailer: 'Trailer', cut: 'Cut', take: 'Soundtrack take', magazine: 'Living Magazine', delivery: 'Delivery', document: 'Document', score: 'Score', still: 'Still',
};
export type MediaRef = { type: 'audio' | 'video' | 'image'; key: string; mime: string };
export type PortfolioAsset = {
  /** stable id: <production slug>:<kind>:<registry id>; flags are keyed by it, so a regenerated registry can't orphan
   *  or re-expose a flag */
  id: string; production: string; kind: AssetKind; label: string; version: string | null; status: string | null; detail: string | null;
  duration_s: number | null;
  /** private Blob object behind the player; NEVER sent to a client (the client gets /api/creative-studio/media?asset=<id>) */
  media: MediaRef | null;
  /** where it plays outside this app (an approved room); only sent when the asset is client-visible */
  link: { label: string; href: string } | null;
  /** internal work: exam blind sets, studies, unreleased surprises, packages not sent. Needs an admin + confirm. */
  internal: boolean; internal_why: string | null;
  /** the registry's staff-asserted default; a Client Workspace flag overrides it */
  default_ready: boolean;
  /** staff only */
  source: string; locations: { kind: string; label: string; path?: string; drive_id?: string }[]; delivered: { to: string; at?: string; files?: number }[];
  /** Drive files in folders already shared with the client (download links); emitted only while the asset is client-visible */
  client_files: ClientFile[];
};
export type Production = {
  slug: string; title: string; kind: string; stage: string | null; accent: string | null; summary: string | null;
  /** the client's own doors for this production (registry links marked client: true) */
  client_links: { label: string; href: string }[];
  tools: { id: string; label: string; href: string | null; use: string }[];
  assets: PortfolioAsset[];
};
export type Account = {
  key: string; name: string;
  /** the platform tenant whose members are this account's client members (existing tenants/memberships tables) */
  tenant_slug: string | null;
  productions: string[];
  drive: { label: string; id: string; client?: boolean }[];
  /** synthetic fixture account (render checks, presentation replica); never real client data */
  fixture?: boolean;
};
export type Portfolio = { generated_at: string; accounts: Account[]; productions: Record<string, Production>; source: 'registry' | 'fixture' | 'none' };

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const ASSET_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}:[a-z]{2,10}:[A-Za-z0-9._-]{1,60}$/;
const idPart = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60) || 'x';
export const assetId = (slug: string, kind: AssetKind, ver: string) => `${slug}:${kind}:${idPart(ver)}`;
export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'account';

/** Internal by name too (belt and braces): blind exam sets, A/B packages, studies, probes, tests, surprises. */
const INTERNAL_RE = /\b(blind|exam|study|studies|veil|probe|test|abx|surprise|internal|scratch|wip)\b/i;
export function internalWhy(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) { const m = t ? INTERNAL_RE.exec(t.replace(/[_.]/g, ' ')) : null; if (m) return `named “${m[1].toLowerCase()}”`; }
  return null;
}
const REG_KIND: Record<string, AssetKind> = { trailer: 'trailer', cut: 'cut', magazine: 'magazine', delivery: 'delivery', document: 'document', score: 'score', still: 'still' };

/** The portfolio record, built ONLY from the asset + tool registry (one source of truth with the asset workstation)
 *  plus the Mission snapshot for stage/kind. A production missing from the registry has no assets ("no record yet"). */
export function buildPortfolio(input: { registry: Registry | null; mission: Pick<MissionState, 'projects' | 'generated_at'> | null; now?: string }): Portfolio {
  const reg = input.registry;
  const proj = (slug: string) => input.mission?.projects.find((p) => p.slug === slug) ?? null;
  const productions: Record<string, Production> = {};
  for (const [slug, r] of Object.entries(reg?.productions ?? {})) {
    if (!SLUG_RE.test(slug)) continue;
    const mp = proj(slug);
    const assets: PortfolioAsset[] = [];
    for (const a of r.assets ?? []) {
      if (a.kind === 'soundtrack') {   // each take is its own asset (playable, flaggable one by one)
        for (const t of a.takes ?? []) {
          if (!/^[A-Z0-9]{3,8}$/.test(t.id)) continue;
          const why = a.internal ? a.internal_why ?? 'marked internal' : internalWhy(t.id, t.title, t.take);
          assets.push({ id: assetId(slug, 'take', t.id), production: slug, kind: 'take', label: [t.title, t.take].filter(Boolean).join(' · ') || t.id, version: t.take, status: a.status ?? null,
            detail: a.detail ?? null, duration_s: n(t.duration_s), media: t.audio ? { type: 'audio', key: `missioncontrol/sonicforge/audio/${t.id}.mp3`, mime: 'audio/mpeg' } : null,
            link: null, internal: !!why, internal_why: why, default_ready: false, source: `registry · ${a.id}`, locations: [], delivered: [], client_files: [] });
        }
        continue;
      }
      const kind = REG_KIND[a.kind] ?? 'document';
      const why = a.internal ? a.internal_why ?? 'marked internal' : internalWhy(a.id, a.title);
      const href = a.plays_in ? linkHref(a.plays_in) : null;
      assets.push({
        id: assetId(slug, kind, a.id), production: slug, kind, label: a.title, version: a.version ?? null, status: a.status ?? null, detail: a.detail ?? null, duration_s: null,
        media: a.media?.key ? { type: a.media.type, key: a.media.key, mime: a.media.mime ?? (a.media.type === 'audio' ? 'audio/mp4' : 'video/mp4') } : null,
        link: href ? { label: a.plays_in!.label, href } : null, internal: !!why, internal_why: why, default_ready: a.client_ready === true && !why,
        source: `registry${a.checked ? ` · ${a.checked}` : ''}`, locations: a.locations ?? [], delivered: a.delivered ?? [],
        client_files: why ? [] : clientFiles(r, a, true),
      });
    }
    productions[slug] = {
      slug, title: r.title || mp?.title || slug, kind: mp?.kind ?? '', stage: mp?.stage ?? null, accent: mp?.accent ?? null, summary: r.summary ?? null,
      client_links: (r.links ?? []).filter((l) => l.client).map((l) => ({ label: l.label, href: linkHref(l) })).filter((l): l is { label: string; href: string } => !!l.href),
      tools: (r.tools ?? []).map((t) => ({ id: t.id, label: t.label, href: t.href ? linkHref({ href: t.href }) : null, use: t.use ?? '' })),
      assets,
    };
  }
  const accounts: Account[] = (reg?.accounts ?? []).filter((a) => a.key && a.name).map((a) => ({
    key: slugify(a.key), name: a.name, tenant_slug: a.tenant_slug ?? null, drive: a.drive ?? [],
    productions: a.productions.filter((s) => SLUG_RE.test(s)),
  }));
  // a production in the snapshot but not yet in the registry still shows (staff side) as "no record yet"
  for (const a of accounts) for (const s of a.productions) if (!productions[s]) {
    const mp = proj(s);
    if (mp) productions[s] = { slug: s, title: mp.title, kind: mp.kind, stage: mp.stage, accent: mp.accent ?? null, summary: null, client_links: [], tools: [], assets: [] };
  }
  for (const a of accounts) a.productions = a.productions.filter((s) => productions[s]);
  return { generated_at: input.now ?? reg?.generated_at ?? input.mission?.generated_at ?? new Date(0).toISOString(), accounts, productions, source: reg ? 'registry' : 'none' };
}

// ---------------------------------------------------------------- per-account workspace state (private Blob) ----

export type Flag = { client_ready: boolean; scoring?: boolean; by: string; at: string; note?: string | null };
export type Who = { id: string; name: string };
export type Comment = { id: string; production: string; asset: string | null; at_s: number | null; text: string; by: Who; from: 'client' | 'staff'; at: string };
export type RequestStatus = 'draft' | 'acknowledged' | 'in_progress' | 'done' | 'declined';
export type ClientRequest = { id: string; production: string | null; asset: string | null; title: string; detail: string; by: Who; via: 'form' | 'helix'; status: RequestStatus; at: string; staff_note?: string | null };
export type Visit = { who: Who; at: string; path: string | null };
export type Score = { id: string; asset: string; by: Who; at: string; criteria: Record<string, number>; note: string };
export type Upload = { id: string; production: string | null; name: string; mime: string; bytes: number; key: string; by: Who; at: string; note: string };
export type HelixTurn = { who: string; role: 'user' | 'helix'; text: string; at: string };
export type WorkspaceState = {
  schema: 'clientworkspace.state/1'; account: string;
  flags: Record<string, Flag>; comments: Comment[]; requests: ClientRequest[]; visits: Visit[]; scores: Score[]; uploads: Upload[]; helix: HelixTurn[];
  /** when staff last read the inbox (unread = client comments/requests/uploads/scores after this) */
  staff_read_at: string | null;
};
export const emptyState = (account: string): WorkspaceState => ({ schema: 'clientworkspace.state/1', account, flags: {}, comments: [], requests: [], visits: [], scores: [], uploads: [], helix: [], staff_read_at: null });
/** Defensive read: anything malformed or belonging to another account becomes an empty state (fail closed). */
export function normalizeState(raw: unknown, account: string): WorkspaceState {
  const s = raw as Partial<WorkspaceState> | null;
  if (!s || s.schema !== 'clientworkspace.state/1' || s.account !== account) return emptyState(account);
  const arr = <T,>(x: unknown) => (Array.isArray(x) ? (x as T[]) : []);
  return { schema: s.schema, account, flags: s.flags && typeof s.flags === 'object' ? s.flags : {}, comments: arr(s.comments), requests: arr(s.requests), visits: arr(s.visits), scores: arr(s.scores), uploads: arr(s.uploads), helix: arr(s.helix), staff_read_at: s.staff_read_at ?? null };
}

// ---------------------------------------------------------------- the client projection (the one filter) ----

export type ClientAsset = { id: string; kind: AssetKind; kind_label: string; label: string; version: string | null; duration_s: number | null; status: string | null; detail: string | null; play: { type: MediaRef['type']; src: string } | null; link: { label: string; href: string } | null; files: ClientFile[]; scoring: boolean; my_score: Score | null };
export type ClientProduction = { slug: string; title: string; kind: string; stage: string | null; accent: string | null; summary: string | null; links: { label: string; href: string }[]; assets: ClientAsset[]; comments: Comment[]; requests: ClientRequest[] };
export type ClientView = { account: { slug: string; name: string }; productions: ClientProduction[]; uploads: Omit<Upload, 'key'>[]; requests: ClientRequest[]; generated_at: string };

const accountOf = (pf: Portfolio, key: string) => pf.accounts.find((a) => a.key === key) ?? null;
/** Every asset of the account (staff use), each with its flag. */
export function accountAssets(pf: Portfolio, key: string): PortfolioAsset[] {
  const a = accountOf(pf, key);
  return a ? a.productions.flatMap((s) => pf.productions[s]?.assets ?? []) : [];
}
/** Fail-closed visibility: a staff flag decides; without one, the registry's staff-asserted default (never for internal work). */
export const isClientVisible = (asset: PortfolioAsset, st: WorkspaceState) => { const f = st.flags[asset.id]; return f ? f.client_ready === true : asset.default_ready && !asset.internal; };

/** What the client may see: only their account, only client-ready assets, only client-safe fields. */
export function clientView(pf: Portfolio, key: string, st: WorkspaceState, me?: string): ClientView | null {
  const a = accountOf(pf, key);
  if (!a || st.account !== key) return null;
  const visibleIds = new Set<string>();
  const productions: ClientProduction[] = [];
  for (const slug of a.productions) {
    const p = pf.productions[slug];
    if (!p) continue;
    const assets = p.assets.filter((x) => isClientVisible(x, st)).map((x): ClientAsset => {
      visibleIds.add(x.id);
      const scoring = st.flags[x.id]?.scoring === true && !!x.media;
      return {
        id: x.id, kind: x.kind, kind_label: KIND_LABEL[x.kind], label: x.label, version: x.version, duration_s: x.duration_s, status: x.status, detail: x.detail,
        play: x.media ? { type: x.media.type, src: `/api/creative-studio/media?asset=${encodeURIComponent(x.id)}` } : null,
        link: x.link, files: x.client_files, scoring, my_score: scoring && me ? st.scores.find((s) => s.asset === x.id && s.by.id === me) ?? null : null,
      };
    });
    if (!assets.length) continue;   // a production with nothing released stays invisible (surprises stay surprises)
    productions.push({ slug, title: p.title, kind: p.kind, stage: p.stage, accent: p.accent, summary: p.summary, links: p.client_links, assets, comments: [], requests: [] });
  }
  const shown = new Set(productions.map((p) => p.slug));
  for (const p of productions) {
    p.comments = st.comments.filter((c) => c.production === p.slug && (c.asset === null || visibleIds.has(c.asset)));
    p.requests = st.requests.filter((r) => r.production === p.slug);
  }
  return {
    account: { slug: a.key, name: a.name }, productions, generated_at: pf.generated_at,
    uploads: st.uploads.filter((u) => u.production === null || shown.has(u.production)).map(({ key: _k, ...u }) => u),
    requests: st.requests.filter((r) => r.production === null || shown.has(r.production)),
  };
}

// ---------------------------------------------------------------- staff overlay ----

export type StaffAssetRow = PortfolioAsset & { flag: Flag | null; visible: boolean; comments: number; scores: Score[] };
export type StaffAccountView = {
  account: Account; client: ClientView;
  productions: { slug: string; title: string; kind: string; stage: string | null; summary: string | null; client_links: Production['client_links']; tools: Production['tools']; assets: StaffAssetRow[]; hidden: number; visible: number }[];
  inbox: { kind: 'comment' | 'request' | 'upload' | 'score'; at: string; who: string; production: string | null; text: string; id: string; unread: boolean }[];
  requests: ClientRequest[]; last_visit: Visit | null; visits: Visit[]; unread: number;
};
export type StaffAccountSummary = { key: string; name: string; tenant_slug: string | null; fixture: boolean; productions: number; assets: number; visible: number; unread: number; open_requests: number; last_visit: string | null };

export function unreadOf(st: WorkspaceState) {
  const t = st.staff_read_at ?? '';
  return st.comments.filter((c) => c.from === 'client' && c.at > t).length + st.requests.filter((r) => r.at > t).length + st.uploads.filter((u) => u.at > t).length + st.scores.filter((s) => s.at > t).length;
}
export function staffSummary(pf: Portfolio, key: string, st: WorkspaceState): StaffAccountSummary | null {
  const a = accountOf(pf, key);
  if (!a) return null;
  const assets = accountAssets(pf, key);
  return { key, name: a.name, tenant_slug: a.tenant_slug, fixture: !!a.fixture, productions: a.productions.length, assets: assets.length, visible: assets.filter((x) => isClientVisible(x, st)).length,
    unread: unreadOf(st), open_requests: st.requests.filter((r) => r.status === 'draft' || r.status === 'acknowledged' || r.status === 'in_progress').length, last_visit: st.visits[0]?.at ?? null };
}
export function staffView(pf: Portfolio, key: string, st: WorkspaceState): StaffAccountView | null {
  const a = accountOf(pf, key);
  const client = clientView(pf, key, st);
  if (!a || !client) return null;
  const t = st.staff_read_at ?? '';
  const productions = a.productions.map((slug) => pf.productions[slug]).filter(Boolean).map((p) => {
    const assets = p.assets.map((x): StaffAssetRow => ({ ...x, flag: st.flags[x.id] ?? null, visible: isClientVisible(x, st), comments: st.comments.filter((c) => c.asset === x.id).length, scores: st.scores.filter((s) => s.asset === x.id) }));
    return { slug: p.slug, title: p.title, kind: p.kind, stage: p.stage, summary: p.summary, client_links: p.client_links, tools: p.tools, assets, hidden: assets.filter((x) => !x.visible).length, visible: assets.filter((x) => x.visible).length };
  });
  const inbox: StaffAccountView['inbox'] = [
    ...st.comments.filter((c) => c.from === 'client').map((c) => ({ kind: 'comment' as const, at: c.at, who: c.by.name, production: c.production, text: `${c.at_s != null ? `${clock(c.at_s)} · ` : ''}${c.text}`, id: c.id, unread: c.at > t })),
    ...st.requests.map((r) => ({ kind: 'request' as const, at: r.at, who: r.by.name, production: r.production, text: `${r.title}${r.via === 'helix' ? ' (via Helix)' : ''}`, id: r.id, unread: r.at > t })),
    ...st.uploads.map((u) => ({ kind: 'upload' as const, at: u.at, who: u.by.name, production: u.production, text: `${u.name} · ${bytes(u.bytes)}`, id: u.id, unread: u.at > t })),
    ...st.scores.map((s) => ({ kind: 'score' as const, at: s.at, who: s.by.name, production: s.asset.split(':')[0], text: `Scored ${s.asset.split(':').slice(2).join(':')} · ${csiTotal(s)}/100`, id: s.id, unread: s.at > t })),
  ].sort((x, y) => y.at.localeCompare(x.at));
  return { account: a, client, productions, inbox, requests: st.requests, last_visit: st.visits[0] ?? null, visits: st.visits.slice(0, 10), unread: unreadOf(st) };
}

// ---------------------------------------------------------------- access ----

type ViewerLike = { userId: string; email?: string; staff: { role: string; name?: string } | null; memberships: { slug: string; name?: string }[] } | null;
export type ClientCtx = { account: Account; who: Who; canWrite: boolean; asStaff: boolean };

/** Accounts this person is a client member of: their tenant membership matches the account's tenant (session only). */
export const memberAccounts = (v: ViewerLike, pf: Portfolio) => (v ? pf.accounts.filter((a) => a.tenant_slug && v.memberships.some((m) => m.slug === a.tenant_slug)) : []);

/**
 * Resolve the client door for this request. A client member gets their own account (a `want` key may only choose among
 * their OWN accounts). Staff may preview any account read-only ("see what the client sees"); in fixture mode (synthetic
 * accounts, never production) staff may also act in a fixture account so the render check can exercise every action.
 */
export function resolveClient(v: ViewerLike, pf: Portfolio, opts: { want?: string | null; fixtureMode?: boolean } = {}): ClientCtx | null {
  if (!v) return null;
  const mine = memberAccounts(v, pf);
  const who: Who = { id: v.userId, name: v.staff?.name || v.email?.split('@')[0] || 'Client' };
  const pick = opts.want ? mine.find((a) => a.key === opts.want) : mine[0];
  if (pick) return { account: pick, who, canWrite: true, asStaff: false };
  if (v.staff && opts.want) {
    const a = pf.accounts.find((x) => x.key === opts.want);
    if (!a) return null;
    return { account: a, who, canWrite: !!(opts.fixtureMode && a.fixture), asStaff: true };
  }
  return null;
}

/** Staff roles that may mark assets client-ready. Internal work needs an admin and an explicit confirm. */
export function canFlag(v: ViewerLike, asset: PortfolioAsset, confirmInternal: boolean): { ok: true } | { ok: false; status: number; error: string } {
  if (!v?.staff) return { ok: false, status: 403, error: 'Only Genovus staff can change what a client sees.' };
  if (!['admin', 'account_lead'].includes(v.staff.role)) return { ok: false, status: 403, error: 'Only an admin or account lead can change what a client sees.' };
  if (asset.internal && v.staff.role !== 'admin') return { ok: false, status: 403, error: 'Internal work (blind sets, studies, surprises) can only be released by an admin.' };
  if (asset.internal && !confirmInternal) return { ok: false, status: 409, error: `This is internal work (${asset.internal_why ?? 'marked internal'}). Confirm to release it to the client.` };
  return { ok: true };
}

// ---------------------------------------------------------------- client actions (pure: state in, state out) ----

export type Result = { status: number; body: Record<string, unknown>; state?: WorkspaceState };
const nf: Result = { status: 404, body: { error: 'Not found.' } };
const clean = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
const uid = (p: string, now: string, salt: string) => `${p}_${Date.parse(now).toString(36)}${salt}`;

/** The one lookup every client action and the media route use: the asset must be the account's AND client-ready. */
export function visibleAsset(pf: Portfolio, ctx: ClientCtx, st: WorkspaceState, id: unknown): PortfolioAsset | null {
  const s = String(id ?? '');
  if (!ASSET_ID_RE.test(s) || st.account !== ctx.account.key) return null;
  const slug = s.split(':')[0];
  if (!ctx.account.productions.includes(slug)) return null;
  const a = pf.productions[slug]?.assets.find((x) => x.id === s) ?? null;
  return a && isClientVisible(a, st) ? a : null;
}
const visibleProduction = (pf: Portfolio, ctx: ClientCtx, st: WorkspaceState, slug: unknown) => {
  const s = String(slug ?? '');
  return SLUG_RE.test(s) && ctx.account.productions.includes(s) && (pf.productions[s]?.assets ?? []).some((x) => isClientVisible(x, st)) ? s : null;
};

export function addComment(pf: Portfolio, ctx: ClientCtx, st: WorkspaceState, b: { production?: unknown; asset?: unknown; at_s?: unknown; text?: unknown }, now: string, salt = ''): Result {
  if (!ctx.canWrite) return { status: 403, body: { error: 'Preview is read-only.' } };
  const text = clean(b.text, 2000);
  if (!text) return { status: 400, body: { error: 'Write a comment first.' } };
  const asset = b.asset ? visibleAsset(pf, ctx, st, b.asset) : null;
  if (b.asset && !asset) return nf;
  const production = asset?.production ?? visibleProduction(pf, ctx, st, b.production);
  if (!production) return nf;
  const at_s = typeof b.at_s === 'number' && Number.isFinite(b.at_s) && b.at_s >= 0 && b.at_s < 36000 ? Math.round(b.at_s * 10) / 10 : null;
  const c: Comment = { id: uid('c', now, salt), production, asset: asset?.id ?? null, at_s: asset ? at_s : null, text, by: ctx.who, from: ctx.asStaff ? 'staff' : 'client', at: now };
  return { status: 200, body: { ok: true, comment: c }, state: { ...st, comments: [c, ...st.comments].slice(0, 2000) } };
}

export function addRequest(pf: Portfolio, ctx: ClientCtx, st: WorkspaceState, b: { production?: unknown; asset?: unknown; title?: unknown; detail?: unknown }, now: string, via: 'form' | 'helix' = 'form', salt = ''): Result {
  if (!ctx.canWrite) return { status: 403, body: { error: 'Preview is read-only.' } };
  const title = clean(b.title, 140), detail = clean(b.detail, 4000);
  if (!title) return { status: 400, body: { error: 'Give the request a short title.' } };
  const asset = b.asset ? visibleAsset(pf, ctx, st, b.asset) : null;
  if (b.asset && !asset) return nf;
  const production = asset?.production ?? (b.production ? visibleProduction(pf, ctx, st, b.production) : null);
  if (b.production && !production) return nf;
  const r: ClientRequest = { id: uid('r', now, salt), production, asset: asset?.id ?? null, title, detail, by: ctx.who, via, status: 'draft', at: now };
  // A request is a DRAFT for Genovus: nothing runs until a person at Genovus approves it.
  return { status: 200, body: { ok: true, request: r }, state: { ...st, requests: [r, ...st.requests].slice(0, 1000) } };
}

/** Creative Sound Index v1 for client scoring: the Sound Suite's own eight criteria and weights (0–10 each; index out of
 *  100 = sum(weight × score) / 10, the same formula Mission Control's inbox recomputes for blind sets). */
export const CSI_CRITERIA = [
  { id: 'emotional_impact', label: 'Emotional impact', w: 20 }, { id: 'music_progression', label: 'Music progression', w: 20 }, { id: 'ear_candy', label: 'Ear candy', w: 15 },
  { id: 'dialogue', label: 'Dialogue clarity', w: 10 }, { id: 'foley_realism', label: 'Foley realism', w: 10 }, { id: 'dynamics_silence', label: 'Dynamics + silence', w: 10 },
  { id: 'sonic_identity', label: 'Sonic identity', w: 10 }, { id: 'technical_mixing', label: 'Technical mixing', w: 5 },
] as const;
export const csiTotal = (s: Pick<Score, 'criteria'>) => Math.round(CSI_CRITERIA.reduce((t, c) => t + c.w * (s.criteria[c.id] ?? 0), 0) / 10 * 10) / 10;

export function addScore(pf: Portfolio, ctx: ClientCtx, st: WorkspaceState, b: { asset?: unknown; criteria?: unknown; note?: unknown }, now: string, salt = ''): Result {
  if (!ctx.canWrite) return { status: 403, body: { error: 'Preview is read-only.' } };
  const asset = visibleAsset(pf, ctx, st, b.asset);
  if (!asset || st.flags[asset.id]?.scoring !== true) return nf;   // only items an admin sent for client scoring
  const raw = (b.criteria && typeof b.criteria === 'object' ? b.criteria : {}) as Record<string, unknown>;
  const criteria: Record<string, number> = {};
  for (const c of CSI_CRITERIA) {
    const v = raw[c.id];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 10) return { status: 400, body: { error: `Score “${c.label}” from 0 to 10.` } };
    criteria[c.id] = v;
  }
  const s: Score = { id: uid('s', now, salt), asset: asset.id, by: ctx.who, at: now, criteria, note: clean(b.note, 2000) };
  return { status: 200, body: { ok: true, score: s, total: csiTotal(s) }, state: { ...st, scores: [s, ...st.scores.filter((x) => !(x.asset === asset.id && x.by.id === ctx.who.id))] } };
}

/** A visit is recorded at most once per person per 15 minutes (polls must not burn storage writes). */
export const VISIT_THROTTLE_MS = 15 * 60_000;
export function recordVisit(ctx: ClientCtx, st: WorkspaceState, path: string | null, now: string): WorkspaceState | null {
  if (ctx.asStaff) return null;   // staff previews are not client visits
  const last = st.visits.find((v) => v.who.id === ctx.who.id);
  if (last && Date.parse(now) - Date.parse(last.at) < VISIT_THROTTLE_MS) return null;
  return { ...st, visits: [{ who: ctx.who, at: now, path: path ? clean(path, 120) : null }, ...st.visits].slice(0, 200) };
}

// ---------------------------------------------------------------- uploads (references) ----

export const UPLOAD_MAX_BYTES = 4 * 1024 * 1024;   // under the serverless request body limit; direct-to-Blob is the next step
const MAGIC: { mime: string; ext: string; test: (b: Uint8Array) => boolean }[] = [
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: 'image/webp', ext: 'webp', test: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP' },
  { mime: 'application/pdf', ext: 'pdf', test: (b) => ascii(b, 0, 5) === '%PDF-' },
  { mime: 'audio/mpeg', ext: 'mp3', test: (b) => ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
  { mime: 'audio/wav', ext: 'wav', test: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE' },
  { mime: 'video/mp4', ext: 'mp4', test: (b) => ascii(b, 4, 8) === 'ftyp' },
  { mime: 'text/plain', ext: 'txt', test: (b) => b.length > 0 && [...b.slice(0, 512)].every((x) => x === 9 || x === 10 || x === 13 || (x >= 32 && x !== 127)) },
];
function ascii(b: Uint8Array, s: number, e: number) { return String.fromCharCode(...b.slice(s, e)); }
export const UPLOAD_TYPES = MAGIC.map((m) => m.mime);

/** Size and type are checked against the bytes themselves (the browser's claimed type is only a hint). */
export function checkUpload(name: unknown, size: number, head: Uint8Array): { ok: true; mime: string; ext: string; name: string } | { ok: false; status: number; error: string } {
  if (!Number.isFinite(size) || size <= 0) return { ok: false, status: 400, error: 'That file is empty.' };
  if (size > UPLOAD_MAX_BYTES) return { ok: false, status: 413, error: `Files up to ${UPLOAD_MAX_BYTES / 1024 / 1024} MB for now. For bigger files, send a link in a request.` };
  const m = MAGIC.find((x) => x.test(head));
  if (!m) return { ok: false, status: 415, error: 'That file type isn’t accepted. Images, PDF, MP3/WAV, MP4 or plain text.' };
  const base = clean(name, 120).replace(/[\\/:*?"<>|]+/g, '-').replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'reference';
  return { ok: true, mime: m.mime, ext: m.ext, name: `${base}.${m.ext}` };
}
export function addUpload(pf: Portfolio, ctx: ClientCtx, st: WorkspaceState, b: { production?: unknown; note?: unknown; name: string; mime: string; bytes: number }, now: string, salt = ''): Result {
  if (!ctx.canWrite) return { status: 403, body: { error: 'Preview is read-only.' } };
  const production = b.production ? visibleProduction(pf, ctx, st, b.production) : null;
  if (b.production && !production) return nf;
  const id = uid('u', now, salt);
  // server-generated key, inside this account's own prefix: a client never chooses a storage path
  const u: Upload = { id, production, name: b.name, mime: b.mime, bytes: b.bytes, key: `clientworkspace/${ctx.account.key}/uploads/${id}-${b.name}`, by: ctx.who, at: now, note: clean(b.note, 500) };
  return { status: 200, body: { ok: true, upload: { ...u, key: undefined } }, state: { ...st, uploads: [u, ...st.uploads].slice(0, 500) } };
}

// ---------------------------------------------------------------- staff actions ----

export function setFlag(pf: Portfolio, v: ViewerLike, st: WorkspaceState, b: { asset?: unknown; client_ready?: unknown; scoring?: unknown; confirm_internal?: unknown; note?: unknown }, now: string): Result {
  const id = String(b.asset ?? '');
  const slug = id.split(':')[0];
  const acct = pf.accounts.find((a) => a.key === st.account);
  const asset = ASSET_ID_RE.test(id) && acct?.productions.includes(slug) ? pf.productions[slug]?.assets.find((x) => x.id === id) ?? null : null;
  if (!v?.staff) return { status: 403, body: { error: 'Only Genovus staff can change what a client sees.' } };
  if (!asset) return nf;
  const cur = st.flags[id];
  const ready = typeof b.client_ready === 'boolean' ? b.client_ready : cur?.client_ready === true;
  const scoring = typeof b.scoring === 'boolean' ? b.scoring : cur?.scoring === true;
  if (ready && !cur?.client_ready) { const g = canFlag(v, asset, b.confirm_internal === true); if (!g.ok) return { status: g.status, body: { error: g.error, internal: asset.internal } }; }
  else if (!['admin', 'account_lead'].includes(v.staff.role)) return { status: 403, body: { error: 'Only an admin or account lead can change what a client sees.' } };
  if (scoring && !asset.media) return { status: 400, body: { error: 'Only something playable can be sent for scoring.' } };
  const flag: Flag = { client_ready: ready, scoring: ready && scoring, by: v.staff.name || v.userId, at: now, note: b.note == null ? cur?.note ?? null : clean(b.note, 300) };
  return { status: 200, body: { ok: true, flag }, state: { ...st, flags: { ...st.flags, [id]: flag } } };
}
export function setRequestStatus(v: ViewerLike, st: WorkspaceState, b: { id?: unknown; status?: unknown; staff_note?: unknown }): Result {
  if (!v?.staff) return { status: 403, body: { error: 'staff only' } };
  const ok: RequestStatus[] = ['draft', 'acknowledged', 'in_progress', 'done', 'declined'];
  const r = st.requests.find((x) => x.id === b.id);
  if (!r) return nf;
  if (!ok.includes(b.status as RequestStatus)) return { status: 400, body: { error: 'bad status' } };
  const next = { ...r, status: b.status as RequestStatus, staff_note: b.staff_note == null ? r.staff_note ?? null : clean(b.staff_note, 600) };
  return { status: 200, body: { ok: true, request: next }, state: { ...st, requests: st.requests.map((x) => (x.id === r.id ? next : x)) } };
}

// ---------------------------------------------------------------- client Helix ----

/** Everything client Helix may know, built ONLY from the client projection: no costs, lint, journal, Sovi, workers,
 *  internal versions or other accounts can reach it because they are not in the projection. */
export function clientBrief(view: ClientView): string {
  const lines = [`CLIENT ACCOUNT: ${view.account.name}`, `PRODUCTIONS SHARED WITH THIS CLIENT: ${view.productions.length}`];
  for (const p of view.productions) {
    lines.push(`\nPRODUCTION: ${p.title} (${p.kind}${p.stage ? `; stage ${p.stage}` : ''})`);
    for (const a of p.assets) lines.push(`- ${a.kind_label}: ${a.label}${a.version ? ` (version ${a.version})` : ''}${a.duration_s ? `, ${clock(a.duration_s)}` : ''}${a.scoring ? ', sent to the client for scoring' : ''}${a.status ? `, status ${a.status}` : ''}${a.link ? `, plays in the ${a.link.label}` : ''}`);
    for (const c of p.comments.slice(0, 12)) lines.push(`  comment by ${c.by.name}${c.at_s != null ? ` at ${clock(c.at_s)}` : ''}: ${c.text.slice(0, 240)}`);
    for (const r of p.requests.slice(0, 8)) lines.push(`  request "${r.title}" status ${r.status}`);
  }
  if (view.uploads.length) lines.push(`\nREFERENCES UPLOADED: ${view.uploads.slice(0, 12).map((u) => u.name).join(', ')}`);
  return lines.join('\n');
}
export const CLIENT_SYSTEM = (brief: string) => `You are Helix inside Genovus Motion's Creative Studio, talking with a client about their own productions. Helix Knows: you know their portfolio from the BRIEF below, and only that.

RULES (never break):
- Answer only from the BRIEF. Never invent versions, dates, scenes, lines or numbers. If the BRIEF lacks it, say Genovus will look into it and offer to send that as a request.
- You only know this client's productions. Never mention, compare with or guess about any other client, production, cost, price, invoice, internal test, crew member or tool.
- You never change anything yourself and nothing you say is a promise of a delivery date. When the client asks for a change, a new version, a cut, a magazine idea or anything to be made, TAKE IT AS A REQUEST: put it in "note" as {"kind": "request", "text": "<one-line title> :: <the details in the client's words>"} and tell them it went to Genovus as a request for review.
- You may suggest creative ideas (sound, pacing, next magazine) as suggestions only.
- Warm, clear, cinematic-studio tone; short answers (under 120 words).

Reply with JSON only: {"answer": string, "unknown": boolean, "gap": string, "note": {"kind": "request", "text": string} or omit}.

BRIEF
${brief}`;
/** "title :: detail" from the Helix note field → a request draft (or null). */
export function helixRequest(note: { kind?: string; text?: string } | undefined | null): { title: string; detail: string } | null {
  if (!note || note.kind !== 'request' || !note.text) return null;
  const [t, ...rest] = note.text.split('::');
  const title = clean(t, 140);
  return title ? { title, detail: clean(rest.join('::'), 4000) } : null;
}

// ---------------------------------------------------------------- leak check + helpers ----

/** Strings that must never appear in anything sent to a client (tests + a last-line guard in the API). */
export function clientLeaks(payload: unknown, forbidden: string[]): string[] {
  const t = JSON.stringify(payload);
  const hits = forbidden.filter((x) => x && x.length > 3 && t.includes(x)).map((x) => `forbidden: ${x}`);
  if (/missioncontrol\/|clientworkspace\/|sonicworkbench|"key":/.test(t)) hits.push('storage key');
  if (/"(lufs|tp|csi|findings|sha|sha256|staff|internal|internal_why|source|flags?|locations|path|drive_id|delivered|tools)":/.test(t)) hits.push('staff field');
  if (/(^|[^A-Za-z])[A-Za-z]:(\/|\\)|\/Users\//.test(t)) hits.push('local path');
  if (/\$\s?\d|usd|gpu_/i.test(t)) hits.push('cost');
  return hits;
}
export const clock = (s?: number | null) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
export const bytes = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
