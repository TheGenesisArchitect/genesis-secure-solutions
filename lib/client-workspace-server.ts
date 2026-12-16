// Client Workspace server side: loads the portfolio record (asset + tool registry + Mission snapshot) and keeps each
// account's workspace state (client-ready flags, comments, requests, visits, scores, uploads, client Helix turns) in
// private Blob at clientworkspace/<account>/state.json, written with optimistic concurrency (ifMatch + retry).
//
// FIXTURE MODE (render checks only): CLIENT_WS_FIXTURE=1 AND NODE_ENV !== 'production' AND no VERCEL_ENV. The portfolio
// is the synthetic fixture and state lives in a local temp folder: nothing touches the real private Blob, and the
// staff "act as a fixture client" path cannot exist on a deployment.
import 'server-only';
import { get, put } from '@vercel/blob';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getViewer, type Viewer } from '@/lib/session';
import { loadMission } from '@/lib/mission';
import { isRegistry, type RegProduction, type Registry } from '@/lib/production-registry';
import { FIXTURE_MISSION, FIXTURE_REGISTRY } from '@/lib/client-workspace-fixture';
import { buildPortfolio, normalizeState, resolveClient, unreadOf, isClientVisible, type ClientCtx, type Portfolio, type WorkspaceState } from '@/lib/client-workspace';

export const fixtureMode = () => process.env.CLIENT_WS_FIXTURE === '1' && process.env.NODE_ENV !== 'production' && !process.env.VERCEL_ENV;
const FIX_DIR = join(tmpdir(), 'genovus-client-ws-fixture');
const keyOf = (account: string) => `clientworkspace/${account}/state.json`;

async function blobJson(key: string): Promise<{ data: unknown; etag: string } | null> {
  try {
    const res = await get(key, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return { data: JSON.parse(await new Response(res.stream).text()), etag: res.blob.etag.replace(/^W\//, "") };   // get() gives a weak ETag; ifMatch needs the strong one
  } catch { return null; }
}

let regCache: { at: number; reg: Registry | null } | null = null;
export async function loadRegistry(): Promise<Registry | null> {
  if (fixtureMode()) return FIXTURE_REGISTRY;
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  if (regCache && Date.now() - regCache.at < 30_000) return regCache.reg;
  const r = await blobJson('missioncontrol/registry.json');
  const reg = r && isRegistry(r.data) ? r.data : null;
  regCache = { at: Date.now(), reg };
  return reg;
}

export async function loadPortfolio(): Promise<Portfolio> {
  if (fixtureMode()) {
    const pf = buildPortfolio({ registry: FIXTURE_REGISTRY, mission: FIXTURE_MISSION as never });
    pf.accounts.forEach((a) => (a.fixture = true));
    return { ...pf, source: 'fixture' };
  }
  const [registry, mission] = await Promise.all([loadRegistry(), loadMission('staff')]);
  return buildPortfolio({ registry, mission });
}

// ---- state store ----
async function readState(account: string): Promise<{ st: WorkspaceState; etag: string | null }> {
  if (fixtureMode()) {
    try { return { st: normalizeState(JSON.parse(await readFile(join(FIX_DIR, `${account}.json`), 'utf8')), account), etag: null }; }
    catch { return { st: normalizeState(null, account), etag: null }; }
  }
  const r = await blobJson(keyOf(account));
  return { st: normalizeState(r?.data ?? null, account), etag: r?.etag ?? null };
}
export const loadState = async (account: string) => (await readState(account)).st;

/** Read, apply a pure change, write back only if nobody else wrote meanwhile (ifMatch); retried up to 3 times. */
export async function mutateState<T extends { state?: WorkspaceState }>(account: string, fn: (st: WorkspaceState) => T): Promise<T> {
  for (let i = 0; i < 3; i++) {
    const { st, etag } = await readState(account);
    const out = fn(st);
    if (!out.state) return out;
    const body = JSON.stringify(out.state);
    if (fixtureMode()) { await mkdir(FIX_DIR, { recursive: true }); await writeFile(join(FIX_DIR, `${account}.json`), body); return out; }
    try {
      await put(keyOf(account), body, { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0, ...(etag ? { ifMatch: etag } : {}) });
      return out;
    } catch (e) {
      if (i === 2) throw e;   // a concurrent write: read again and re-apply
    }
  }
  throw new Error('unreachable');
}

/** Private file (uploads): Blob, or the fixture folder. */
export async function putPrivate(key: string, bytes: Uint8Array, mime: string) {
  if (fixtureMode()) { const f = join(FIX_DIR, key.replace(/[\\/:]+/g, '_')); await mkdir(FIX_DIR, { recursive: true }); await writeFile(f, bytes); return; }
  await put(key, Buffer.from(bytes), { access: 'private', contentType: mime, addRandomSuffix: false, allowOverwrite: false });
}

// ---- who is asking ----
export async function clientContext(want?: string | null): Promise<{ viewer: Viewer | null; pf: Portfolio; ctx: ClientCtx | null }> {
  const [viewer, pf] = await Promise.all([getViewer().catch(() => null), loadPortfolio()]);
  return { viewer, pf, ctx: resolveClient(viewer, pf, { want: want ?? null, fixtureMode: fixtureMode() }) };
}

/** For the asset workstation's Client window: registry ids the client sees now, unread notes, last visit. */
export async function workstationClientOverlay(account: string, slug: string, reg: RegProduction | null) {
  if (!reg) return null;
  const [pf, st] = await Promise.all([loadPortfolio(), loadState(account)]);
  const p = pf.productions[slug];
  const visible = (p?.assets ?? []).filter((a) => isClientVisible(a, st)).map((a) => a.id.split(':').slice(2).join(':'));
  return { visible, unread: unreadOf(st), last_visit: st.visits[0]?.at ?? null };
}
