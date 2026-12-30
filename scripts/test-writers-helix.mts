// Tests for Helix in the Writer's Room: access, tenant separation, the daily cap, quote and scene checks, opening lines.
// Synthetic room and people; no server, no network, no model.   node scripts/test-writers-helix.mts
import type { ReadScript, RoomManifest } from '../lib/writers-core.ts';
import type { Viewer } from '../lib/session.ts';
import { HELIX_DAY_CAP, checkAnswer, hasStrayQuote, readThread, roomContext, roomLine, shelfLine, validateAsk, type Thread } from '../lib/writers-helix.ts';
import { failure, helixGET, helixPOST, type HelixCall, type HelixDeps } from '../lib/writers-helix-handlers.ts';
let ok = true, n = 0;
const check = (c: boolean, what: string) => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); ok &&= c; };
const A = 'a'.repeat(12), B = 'b'.repeat(12);
const room = (roomId: string, title: string) => ({ schema: 'writers.room/1', roomId, title, kind: 'film', pages: 3, setting: 'A porch', summary: 'S', receipt_sha256: 'SECRETSHA', scenes: [{ n: 1, act: 0, title: 'PORCH', start_s: 0, end_s: 9, lines: 2 }, { n: 2, act: 0, title: 'BAR', start_s: 9, end_s: 20, lines: 1 }], characters: [{ id: 'al', name: 'Al', note: 'tired', lines: 5, voice: 'v' }, { id: 'bo', name: 'Bo', note: 'loud', lines: 2, voice: 'v' }], read: { title: '', duration_s: 20, narration: true, chapters: [] }, copilot: [], covers: [], corrections: [], foley: [], press: [], acts: [] }) as unknown as RoomManifest;
const S: ReadScript = { schema: 'writers.script/1', characters: [], lines: [{ i: 0, scene: 1, kind: 'direction', who: ['narrator'], text: 'Al waits.', start: 0, end: 1 }, { i: 1, scene: 1, kind: 'line', who: ['al'], text: 'You came back for the house, not me.', start: 1, end: 2 }] };
const M = room(A, 'Porch');

check(roomContext(M, S) === roomContext(M, S) && roomContext(M, S).includes('AL: You came back') && !roomContext(M, S).includes('SECRETSHA'), 'context: stable, speakers named, no receipt');
check(roomContext(M, null).includes('not available'), 'context: no script says so');
check(!hasStrayQuote('He says “You came back for the house, not me.”', S) && hasStrayQuote('He says "you came back for me at last"', S) && !hasStrayQuote('A "small" word', S), 'quotes: real passes, invented is marked, single words ignored');
const a = checkAnswer({ answer: ' Hi ', scene: 9, note: { text: 'Slower', scene: 2 } }, M, S)!;
check(a.text === 'Hi' && a.scene === null && a.note?.scene === 2, 'answer: a scene that does not exist is dropped');
check(checkAnswer({ answer: '' }, M, S) === null && checkAnswer('x', M, S) === null && checkAnswer({ answer: 'x', scene: 1, note: { text: 'n', scene: 1 } }, null, null)!.note === null, 'answer: empty refused; no offers outside a room');
check(!validateAsk({ surface: 'room', question: 'x' }).ok && !validateAsk({ surface: 'shelf', question: ' ' }).ok && !validateAsk({ surface: 'shelf', question: 'x'.repeat(1001) }).ok && !validateAsk({ surface: 'admin', question: 'x' }).ok, 'ask: bad input refused');
check(shelfLine([], 3).startsWith('Send me') && shelfLine([{ title: 'T', released: false, step: 'Casting', job: 'running' }], 2) === 'T is in production: casting.' && shelfLine([{ title: 'T', released: false, step: 'Table read', job: 'review' }], 0).includes('final listen'), 'shelf line: says what is true');
const MS = { ...M, read: { ...M.read, script: { path: 'script.json' } } } as RoomManifest;
check(!roomLine(M, 'owner').includes('I’ve read') && roomLine(MS, 'owner').startsWith('I’ve read'), 'room line: claims to have read the pages only when it has them');
check(roomLine(MS, 'owner').includes('Al and Bo') && roomLine(MS, 'reviewer').includes('note for the writer'), 'room line: per role');

// a book's first edit: Helix knows the edit, offers no scene, and quotes are checked against it
const BOOK = { ...M, kind: 'book', scenes: [], characters: [], edit: { version: '1.0', words: 1, choices: [{ line: 14, title: 'Where is the Bible?', pages: 'p. 9', issue: 'Two places.', options: [{ key: 'A', text: 'On the desk beside her photograph.' }], recommended: 'A' }], notesIntro: '', notes: [{ line: 1, id: 'T01', kind: 'ask', pages: '2', topic: 'Who', issue: 'Unclear.', proposal: 'Say it.' }], continuityIntro: '', continuity: [{ title: 'People', head: ['Who'], rows: [['Paige']] }], asks: [] } } as unknown as RoomManifest;
const bc = roomContext(BOOK, null), ba = checkAnswer({ answer: 'It says "on the desk beside her photograph".', scene: 1, note: null }, BOOK, null)!;
check(bc.includes('Where is the Bible?') && bc.includes('T01') && bc.includes('Paige') && !bc.includes('SECRETSHA') && !ba.checkQuote && ba.scene === null && checkAnswer({ answer: '"a line that is not there"', scene: null, note: null }, BOOK, null)!.checkQuote, 'book: knows the edit, no scenes, quotes checked');
check(roomLine(BOOK, 'owner').includes('1 choices') === false && !roomLine(BOOK, 'owner').includes('every page'), 'book: opening line claims only the edit');

// ---- handlers
const store = new Map<string, { value: Thread; etag: string }>(); let e = 0;
const reports: string[] = []; let seen: Parameters<HelixCall>[0][] = []; let who: Viewer | null = null; let fail = false; let revoked = false;
const V = (email: string, staff = false) => ({ email, staff: staff ? { name: 'S' } : null }) as unknown as Viewer;
const usage = { model: 'm', input_tokens: 1, output_tokens: 1, cache_read: 0, cache_write: 0, usd_est: 0.77, seconds: 1 };
let now = Date.parse('2026-12-30T15:00:00Z');
const d: HelixDeps = {
  viewer: async () => who, canOpen: async (v, r) => !!v.staff || (v.email === 'w@x.co') || (v.email === 'rev@x.co' && r === A && !revoked), canEdit: async (v) => v.email === 'w@x.co',
  manifest: async (r) => room(r, r === A ? 'Porch' : 'Other'), script: async () => S,
  notes: async () => [{ id: '1', text: 'WRITER PRIVATE', by: 'w@x.co', at: 'x' }, { id: '2', text: 'MINE', by: 'rev@x.co', at: 'x' }],
  labels: async () => (m) => m.split('@')[0], shelf: async () => [{ title: 'Porch', released: true, step: null, job: null }],
  readThread: async (m) => store.get(m) ?? null, writeThread: async (m, t, etag) => { if ((store.get(m)?.etag ?? null) !== etag) return 'conflict'; store.set(m, { value: structuredClone(t), etag: String(++e) }); return 'ok'; },
  call: async (x) => { seen.push(x); if (fail) throw new Error('down'); return { raw: { answer: `re ${x.question}`, scene: 1, note: null }, usage }; }, now: () => now, report: (w) => void reports.push(w),
};
const post = (b: unknown, h: Record<string, string> = {}) => helixPOST(new Request('https://g.io/api', { method: 'POST', headers: { origin: 'https://g.io', host: 'g.io', 'content-type': 'application/json', ...h }, body: JSON.stringify(b) }), d);
const inRoom = (question: string, roomId = A) => post({ surface: 'room', roomId, question });
check((await inRoom('q')).status === 401 && (await post({ surface: 'shelf', question: 'q' }, { origin: 'https://evil.io' })).status === 403, 'signed out 401; other origin 403');
who = V('stranger@x.co');
check((await inRoom('q')).status === 404 && seen.length === 0, 'someone without the room never reaches the model');
check((await post({ surface: 'upload', question: 'q' })).status === 200 && seen[0].context === null, 'a new writer with nothing yet can ask on the upload page'); seen = [];
who = V('w@x.co');
const r1 = await inRoom('one'); const j1 = await r1.json();
check(r1.status === 200 && j1.turn.a.text === 're one' && j1.turn.a.scene === 1 && !JSON.stringify(j1).includes('0.77'), 'writer: answered; cost never reaches the page');
check(seen[0].facts.includes('WRITER PRIVATE') && seen[0].facts.includes('MINE') && seen[0].context!.includes('AL:'), 'writer: Helix knows the script and everyone’s notes');
await inRoom('two', B); await inRoom('three');
check(seen[2].history.length === 1 && seen[2].history[0].q === 'one', 'history: another script’s talk is never sent');
await post({ surface: 'shelf', question: 'four' });
check(seen[3].context === null && seen[3].facts.includes('Porch: room open'), 'shelf: projects, no script');
who = V('rev@x.co'); await inRoom('r');
check(!seen[4].facts.includes('WRITER PRIVATE') && seen[4].facts.includes('MINE') && seen[4].history.length === 0, 'reviewer: only their own notes, their own thread');
const get = async () => (await (await helixGET(new Request('https://g.io/api'), d)).json()).turns as { q: string }[];
check((await get()).length === 1, 'thread: a person sees only their own'); revoked = true;
check((await get()).length === 0 && (await inRoom('again')).status === 404, 'a revoked reviewer loses the room and its answers');
who = V('w@x.co'); fail = true;
check((await inRoom('boom')).status === 502 && !(await get()).some((t) => t.q === 'boom'), 'model down: plain error, no blank turn'); fail = false;
check(reports.length === 1 && !reports[0].includes('boom') && failure(Object.assign(new Error('400 {"text":"SCRIPT LINE"}'), { status: 400 })) === 'Error 400' && failure(new Error('stopped: refusal')) === 'Error stopped: refusal', 'failures report their kind, never the words');
for (let i = readThread(store.get('w@x.co')!.value).exchanges.length; i < HELIX_DAY_CAP; i++) await inRoom(`f${i}`);
const calls = seen.length;
check((await inRoom('over')).status === 429 && seen.length === calls, 'daily cap refuses before the model'); now += 25 * 3600_000;
check((await inRoom('next day')).status === 200, 'cap clears the next day');
store.clear(); await Promise.all([inRoom('p1'), inRoom('p2')]);
check((await get()).length === 2, 'two questions at once both keep');
console.log(ok ? `\nALL ${n} PASS` : '\nFAILED'); if (!ok) process.exit(1);
