// Sound Laboratory: private Blob reads and the one write (server only). Pure rules in sound-lab.ts.
import { get, head, put } from '@vercel/blob';
import { getViewer } from '@/lib/session';
import { labKeyMapping, labManifestKey, labScoresKey, labSealedKey, type LabReveal, type LabSubmission } from '@/lib/sound-lab';
import type { LabDeps } from '@/lib/sound-lab-handlers';

let cache: { etag: string; doc: unknown } | null = null;
async function loadLab(): Promise<unknown> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  try {
    const res = await get(labManifestKey(), { access: 'private', useCache: false, ...(cache ? { ifNoneMatch: cache.etag } : {}) });
    if (res?.statusCode === 304 && cache) return cache.doc;
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const doc = JSON.parse(await new Response(res.stream).text());
    cache = { etag: res.blob.etag, doc };
    return doc;
  } catch {
    return cache?.doc ?? null;
  }
}

async function json<T>(key: string): Promise<T | null> {
  try {
    const res = await get(key, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return JSON.parse(await new Response(res.stream).text()) as T;
  } catch { return null; }
}

const scored = new Set<string>();
async function isSubmitted(set: string): Promise<boolean> {
  const k = labScoresKey(set);
  if (scored.has(k)) return true;
  const h = await head(k).catch(() => null);
  if (h) scored.add(k);
  return Boolean(h);
}
async function loadSubmission(set: string): Promise<LabSubmission | null> {
  const s = await json<LabSubmission>(labScoresKey(set));
  if (s) scored.add(labScoresKey(set));
  return s;
}
/** Write once: a second submit (or a race) fails instead of overwriting scores someone already saw the key for. */
async function saveSubmission(s: LabSubmission): Promise<'ok' | 'exists'> {
  if (await isSubmitted(s.set_id)) return 'exists';
  try {
    await put(labScoresKey(s.set_id), JSON.stringify(s), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false });
    scored.add(labScoresKey(s.set_id));
    return 'ok';
  } catch (e) {
    if (/exist/i.test(String((e as Error)?.message)) || (await head(labScoresKey(s.set_id)).catch(() => null))) return 'exists';
    throw e;
  }
}
async function loadReveal(set: string, letters: string[]): Promise<LabReveal | null> {
  if (!(await isSubmitted(set))) return null;
  const key = await json<unknown>(labSealedKey(set));
  return key == null ? null : { key, mapping: labKeyMapping(key, letters) };
}

export const labDeps: LabDeps = {
  viewer: async () => { const v = await getViewer(); return v ? { userId: v.userId, staff: v.staff } : null; },
  manifest: loadLab, submission: loadSubmission, save: saveSubmission, reveal: loadReveal,
  blob: async (key, range) => (await get(key, { access: 'private', useCache: false, ...(range ? { headers: { range } } : {}) })) as never,
};
