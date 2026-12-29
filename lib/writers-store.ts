// Writer's Room record store (server only). Routes each record key (writers-store-core.ts) to the writers_records
// table or to private Blob, by WRITERS_STORE:
//   blob  every record in Blob, as before (the default until the cutover is verified)
//   dual  database first; a record the database doesn't have yet is read from Blob and copied in; every database
//         write is mirrored to Blob, so switching back to blob loses nothing
//   db    database only for records (media, manifests and uploads always stay in Blob)
// Callers see one contract: readJson -> { json, etag } | null, writeJson(key, value, etag | null) -> 'ok' | 'conflict'
// (null etag = create-only). Database etags are "db:<version>"; a Blob etag is passed to Blob untouched.
import 'server-only';
import { del, get, list, put, BlobPreconditionFailedError } from '@vercel/blob';
import { adminDb } from '@/lib/supabase/admin';
import { accountOfDoc, dbEtag, isRecordPrefix, kindForPrefix, parseDbEtag, route, storeMode, type StoreMode } from '@/lib/writers-store-core';

export const mode = (): StoreMode => storeMode(process.env.WRITERS_STORE);
const T = 'writers_records';

// ---------------------------------------------------------------- Blob (the original I/O, unchanged)
export async function blobReadJson(key: string): Promise<{ json: unknown; etag: string } | null> {
  try {
    const r = await get(key, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    // Larger JSON is served compressed with a weak ETag (W/"…"), which ifMatch never accepts; the strong form does.
    return { json: JSON.parse(await new Response(r.stream).text()), etag: r.blob.etag.replace(/^W\//, '') };
  } catch {
    return null;
  }
}

export async function blobWriteJson(key: string, value: unknown, etag: string | null): Promise<'ok' | 'conflict'> {
  try {
    await put(key, JSON.stringify(value, null, 2), {
      access: 'private', contentType: 'application/json', addRandomSuffix: false,
      ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }),
    });
    return 'ok';
  } catch (e) {
    if (e instanceof BlobPreconditionFailedError) return 'conflict';
    const now = await blobReadJson(key);
    if (etag ? !now || now.etag !== etag : !!now) return 'conflict';
    throw e;
  }
}

const blobPut = (key: string, value: unknown) =>
  put(key, JSON.stringify(value, null, 2), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });

async function blobList(prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    for (const b of page.blobs) keys.push(b.pathname);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

// ---------------------------------------------------------------- database
type Row = { key: string; doc: unknown; version: number };

async function dbRead(key: string): Promise<Row | null> {
  const { data, error } = await adminDb().from(T).select('key, doc, version').eq('key', key).maybeSingle();
  if (error) throw new Error(`writers store read: ${error.message}`);
  return (data as Row | null) ?? null;
}

function rowFor(key: string, doc: unknown) {
  const r = route(key)!;
  return { key, kind: r.kind, account_id: r.accountId ?? accountOfDoc(r.kind, doc), job_id: r.jobId, doc };
}

async function dbInsert(key: string, doc: unknown): Promise<'ok' | 'conflict'> {
  const { error } = await adminDb().from(T).insert(rowFor(key, doc));
  if (!error) return 'ok';
  if (error.code === '23505') return 'conflict';
  throw new Error(`writers store insert: ${error.message}`);
}

async function dbUpdate(key: string, doc: unknown, version: number): Promise<'ok' | 'conflict'> {
  const { data, error } = await adminDb().from(T)
    .update({ ...rowFor(key, doc), version: version + 1, updated_at: new Date().toISOString() })
    .eq('key', key).eq('version', version).select('version');
  if (error) throw new Error(`writers store update: ${error.message}`);
  return data && data.length === 1 ? 'ok' : 'conflict';
}

async function dbUpsert(key: string, doc: unknown): Promise<void> {
  const cur = await dbRead(key);
  if (!cur) { if ((await dbInsert(key, doc)) === 'ok') return; }
  for (let i = 0; i < 5; i++) {
    const now = await dbRead(key);
    if (now && (await dbUpdate(key, doc, now.version)) === 'ok') return;
  }
  throw new Error('writers store upsert: kept conflicting');
}

/** Copy one Blob record into the database (dual mode, first touch). Returns the row now stored. */
async function adopt(key: string): Promise<Row | null> {
  const b = await blobReadJson(key);
  if (!b) return null;
  await dbInsert(key, b.json);              // a racing adopter may win; either way the row now exists
  return dbRead(key);
}

// ---------------------------------------------------------------- the routed contract
export async function readJson(key: string): Promise<{ json: unknown; etag: string } | null> {
  const m = mode();
  if (m === 'blob' || !route(key)) return blobReadJson(key);
  const row = (await dbRead(key)) ?? (m === 'dual' ? await adopt(key) : null);
  return row ? { json: row.doc, etag: dbEtag(row.version) } : null;
}

export async function writeJson(key: string, value: unknown, etag: string | null): Promise<'ok' | 'conflict'> {
  const m = mode();
  if (m === 'blob' || !route(key)) return blobWriteJson(key, value, etag);
  let res: 'ok' | 'conflict';
  if (etag === null) {
    // create-only: in dual mode a record that exists only in Blob still counts as existing
    if (m === 'dual' && !(await dbRead(key)) && (await blobReadJson(key))) return 'conflict';
    res = await dbInsert(key, value);
  } else {
    const v = parseDbEtag(etag);
    if (v === null) return 'conflict';      // a Blob etag against the database: re-read and retry
    res = await dbUpdate(key, value, v);
  }
  if (res === 'ok' && m === 'dual') await blobPut(key, value);
  return res;
}

/** Unconditional write (reports, the shares doc's mirror, staff tools). */
export async function putRecord(key: string, value: unknown): Promise<void> {
  const m = mode();
  if (m === 'blob' || !route(key)) { await blobPut(key, value); return; }
  await dbUpsert(key, value);
  if (m === 'dual') await blobPut(key, value);
}

export async function deleteRecord(key: string): Promise<void> {
  const m = mode();
  if (m !== 'blob' && route(key)) {
    const { error } = await adminDb().from(T).delete().eq('key', key);
    if (error) throw new Error(`writers store delete: ${error.message}`);
    if (m === 'db') return;
  }
  await del(key).catch(() => {});
}

/** Every record key under a prefix (writers/accounts/, writers/queue/, writers/costs/ ...). In dual mode the union of
 *  both stores, so records not yet adopted are still listed. */
export async function listKeys(prefix: string): Promise<string[]> {
  const m = mode();
  if (m === 'blob' || !isRecordPrefix(prefix)) return blobList(prefix);
  const kind = kindForPrefix(prefix);
  let q = adminDb().from(T).select('key').like('key', `${prefix.replace(/[%_]/g, '\\$&')}%`).limit(10000);
  if (kind) q = q.eq('kind', kind);
  const { data, error } = await q;
  if (error) throw new Error(`writers store list: ${error.message}`);
  const keys = new Set((data ?? []).map((r: { key: string }) => r.key));
  if (m === 'dual') for (const k of await blobList(prefix)) keys.add(k);
  return [...keys].sort();
}
