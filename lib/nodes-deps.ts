// The real I/O behind the Enterprise shared task list (server only, DEV ONLY). Private Vercel Blob, confined to
// enterprise-dev/nodes/ by a hard key guard: this module cannot read or write any other key (Writer's Room, accounts,
// rooms, Mission Control). Preview and Production share one Blob store, so the prefix IS the isolation; the endpoint
// also refuses every call on a production deployment (VERCEL_ENV=production), whatever the env holds.
import 'server-only';
import { list } from '@vercel/blob';
import { readJson, writeJson } from '@/lib/writers-accounts-deps';
import { TASK_PREFIX, NODE_ENV_NAMES, type NodesDeps } from '@/lib/nodes-core';

const KEY = /^enterprise-dev\/nodes\/(?:tasks\/tk[a-z0-9]{14}|nodes\/node_[a-z0-9-]{3,40}|index)\.json$/;
function guard(key: string): string {
  if (!KEY.test(key)) throw new Error('nodes: key outside enterprise-dev/nodes/');
  return key;
}

export const nodesDeps: NodesDeps = {
  env: (name) => (NODE_ENV_NAMES.includes(name) ? process.env[name] || undefined : undefined),
  isProduction: () => process.env.VERCEL_ENV === 'production',
  read: async (key) => {
    const r = await readJson(guard(key));
    return r ? { value: r.json, etag: r.etag } : null;
  },
  write: (key, value, etag) => writeJson(guard(key), value, etag),
  listTaskKeys: async () => {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix: TASK_PREFIX, cursor, limit: 1000 });
      for (const b of page.blobs) if (KEY.test(b.pathname) && b.pathname.startsWith(TASK_PREFIX)) keys.push(b.pathname);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return keys;
  },
};
