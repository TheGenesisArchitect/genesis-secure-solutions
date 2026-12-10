// FILES panel model (asset workstation + staff Client Workspace + client door + Helix). Pure: reads the file index the
// studio PC attaches to the registry (asset.tree, production.uploads / upload_targets) and decides what each audience
// may see and do. Nothing here uploads, shares or touches a path: an upload is only ever a QUEUED request (inbox kind
// 'drive_upload') that the studio PC re-checks and executes (Mission Control drive_upload.py). No names in this file.
import { driveFileHref, driveHref, type RegAsset, type RegFileEntry, type RegProduction, type RegUpload, type Registry } from './production-registry.ts';

export type FileBadge = 'latest' | 'client-ready' | 'delivered';
export type FileRow = { key: string; rel: string; name: string; dir: string; size: number | null; modified: string | null; version: string | null;
  sha256: string | null; hash: string | null; drive_id: string | null; href: string | null; folder: boolean; badges: FileBadge[] };
export type FileRoot = { i: number; kind: 'local' | 'drive'; label: string; path: string | null; drive_id: string | null; href: string | null;
  externality: string | null; shared_with: string | null; source: string | null; missing: boolean; truncated: boolean; captured_at: string | null;
  rows: FileRow[]; files: number; bytes: number };
export type UploadTargetView = { drive_id: string; label: string; href: string; externality: string | null; shared_with: string | null };
export type FilesView = { asset: string; title: string; version: string | null; client_ready: boolean; roots: FileRoot[]; uploads: RegUpload[];
  targets: UploadTargetView[]; can_upload: boolean; empty: boolean };

const vnum = (v: string | null | undefined) => (v ?? '').replace(/^v/i, '').split('.').map((x) => Number(x) || 0);
export function cmpVersion(a: string | null | undefined, b: string | null | undefined): number {
  const x = vnum(a), y = vnum(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
export const fmtBytes = (n: number | null | undefined) => n == null ? '—' : n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`;

/** Latest first: highest version, then newest modified, then name. */
export function sortLatest<T extends { version: string | null; modified: string | null; rel: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => cmpVersion(b.version, a.version) || String(b.modified ?? '').localeCompare(String(a.modified ?? '')) || a.rel.localeCompare(b.rel));
}

export function filesView(prod: RegProduction | null | undefined, assetId: string, opts: { role?: string | null } = {}): FilesView | null {
  const a = prod?.assets?.find((x) => x.id === assetId);
  if (!prod || !a) return null;
  const ready = Boolean(a.client_ready && !a.internal);
  const deliveredNames = new Set<string>();
  if (a.delivered?.length) for (const r of a.tree ?? []) if (r.kind === 'drive') for (const e of r.entries) deliveredNames.add(base(e.rel));
  const latestV = (a.tree ?? []).flatMap((r) => r.entries.map((e) => e.version ?? null)).reduce<string | null>((m, v) => (v && (!m || cmpVersion(v, m) > 0) ? v : m), null);
  const roots: FileRoot[] = (a.tree ?? []).map((r, i) => {
    const rows = sortLatest(r.entries.map((e): FileRow => {
      const badges: FileBadge[] = [];
      if (latestV && e.version && cmpVersion(e.version, latestV) === 0) badges.push('latest');
      if (ready && (!a.version || !e.version || cmpVersion(e.version, a.version) === 0)) badges.push('client-ready');
      if (deliveredNames.has(base(e.rel))) badges.push('delivered');
      return { key: `${i}:${e.rel}`, rel: e.rel, name: base(e.rel), dir: dirOf(e.rel), size: e.size ?? null, modified: e.modified ?? null, version: e.version ?? null,
        sha256: e.sha256 ?? null, hash: e.hash ?? null, drive_id: e.drive_id ?? null, folder: Boolean(e.folder),
        href: e.drive_id ? (e.folder ? driveHref(e.drive_id) : driveFileHref(e.drive_id)) : null, badges };
    }));
    return { i, kind: r.kind, label: r.label ?? (r.kind === 'drive' ? 'Drive' : 'Studio PC'), path: r.kind === 'local' ? r.path ?? null : null, drive_id: r.drive_id ?? null,
      href: r.drive_id ? driveHref(r.drive_id) : null, externality: r.externality ?? null, shared_with: r.shared_with ?? null, source: r.source ?? null,
      missing: Boolean(r.missing), truncated: Boolean(r.truncated), captured_at: r.captured_at ?? null, rows, files: rows.length, bytes: rows.reduce((s, x) => s + (x.size ?? 0), 0) };
  });
  const targets = (prod.upload_targets ?? []).map((t) => ({ drive_id: t.drive_id, label: t.label ?? 'Drive folder', href: driveHref(t.drive_id), externality: t.externality ?? null, shared_with: t.shared_with ?? null }));
  return { asset: a.id, title: a.title, version: a.version ?? null, client_ready: ready, roots, uploads: (prod.uploads ?? []).filter((u) => u.asset === a.id),
    targets, can_upload: opts.role === 'admin' && targets.length > 0 && roots.some((r) => r.kind === 'local' && !r.missing), empty: roots.length === 0 };
}
const base = (rel: string) => rel.split('/').pop() ?? rel;
const dirOf = (rel: string) => rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';

/** Search: name, folder, version or a sha256 prefix (4+ hex). */
export function filterRows(rows: FileRow[], q: string): FileRow[] {
  const t = q.trim().toLowerCase();
  if (!t) return rows;
  return rows.filter((r) => r.rel.toLowerCase().includes(t) || (r.version ?? '').toLowerCase() === t || (/^[0-9a-f]{4,64}$/.test(t) && (r.sha256 ?? '').startsWith(t)) || r.badges.some((b) => b === t));
}

// ---------- upload requests (admin only; queued, never executed here) ----------
export type UploadArgs = { project: string; asset: string; root?: number | null; source?: string | null; target: string };
export type UploadPlan = { ok: true; payload: { project: string; asset: string; root: number; source_rel: string; target_folder: string; target_label: string; sha256: string | null }; summary: string; files: number; bytes: number }
  | { ok: false; error: string; choices?: string[] };

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim();
/** An asset by id, or by words from its title ("final package", "4k delivery"). */
export function findAsset(prod: RegProduction, raw: unknown): RegAsset | { error: string; choices?: string[] } {
  const want = String(raw ?? '').trim();
  const all = prod.assets ?? [];
  const exact = all.find((a) => a.id === want);
  if (exact) return exact;
  const w = words(want);
  const hits = w ? all.filter((a) => w.split(' ').every((x) => words(`${a.id} ${a.title} ${a.kind} ${a.version ?? ''}`).includes(x))) : [];
  if (hits.length === 1) return hits[0];
  return { error: hits.length ? 'Which one?' : `No asset called “${want}” on this production.`, choices: (hits.length ? hits : all).map((a) => a.title) };
}

export function planUpload(reg: Registry | null, args: UploadArgs, role: string | null | undefined): UploadPlan {
  if (role !== 'admin') return { ok: false, error: 'Only an admin can queue a Drive upload.' };
  const prod = reg?.productions[args.project];
  if (!prod) return { ok: false, error: 'That production has no asset + tool registry record yet.' };
  const a = findAsset(prod, args.asset);
  if ('error' in a) return { ok: false, ...a };
  const locs = a.locations ?? [];
  const ri = typeof args.root === 'number' ? args.root : locs.findIndex((l) => l.kind === 'local');
  const loc = locs[ri];
  if (!loc || loc.kind !== 'local') return { ok: false, error: 'Only files on the studio PC can be uploaded, and this asset has none on record.' };
  const tree = a.tree?.[ri];
  if (!tree || tree.kind !== 'local' || tree.missing) return { ok: false, error: 'The studio PC has no file index for that location yet (it refreshes every ten minutes).' };
  // the source is never a free path: it must be the whole root or exactly an indexed file / folder of it
  const rel = String(args.source ?? '').trim();
  let picked: RegFileEntry[];
  if (!rel) picked = tree.entries;
  else {
    const file = tree.entries.find((e) => e.rel === rel);
    picked = file ? [file] : tree.entries.filter((e) => e.rel.startsWith(`${rel}/`));
    if (!picked.length) return { ok: false, error: 'That file is not in the indexed package.' };
  }
  const prodTargets = prod.upload_targets ?? [];
  const t = prodTargets.find((x) => x.drive_id === args.target) ?? (() => {
    const w = words(String(args.target ?? ''));
    const hits = w ? prodTargets.filter((x) => w.split(' ').every((y) => words(x.label ?? '').includes(y))) : [];
    return hits.length === 1 ? hits[0] : null;
  })();
  if (!t) return { ok: false, error: prodTargets.length ? 'Which Drive folder should it go to?' : 'This production has no Drive folder the studio PC can reach yet.', choices: prodTargets.map((x) => x.label ?? x.drive_id) };
  const single = rel && picked.length === 1 && picked[0].rel === rel ? picked[0] : null;
  const files = picked.length, bytes = picked.reduce((s, e) => s + (e.size ?? 0), 0);
  const what = single ? single.rel.split('/').pop() : rel ? `the ${rel} folder` : `the whole ${a.title} package`;
  const shared = t.externality === 'SHARED_EXTERNALLY' ? ` That folder is shared outside Genovus${t.shared_with ? ` (with the ${t.shared_with})` : ''}, so they will see it.` : '';
  return { ok: true, files, bytes,
    payload: { project: args.project, asset: a.id, root: ri, source_rel: rel, target_folder: t.drive_id, target_label: t.label ?? t.drive_id, sha256: single?.sha256 ?? null },
    summary: `Copy ${what} (${files} file${files === 1 ? '' : 's'}, ${fmtBytes(bytes)}) from the studio PC into Drive · ${t.label ?? t.drive_id}.${shared} Sharing is not changed; the studio PC runs it on its next pass.` };
}

// ---------- client door: client-ready files only, never a local path ----------
export type ClientFile = { name: string; size: number | null; version: string | null; href: string };
export function clientFiles(prod: RegProduction | null | undefined, a: RegAsset | undefined, visible: boolean): ClientFile[] {
  if (!prod || !a || !visible) return [];
  const out: ClientFile[] = [];
  for (const r of a.tree ?? []) {
    if (r.kind !== 'drive' || r.shared_with !== 'client') continue;   // only folders the client can already open
    for (const e of r.entries) if (e.drive_id && !e.folder) out.push({ name: base(e.rel), size: e.size ?? null, version: e.version ?? null, href: driveFileHref(e.drive_id) });
  }
  return sortLatest(out.map((x) => ({ ...x, rel: x.name, modified: null }))).map(({ name, size, version, href }) => ({ name, size, version, href }));
}

// ---------- Helix (staff): "where is the 4K package?", "send me the Drive link for the final" ----------
export function helixFiles(prod: RegProduction, title: string, assetQuery?: string | null) {
  const pick = assetQuery ? findAsset(prod, assetQuery) : null;
  const assets = pick && !('error' in pick) ? [pick] : prod.assets ?? [];
  return {
    production: title,
    ...(pick && 'error' in pick ? { note: pick.error, choices: pick.choices } : {}),
    assets: assets.map((a) => {
      const fv = filesView(prod, a.id);
      return {
        asset: a.id, title: a.title, version: a.version ?? null, status: a.status ?? null, client_sees_it: Boolean(a.client_ready && !a.internal), internal: a.internal ? a.internal_why ?? true : undefined,
        delivered: a.delivered ?? [],
        on_studio_pc: (fv?.roots ?? []).filter((r) => r.kind === 'local').map((r) => ({ path: r.path, files: r.files, size: fmtBytes(r.bytes), missing: r.missing || undefined })),
        on_drive: (fv?.roots ?? []).filter((r) => r.kind === 'drive').map((r) => ({ folder_link: r.href, files: r.files, shared: r.externality === 'SHARED_EXTERNALLY' ? `outside Genovus${r.shared_with ? ` (${r.shared_with})` : ''}` : 'Genovus only' })),
        drive_record: (fv?.roots ?? []).some((r) => r.kind === 'drive') ? undefined : 'no Drive copy on record',
        uploads: (fv?.uploads ?? []).map((u) => ({ status: u.status, to: u.target_label, at: u.done_at ?? u.at, reason: u.reason })),
      };
    }),
    drive_folders: (prod.links ?? []).filter((l) => l.drive_id).map((l) => ({ label: l.label, link: driveHref(l.drive_id!), shared: l.externality === 'SHARED_EXTERNALLY' ? 'outside Genovus' : 'Genovus only', upload_target: (prod.upload_targets ?? []).some((t) => t.drive_id === l.drive_id) })),
  };
}
