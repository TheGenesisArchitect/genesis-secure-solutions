// Put a writer's ORIGINAL script into an existing room's asset folder ("Your files"), byte for byte as submitted.
//
//   node --experimental-strip-types scripts/seed-source.mts --room <roomId> --file <local file> [--name "<original name>"] [--write]
//
// Dry run by default: offline, prints the plan (path, type, bytes, sha256, the original name the download keeps).
// --write (operator's session only): uploads to private Blob writers/rooms/<roomId>/media/source/<safe name>, then sets
// the live manifest's `source` field (ETag-guarded; nothing else in the manifest changes). The room serves it only
// through /api/writers/source to people who may open the room. Rooms packaged after 2026-12-13 carry it already.
// BLOB_READ_WRITE_TOKEN comes from the environment, or from .env.local in-process; it is never printed.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';
import { manifestKey, mediaKey, roomSource, ROOM_ID, SOURCE_TYPES, type RoomManifest } from '../lib/writers-core.ts';

const args = process.argv.slice(2);
const die = (s: string): never => { console.error(s); process.exit(1); };
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const roomId = opt('--room') ?? die('--room <roomId> is required');
const file = opt('--file') ?? die('--file <local file> is required');
const write = args.includes('--write');
if (!ROOM_ID.test(roomId)) die(`bad room id: ${roomId}`);
if (!existsSync(file) || !statSync(file).isFile()) die(`no such file: ${file}`);

/** the blob path: source/<safe name><ext>, matching engine/room_package.py source_ref */
export function sourcePath(original: string): string {
  const ext = extname(original).toLowerCase();
  const stem = original.slice(0, original.length - extname(original).length);
  const safe = stem.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 60) || 'script';
  return `source/${safe}${ext}`;
}

const name = (opt('--name') ?? basename(file)).trim().slice(0, 200);
const ext = extname(name).toLowerCase() || extname(file).toLowerCase();
const type = SOURCE_TYPES[ext] ?? die(`not a script type the room keeps (${Object.keys(SOURCE_TYPES).join(', ')}): ${ext || '(none)'}`);
if (extname(file).toLowerCase() !== ext) die(`--name ends in ${ext} but the file is ${extname(file) || '(none)'}`);
const buf = readFileSync(file);
const ref = { path: sourcePath(name), type, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), name };
const check = roomSource({ roomId, source: ref } as unknown as RoomManifest);
if (!check) die(`the room would not serve this path: ${ref.path}`);

console.log(JSON.stringify({ roomId, key: mediaKey(roomId, ref.path), ...ref, mode: write ? 'write' : 'dry run (add --write to upload)' }, null, 1));
if (!write) process.exit(0);

function token(): string | null {
  if (process.env.BLOB_READ_WRITE_TOKEN) return process.env.BLOB_READ_WRITE_TOKEN;
  const f = new URL('../.env.local', import.meta.url);
  if (!existsSync(f)) return null;
  const line = readFileSync(f, 'utf8').split(/\r?\n/).find((l) => /^\s*BLOB_READ_WRITE_TOKEN\s*=/.test(l));
  return line ? line.replace(/^\s*BLOB_READ_WRITE_TOKEN\s*=\s*/, '').replace(/^["']|["']$/g, '').trim() || null : null;
}
const tok = token() ?? die('BLOB_READ_WRITE_TOKEN is not set (environment or .env.local)');
const blob = await import('@vercel/blob');

const r = await blob.get(manifestKey(roomId), { access: 'private', useCache: false, token: tok }).catch(() => null);
if (!r || r.statusCode !== 200 || !r.stream) die(`room ${roomId} has no live manifest`);
const etag = r!.blob.etag.replace(/^W\//, '');
const m = JSON.parse(await new Response(r!.stream).text()) as RoomManifest;
if (m.schema !== 'writers.room/1' || m.roomId !== roomId) die('the manifest is not this room');
if (m.source?.sha256 === ref.sha256) { console.log('already in the room (same sha256); nothing to do'); process.exit(0); }

await blob.put(mediaKey(roomId, ref.path), buf, { access: 'private', contentType: type, addRandomSuffix: false, allowOverwrite: true, token: tok });
try {
  await blob.put(manifestKey(roomId), JSON.stringify({ ...m, source: ref }, null, 1), {
    access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, ifMatch: etag, token: tok,
  });
} catch (e) {
  if (e instanceof blob.BlobPreconditionFailedError) die('the manifest changed while uploading; run again (the file is already in place)');
  throw e;
}
console.log(`done: "${name}" is in room ${roomId}'s files (${ref.path})`);
