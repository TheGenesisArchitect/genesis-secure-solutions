// The real I/O behind the Writer's Room handlers (server only): session, the access allowlist, private Blob.
import 'server-only';
import { get, list, put } from '@vercel/blob';
import { getViewer } from '@/lib/session';
import { canDownload, canEdit, canOpen, isWriter, loadManifest, loadShares, readState, writeState } from '@/lib/writers';
import { labelsFor, roomShare } from '@/lib/writers-share';
import { STATE_KEY, stateKey } from '@/lib/writers-core';
import { readJson, writeJson } from '@/lib/writers-accounts-deps';
import type { Deps, Receipt } from '@/lib/writers-handlers';

async function readReceipt(pathname: string): Promise<Receipt | null> {
  try {
    const r = await get(pathname, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    return JSON.parse(await new Response(r.stream).text()) as Receipt;
  } catch {
    return null;
  }
}

export const realDeps: Deps = {
  viewer: () => getViewer().catch(() => null),
  canOpen, canEdit, canDownload, labels: async (roomId) => labelsFor(roomShare(await loadShares(), roomId)), isWriter, manifest: (roomId) => loadManifest(roomId), stagedManifest: (roomId) => loadManifest(roomId, 'next'), readState, writeState,
  readStateTagged: async <T,>(roomId: string, key: string) => {
    if (!STATE_KEY.test(key)) return null;
    const r = await readJson(stateKey(roomId, key));
    return r ? { value: r.json as T, etag: r.etag } : null;
  },
  writeStateIf: async (roomId, key, value, etag) => {
    if (!STATE_KEY.test(key)) throw new Error('bad state key');
    return writeJson(stateKey(roomId, key), value, etag);
  },
  blob: async (key, range) => (await get(key, { access: 'private', useCache: false, ...(range ? { headers: { range } } : {}) })) as never,
  putFile: async (key, body, contentType) => {
    await put(key, typeof body === 'string' ? body : Buffer.from(body), { access: 'private', contentType, addRandomSuffix: false, allowOverwrite: false });
  },
  receipts: async () => {
    const paths: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix: 'writers/inbox/', cursor, limit: 1000 });
      for (const b of page.blobs) if (b.pathname.endsWith('/receipt.json')) paths.push(b.pathname);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return (await Promise.all(paths.map(readReceipt))).filter((r): r is Receipt => !!r);
  },
};
