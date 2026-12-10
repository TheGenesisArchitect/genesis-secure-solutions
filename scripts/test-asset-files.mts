// Files panel model + Drive upload queue (lib/asset-files.ts, lib/helix-mc-tools.ts mc_drive_upload). Synthetic data only.
//   node scripts/test-asset-files.mts
import * as F from '../lib/asset-files.ts';
import * as T from '../lib/helix-mc-tools.ts';
import type { Registry } from '../lib/production-registry.ts';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, info?: unknown) => { if (ok) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`  FAIL ${name}`, info === undefined ? '' : JSON.stringify(info).slice(0, 400)); } };

const reg: Registry = { schema: 'genovus.registry/1', productions: {
  'north-saga': { title: 'North Saga',
    links: [{ kind: 'delivery', label: '06_delivery', drive_id: 'DRVDELIVERY01', externality: 'SHARED_EXTERNALLY', shared_with: 'client', mirror: 'G:/My Drive/x' }],
    upload_targets: [{ drive_id: 'DRVDELIVERY01', label: '06_delivery', externality: 'SHARED_EXTERNALLY', shared_with: 'client' }],
    uploads: [{ request: 'r1', status: 'failed', asset: 'pkg', source: 'a.mov', target: 'DRVDELIVERY01', target_label: '06_delivery', reason: 'sha256 changed', at: '2026-12-10T00:00:00Z' },
      { request: 'r2', status: 'queued', asset: 'other', target: 'DRVDELIVERY01' }],
    assets: [
      { id: 'pkg', kind: 'delivery', title: 'Final package v2.3', version: 'v2.3', client_ready: true, delivered: [{ to: 'client', files: 1 }],
        locations: [{ kind: 'local', label: 'Package', path: 'D:/studio/north/06_delivery/pkg_v2.3' }, { kind: 'drive', label: 'Delivered', drive_id: 'DRVDELIVERY01' }],
        tree: [
          { kind: 'local', label: 'Package', path: 'D:/studio/north/06_delivery/pkg_v2.3', source: 'studio PC walk', entries: [
            { rel: 'film_v2.2.mov', size: 900, modified: '2026-12-08T00:00:00Z', version: 'v2.2', sha256: 'a'.repeat(64), hash: 'computed' },
            { rel: 'film_v2.3.mov', size: 1000, modified: '2026-12-09T00:00:00Z', version: 'v2.3', sha256: 'beef'.padEnd(64, '0'), hash: 'recorded' },
            { rel: 'stems/dx_v2.3.wav', size: 50, modified: '2026-12-09T00:00:00Z', version: 'v2.3', sha256: null, hash: 'pending' }] },
          { kind: 'drive', label: 'Delivered', drive_id: 'DRVDELIVERY01', externality: 'SHARED_EXTERNALLY', shared_with: 'client', entries: [
            { rel: 'film_v2.3.mov', size: 1000, modified: '2026-12-09T01:00:00Z', version: 'v2.3', drive_id: 'FILEID000001' }] }] },
      { id: 'secret', kind: 'cut', title: 'Surprise cut', internal: true, internal_why: 'surprise', locations: [{ kind: 'local', label: 'x', path: 'D:/studio/secret' }],
        tree: [{ kind: 'local', path: 'D:/studio/secret', entries: [{ rel: 'surprise.mov', size: 5 }] }] },
    ] } } };
const prod = reg.productions['north-saga'];

// ---- view ----
const v = F.filesView(prod, 'pkg', { role: 'admin' })!;
check('latest first: v2.3 rows lead, v2.2 last', v.roots[0].rows.map((r) => r.rel).join(',') === 'film_v2.3.mov,stems/dx_v2.3.wav,film_v2.2.mov', v.roots[0].rows.map((r) => r.rel));
const top = v.roots[0].rows[0];
check('badges: latest + client-ready + delivered on the delivered v2.3 file', ['latest', 'client-ready', 'delivered'].every((b) => top.badges.includes(b as F.FileBadge)), top.badges);
check('badges: the older version is neither latest nor client-ready', !v.roots[0].rows[2].badges.includes('latest') && !v.roots[0].rows[2].badges.includes('client-ready'));
check('drive rows link to drive.google.com file view; local rows carry no href', v.roots[1].rows[0].href === 'https://drive.google.com/file/d/FILEID000001/view' && top.href === null);
check('uploads for this asset only, status from the ledger', v.uploads.length === 1 && v.uploads[0].status === 'failed');
check('admin can upload; a reviewer cannot', v.can_upload && !F.filesView(prod, 'pkg', { role: 'reviewer' })!.can_upload);
check('search by name, version, sha prefix', F.filterRows(v.roots[0].rows, 'stems').length === 1 && F.filterRows(v.roots[0].rows, 'v2.2').length === 1 && F.filterRows(v.roots[0].rows, 'beef').length === 1);
check('internal asset: never client-ready badge', !F.filesView(prod, 'secret')!.roots[0].rows[0].badges.includes('client-ready'));

// ---- upload planning (admin only; source must be an indexed entry; target must be a declared upload target) ----
check('upload: non-admin refused', !F.planUpload(reg, { project: 'north-saga', asset: 'pkg', target: 'DRVDELIVERY01' }, 'reviewer').ok);
check('upload: account lead refused', !F.planUpload(reg, { project: 'north-saga', asset: 'pkg', target: 'DRVDELIVERY01' }, 'account_lead').ok);
for (const bad of ['../secret/surprise.mov', '../../Windows/win.ini', 'C:/Windows/win.ini', '/etc/passwd', 'film_v2.3.mov/../../x', 'stems/../../secret']) {
  check(`upload: path traversal blocked (${bad})`, !F.planUpload(reg, { project: 'north-saga', asset: 'pkg', source: bad, target: 'DRVDELIVERY01' }, 'admin').ok);
}
check('upload: unknown target folder refused', !F.planUpload(reg, { project: 'north-saga', asset: 'pkg', target: 'SOMEOTHERFOLDER' }, 'admin').ok);
check('upload: a drive root is not a source', !F.planUpload(reg, { project: 'north-saga', asset: 'pkg', root: 1, target: 'DRVDELIVERY01' }, 'admin').ok);
const one = F.planUpload(reg, { project: 'north-saga', asset: 'pkg', source: 'film_v2.3.mov', target: 'DRVDELIVERY01' }, 'admin');
check('upload: one file carries its recorded sha256 and target', one.ok && one.payload.sha256 === 'beef'.padEnd(64, '0') && one.payload.target_folder === 'DRVDELIVERY01' && one.payload.root === 0, one);
check('upload: the Yes card says the folder is shared outside Genovus and sharing is not changed', one.ok && /shared outside Genovus \(with the client\)/.test(one.summary) && /Sharing is not changed/.test(one.summary), one.ok && one.summary);
const whole = F.planUpload(reg, { project: 'north-saga', asset: 'final package', target: '06_delivery' }, 'admin');
check('upload: whole package by spoken names; folder resolves by label', whole.ok && whole.files === 3 && whole.payload.source_rel === '' && whole.payload.sha256 === null, whole);
const dir = F.planUpload(reg, { project: 'north-saga', asset: 'pkg', source: 'stems', target: 'DRVDELIVERY01' }, 'admin');
check('upload: an indexed folder of the package', dir.ok && dir.files === 1);

// ---- Helix (mc_drive_upload goes through the same planner and the signed Yes card) ----
const ctx: T.McCtx = { projects: [{ slug: 'north-saga', title: 'North Saga' }], orders: [], asks: [], registry: reg };
const hp = T.planWrite('mc_drive_upload', { project: 'north', asset: 'final package', folder: '06_delivery' }, ctx, 'admin');
check('Helix: admin plan → drive_upload inbox kind with payload', hp.ok && hp.kind === 'drive_upload' && (hp.payload as { target_folder: string }).target_folder === 'DRVDELIVERY01', hp);
check('Helix: reviewer refused', !T.planWrite('mc_drive_upload', { project: 'north', asset: 'pkg', folder: '06_delivery' }, ctx, 'reviewer').ok);
check('Helix: tools declared', T.mcTools.some((t) => t.name === 'mc_files') && T.mcTools.some((t) => t.name === 'mc_drive_upload') && T.isMcTool('mc_files'));
process.env.HELIX_ACT_SECRET = 'test-secret-only';
if (hp.ok) {
  const tok = T.signWrite(hp, { id: 'u1', name: 'Op', role: 'admin' });
  const c = T.confirmWrite(tok, { id: 'u1', name: 'Op', role: 'admin' });
  check('Helix: Yes records an inbox item of kind drive_upload, by the admin', !('error' in c) && c.item.kind === 'drive_upload' && c.item.by.role === 'admin');
  const demoted = T.confirmWrite(tok, { id: 'u1', name: 'Op', role: 'reviewer' });
  check('Helix: the role is re-checked at Yes time', 'error' in demoted);
}

// ---- client door: client-ready files only, never a local path ----
const cf = F.clientFiles(prod, prod.assets![0], true);
check('client: only files in folders shared with the client, as Drive links', cf.length === 1 && cf[0].href.startsWith('https://drive.google.com/file/d/'));
check('client: no local path anywhere', !/(^|[^A-Za-z])[A-Za-z]:[\/]|\/studio\//.test(JSON.stringify(cf)));
check('client: nothing when the asset is not visible to them', F.clientFiles(prod, prod.assets![0], false).length === 0 && F.clientFiles(prod, prod.assets![1], false).length === 0);

// ---- Helix answer shape ----
const hf = F.helixFiles(prod, 'North Saga', 'final package');
check('Helix files: package path + Drive folder link + delivered', hf.assets.length === 1 && hf.assets[0].on_studio_pc[0].path === 'D:/studio/north/06_delivery/pkg_v2.3' && hf.assets[0].on_drive[0].folder_link === 'https://drive.google.com/drive/folders/DRVDELIVERY01' && hf.assets[0].delivered.length === 1);
check('Helix files: an asset with no Drive copy says so', F.helixFiles(prod, 'North Saga', 'surprise').assets[0].drive_record === 'no Drive copy on record');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
