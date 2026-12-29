// Publish the Writer's Room engine bundle the dispatcher's cloud machines download at start (private Blob
// writers/engine/<version>.tgz + writers/engine/current.json). The engine lives in its own private folder, never in this
// public repository; the machine gets a 4-hour signed link to the bundle, nothing else.
//   node --env-file=.env.local scripts/writers-engine.mjs <writers-room-pilot dir> [--dry]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { put } from '@vercel/blob';

const root = process.argv[2];
if (!root || !existsSync(path.join(root, 'engine', 'worker.py'))) { console.error('usage: writers-engine.mjs <writers-room-pilot dir> [--dry]'); process.exit(2); }
// the same file set the local offload ships (engine code + fonts), never scripts, runs or secrets
const FILES = ['worker.py', 'fix_asr.py', 'fix_phon.py', 'voice_lexicon.py', 'costs_v1.py', 'worker_pod.sh', 'direct_llm.py', 'gsm_parse.py', 'gsm_format.py',
  'table_read.py', 'cast.py', 'rw.mjs', 'cover.py', 'room_package.py', 'room_check.py', 'review_pod.py', 'reviewer.py', 'review_config.json',
  'fallback_engines.py', 'voice_blind.py', 'room_upload.mjs', 'voice_library.json', 'voice_dna.py'].map((f) => `engine/${f}`);
const list = [...FILES, 'assets/fonts'];
const missing = list.filter((f) => !existsSync(path.join(root, f)));
if (missing.length) { console.error(`missing: ${missing.join(', ')}`); process.exit(1); }
const out = path.join(mkdtempSync(path.join(tmpdir(), 'wr-engine-')), 'engine.tgz');
const tar = process.platform === 'win32' ? 'C:/Windows/System32/tar.exe' : 'tar';
execFileSync(tar, ['-czf', out.replace(/\\/g, '/'), '-C', root.replace(/\\/g, '/'), ...list], { stdio: 'inherit' });
const buf = readFileSync(out);
const sha = createHash('sha256').update(buf).digest('hex');
const version = `${new Date().toISOString().slice(0, 10)}-${sha.slice(0, 10)}`;
console.log(`bundle ${version}: ${list.length} entries, ${(statSync(out).size / 1048576).toFixed(1)} MB`);
if (process.argv.includes('--dry')) process.exit(0);
const pathname = `writers/engine/${version}.tgz`;
await put(pathname, buf, { access: 'private', contentType: 'application/gzip', addRandomSuffix: false, allowOverwrite: true });
await put('writers/engine/current.json', JSON.stringify({ version, pathname, sha256: sha, bytes: buf.length, at: new Date().toISOString() }, null, 2),
  { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
console.log(`published ${pathname} and pointed current.json at it`);
