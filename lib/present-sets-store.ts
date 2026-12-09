// Presentation sets storage: one private Blob per operator, missioncontrol/present_sets/<userId>.json. Server only.
// Read on every presentation poll (cached per user by the Blob's ETag, so an unchanged file costs one 304).
import { get, put } from '@vercel/blob';
import { cleanDoc, emptyDoc, type PresentSetsDoc } from '@/lib/present-sets';

const key = (userId: string) => `missioncontrol/present_sets/${userId.replace(/[^a-zA-Z0-9-]/g, '')}.json`;
const cache = new Map<string, { etag: string; doc: PresentSetsDoc }>();

export async function loadSets(userId: string): Promise<PresentSetsDoc> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return emptyDoc();
  const hit = cache.get(userId);
  try {
    const res = await get(key(userId), { access: 'private', useCache: false, ...(hit ? { ifNoneMatch: hit.etag } : {}) });
    if (res?.statusCode === 304 && hit) return hit.doc;
    if (!res || res.statusCode !== 200 || !res.stream) return emptyDoc();
    const doc = cleanDoc(JSON.parse(await new Response(res.stream).text())) ?? emptyDoc();
    cache.set(userId, { etag: res.blob.etag, doc });
    return doc;
  } catch {
    return hit?.doc ?? emptyDoc();   // unreadable = what we last knew, else nothing shown (fail closed)
  }
}

export async function saveSets(userId: string, doc: PresentSetsDoc): Promise<PresentSetsDoc> {
  const out = { ...doc, rev: doc.rev + 1 };
  await put(key(userId), JSON.stringify(out), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 });
  cache.delete(userId);
  return out;
}
