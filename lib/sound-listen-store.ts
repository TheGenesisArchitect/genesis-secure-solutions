// Sound Suite listening + blind scoring: private Blob reads and the one write (server only). Pure rules in sound-listen.ts.
import { get, head, put } from '@vercel/blob';
import { manifestKey, scoresKey, sealedKey, type MediaManifest, type Reveal, type Submission, keyMapping } from '@/lib/sound-listen';

// Manifest cache per instance keyed by the Blob's ETag (a video seek fires many range requests; each costs one 304).
const mcache = new Map<string, { etag: string; doc: MediaManifest }>();
export async function loadManifest(slug: string): Promise<MediaManifest | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  const hit = mcache.get(slug);
  try {
    const res = await get(manifestKey(slug), { access: 'private', useCache: false, ...(hit ? { ifNoneMatch: hit.etag } : {}) });
    if (res?.statusCode === 304 && hit) return hit.doc;
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const doc = JSON.parse(await new Response(res.stream).text()) as MediaManifest;
    mcache.set(slug, { etag: res.blob.etag, doc });
    return doc;
  } catch {
    return hit?.doc ?? null;
  }
}

async function json<T>(key: string): Promise<T | null> {
  try {
    const res = await get(key, { access: 'private', useCache: false });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return JSON.parse(await new Response(res.stream).text()) as T;
  } catch { return null; }
}

// A submission is write-once, so a positive answer can be cached for the life of the instance.
const scored = new Set<string>();
export async function isSubmitted(slug: string, set: string): Promise<boolean> {
  const k = scoresKey(slug, set);
  if (scored.has(k)) return true;
  const h = await head(k).catch(() => null);
  if (h) scored.add(k);
  return Boolean(h);
}
export async function loadSubmission(slug: string, set: string): Promise<Submission | null> {
  const s = await json<Submission>(scoresKey(slug, set));
  if (s) scored.add(scoresKey(slug, set));
  return s;
}
/** Write once: a second submit (or a race) fails instead of overwriting scores someone already saw the key for. */
export async function saveSubmission(s: Submission): Promise<'ok' | 'exists'> {
  if (await isSubmitted(s.production, s.set_id)) return 'exists';
  try {
    await put(scoresKey(s.production, s.set_id), JSON.stringify(s), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false });
    scored.add(scoresKey(s.production, s.set_id));
    return 'ok';
  } catch (e) {
    // allowOverwrite:false refuses an existing pathname (a concurrent submit won the race)
    if (/exist/i.test(String((e as Error)?.message)) || (await head(scoresKey(s.production, s.set_id)).catch(() => null))) return 'exists';
    throw e;
  }
}

/** The sealed key, read ONLY after a submission exists (callers check first; this re-checks). */
export async function loadReveal(slug: string, set: string, letters: string[]): Promise<Reveal | null> {
  if (!(await isSubmitted(slug, set))) return null;
  const [key, level, media] = await Promise.all([json<unknown>(sealedKey(slug, set, 'key')), json<unknown>(sealedKey(slug, set, 'level_per_letter')), json<unknown>(sealedKey(slug, set, 'media'))]);
  return { key, mapping: keyMapping(key, letters), level_per_letter: level, media };
}
