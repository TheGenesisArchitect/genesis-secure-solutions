// Seed a room's Character Bible from a studio profile (genovus.character_profile/0.2) as version 0.1, source
// 'studio_seed'. It TRANSFORMS the profile (row references -> scenes, merged ids folded into one person, internal
// questions dropped; only script-grounded content), then runs the same validator every generated bible passes.
// DRY RUN by default: prints a validation report and writes nothing. --write stores it through the room's version
// log (append-only; a writer's later rebuild keeps anything they edit).
//
//   node --experimental-strip-types scripts/seed-bible.mts --room <roomId> --profiles <profiles.json> \
//        [--merge carson=jc --merge helen_s_voice=helen ...] [--manifest manifest.json --script script.json] [--write] [--json out.json]
//
// Without --manifest/--script it reads the room's manifest and read/script.json from private Blob with
// BLOB_READ_WRITE_TOKEN (taken from the environment, or from .env.local in-process; never printed).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { parseScript, manifestKey, mediaKey, stateKey, ROOM_ID, STATE_KEY, type RoomManifest, type ReadScript } from '../lib/writers-core.ts';
import { bibleCtx, measureCast, seedFromProfiles, validateBible } from '../lib/writers-bible.ts';
import { commitSeed, type BibleDeps } from '../lib/writers-bible-handlers.ts';

const args = process.argv.slice(2);
const flag = (k: string) => args.includes(k);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const many = (k: string) => args.flatMap((a, i) => (a === k && args[i + 1] ? [args[i + 1]] : []));
const die = (m: string): never => { console.error(m); process.exit(1); };

const roomId = opt('--room') ?? die('--room <roomId> is required');
if (!ROOM_ID.test(roomId)) die('bad room id');
const profilesPath = opt('--profiles') ?? die('--profiles <file> is required');
const merges: Record<string, string> = {};
for (const m of many('--merge')) { const [a, b] = m.split('='); if (!a || !b) die(`bad --merge ${m} (use a=b)`); merges[a.trim()] = b.trim(); }
const write = flag('--write');

function token(): string | null {
  if (process.env.BLOB_READ_WRITE_TOKEN) return process.env.BLOB_READ_WRITE_TOKEN;
  const f = new URL('../.env.local', import.meta.url);
  if (!existsSync(f)) return null;
  const line = readFileSync(f, 'utf8').split(/\r?\n/).find((l) => /^\s*BLOB_READ_WRITE_TOKEN\s*=/.test(l));
  return line ? line.replace(/^\s*BLOB_READ_WRITE_TOKEN\s*=\s*/, '').replace(/^["']|["']$/g, '').trim() || null : null;
}

const needBlob = write || !opt('--manifest') || !opt('--script');
let blob: typeof import('@vercel/blob') | null = null;
let tok: string | null = null;
if (needBlob) {
  tok = token();
  if (!tok) die('BLOB_READ_WRITE_TOKEN is not set (environment or .env.local)');
  blob = await import('@vercel/blob');
}

async function readJson(key: string): Promise<{ json: unknown; etag: string } | null> {
  const r = await blob!.get(key, { access: 'private', useCache: false, token: tok! }).catch(() => null);
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  return { json: JSON.parse(await new Response(r.stream).text()), etag: r.blob.etag.replace(/^W\//, '') };
}
async function writeJson(key: string, value: unknown, etag: string | null): Promise<'ok' | 'conflict'> {
  try {
    await blob!.put(key, JSON.stringify(value, null, 2), { access: 'private', contentType: 'application/json', addRandomSuffix: false, token: tok!,
      ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }) });
    return 'ok';
  } catch (e) {
    if (e instanceof blob!.BlobPreconditionFailedError) return 'conflict';
    const now = await readJson(key);
    if (etag ? !now || now.etag !== etag : !!now) return 'conflict';
    throw e;
  }
}

const m = (opt('--manifest') ? JSON.parse(readFileSync(opt('--manifest')!, 'utf8')) : (await readJson(manifestKey(roomId)))?.json) as RoomManifest | undefined;
if (!m || m.schema !== 'writers.room/1') die('no writers.room/1 manifest for that room');
if (m!.roomId !== roomId) die(`manifest is for ${m!.roomId}, not ${roomId}`);
const scriptRaw = opt('--script') ? JSON.parse(readFileSync(opt('--script')!, 'utf8')) : m!.read.script?.path ? (await readJson(mediaKey(roomId, m!.read.script.path)))?.json : null;
const script = parseScript(scriptRaw) as ReadScript | null;
if (!script) die('the room has no read/script.json (writers.script/1); the bible is grounded in it');

const profile = JSON.parse(readFileSync(profilesPath, 'utf8'));
const ctx = bibleCtx(m!, script!);
const measured = measureCast(ctx);
const { raw, notes } = seedFromProfiles(profile, ctx, merges);
const at = new Date().toISOString();
const { bible, report } = validateBible(raw, ctx, { generated: false, at, source: 'studio_seed', measured });

// ---------------------------------------------------------------- report
const rawChars = (raw.characters as { id: string; evidence?: unknown[] }[]);
console.log(`Character Bible seed for ${m!.title} (${roomId}) ${write ? '' : '[DRY RUN]'}`);
console.log(`profile characters: ${Object.keys(profile.characters ?? {}).length} -> bible characters: ${Object.keys(bible.characters).length}`);
for (const n of notes) console.log(`  · ${n}`);
for (const c of Object.values(bible.characters)) {
  const r = rawChars.find((x) => x.id === c.id);
  const claims = c.speech.register.length + c.speech.rhythm.length + c.speech.tells.length;
  console.log(`  ${c.name.padEnd(18)} evidence ${String(c.evidence.length).padStart(2)}/${String(r?.evidence?.length ?? 0).padEnd(2)} speech ${claims} arc ${c.arc.length} rel ${Object.keys(c.relationships).length} knows ${c.knows_hides.length} palette ${c.palette.length} questions ${c.questions.length} | ${c.speech.measured?.signature_words.slice(0, 4).join(' · ') ?? ''}`);
}
console.log(`open questions kept: ${bible.open_questions.length}`);
console.log('dropped by the validator:', JSON.stringify(report.dropped));
for (const c of report.checks.slice(0, 40)) console.log(`  ! ${c}`);
const texts: string[] = [];
const walk = (v: unknown, k = ''): void => { if (typeof v === 'string') { if (k !== 'id' && k !== 'characterId') texts.push(v); } else if (Array.isArray(v)) v.forEach((x) => walk(x)); else if (v && typeof v === 'object') for (const [kk, x] of Object.entries(v)) walk(x, kk); };
walk(bible.characters); walk(bible.open_questions); walk(bible.story);
const leak = texts.join('\n');
const ids = m!.characters.map((c) => c.id).filter((id) => /[_\d]/.test(id));
const leaks = [/\br\d{1,4}\b/.test(leak) ? 'row reference' : null, /\bpars(er|ed)\b/i.test(leak) ? 'parser' : null, ...ids.filter((id) => new RegExp(`\b${id}\b`).test(leak)).map((id) => `id ${id}`)].filter(Boolean);
console.log(leaks.length ? `LEAK CHECK: FOUND ${leaks.join(', ')}` : 'leak check: no row numbers, parser words or internal ids in writer-facing text');
if (opt('--json')) { writeFileSync(opt('--json')!, JSON.stringify(bible, null, 2)); console.log(`wrote ${opt('--json')}`); }

if (!write) { console.log('\nDry run only. Add --write to store it as version 0.1 of this room\'s Character Bible.'); process.exit(0); }
const deps = {
  readState: async <T,>(_r: string, k: string) => (STATE_KEY.test(k) ? ((await readJson(stateKey(roomId, k)))?.json as T) ?? null : null),
  readStateTagged: async <T,>(_r: string, k: string) => { const r = await readJson(stateKey(roomId, k)); return r ? { value: r.json as T, etag: r.etag } : null; },
  writeStateIf: (_r: string, k: string, v: unknown, etag: string | null) => writeJson(stateKey(roomId, k), v, etag),
  randomBytes: (n: number) => new Uint8Array(randomBytes(n)),
} as unknown as BibleDeps;
const res = await commitSeed(deps, roomId, bible, at);
if ('error' in res) die(`could not store: ${res.error}`);
console.log(`stored: version ${('doc' in res) ? res.doc.version : '?'} of ${roomId}'s Character Bible`);
