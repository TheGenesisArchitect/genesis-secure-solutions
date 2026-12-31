import assert from 'node:assert/strict';
import { questionsGET, questionsPOST, type QDeps } from '../lib/writers-questions-handlers.ts';
import { answerMeaning, questionsEmail, readQuestions, readSuggestions, roomQueue, writerQuestions } from '../lib/writers-questions.ts';
import type { RoomManifest } from '../lib/writers-core.ts';
let n = 0; const t = async (name: string, f: () => unknown) => { try { await f(); n++; } catch (e) { console.error('FAIL', name); throw e; } };
const ROOM = 'z229jbjwc8cj2he8zhnk', cor = (line: number) => ({ line, scene: 1, who: [], script: `s${line}`, read_as: 'r', why: '', writer_to_confirm: true });
const m = { roomId: ROOM, title: 'A Book', corrections: [1, 2, 3, 4, 5].map(cor), edit: { choices: [{ line: 1, title: 'Which storm', options: [{ key: 'A', text: 'Hugo' }, { key: 'B', text: 'None' }] }], notes: [{ line: 2, id: 'T02', topic: 'Who', pages: '9', proposal: 'Say who' }, { line: 3, id: 'T05', topic: 'Part Two', pages: '100', proposal: 'Add one' }], asks: [{ line: 4, q: 'Credit?' }] } } as unknown as RoomManifest;
let store: unknown = null, tag = 0, conflicts = 0, mails: { to: string; subject: string; html: string; text: string }[] = [], told: string[] = [], failMail = false, now = Date.parse('2027-01-02T15:00:00Z');
let answers: Record<string, { decision: 'ok' | 'change'; note?: string; at?: string }> = {};
const V = (email: string, staff = false) => ({ email, staff: staff ? { name: 'S' } : null }) as never;
const dep = (v: unknown): QDeps => ({
  viewer: async () => v as never, canEdit: async (x) => !!(x as { staff: unknown }).staff || (x as { email: string }).email === 'w@x.co', manifest: async (id) => (id === ROOM ? m : null),
  read: async () => (store ? { value: structuredClone(store), etag: String(tag) } : null),
  write: async (_r, d, e) => { if (conflicts-- > 0) { return 'conflict'; } if ((store ? String(tag) : null) !== e) return 'conflict'; store = structuredClone(d); tag++; return 'ok'; },
  corrections: async () => answers, writer: async () => ({ email: 'w@x.co', firstName: 'Cas' }), rooms: async () => [ROOM],
  send: async (to, x) => { if (failMail) return { ok: false, error: 'x' }; mails.push({ to, ...x }); return { ok: true }; },
  suggest: async () => ({ questions: [{ line: 3, q: 'What should it say?', help: '', why: 'no words' }, { line: 999, q: 'General?', help: '', why: '' }, { line: 1, q: '', help: '', why: '' }] }),
  answered: async (to) => { told.push(to); }, now: () => now,
});
const W = V('w@x.co'), S = V('s@genovus.io', true), R = V('reviewer@x.co');
const post = async (v: unknown, b: object, h: Record<string, string> = {}) => { const r = await questionsPOST(new Request('https://genovus.io/api/writers/questions', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://genovus.io', host: 'genovus.io', ...h }, body: JSON.stringify({ roomId: ROOM, ...b }) }), dep(v)); return { s: r.status, j: await r.json() }; };
const get = async (v: unknown, q: string) => { const r = await questionsGET(new Request(`https://genovus.io/api/writers/questions?${q}`), dep(v)); return { s: r.status, j: await r.json() }; };

await t('change with no note is Leave it as written, a complete answer', () => { const a = answerMeaning(m, 2, { decision: 'change' })!; assert.equal(a.kind, 'keep'); assert.match(a.means, /Leave it as written/); });
await t('meanings: suggestion, own words, option, own choice, ask, unknown', () => {
  assert.equal(answerMeaning(m, 2, { decision: 'ok' })!.means, 'Use our suggestion: Say who');
  assert.equal(answerMeaning(m, 2, { decision: 'change', note: 'mine' })!.means, 'Their way: mine');
  assert.equal(answerMeaning(m, 1, { decision: 'change', note: 'Option A. yes' })!.means, 'Option A: Hugo They added: yes');
  assert.equal(answerMeaning(m, 1, { decision: 'change', note: 'My own. A flood' })!.means, 'Their own: A flood');
  assert.equal(answerMeaning(m, 4, { decision: 'change', note: 'Cas' })!.means, 'Cas');
  assert.equal(answerMeaning(m, 77, { decision: 'ok' }), null);
});
await t('doors: signed out, reviewer, other origin, writer doing staff work', async () => {
  assert.equal((await post(null, { action: 'answer' })).s, 401);
  assert.equal((await post(R, { action: 'answer', id: 'x', answer: 'y' })).s, 404); assert.equal((await get(R, `r=${ROOM}`)).s, 404);
  assert.equal((await post(S, { action: 'ask', questions: [{ q: 'a' }] }, { origin: 'https://evil.com' })).s, 403);
  for (const a of ['ask', 'remind', 'withdraw', 'handled', 'suggest', 'preview']) assert.equal((await post(W, { action: a, questions: [{ q: 'a' }], id: 'x', keys: ['c:1@'] })).s, 403, a);
  assert.equal((await get(W, 'queue=1')).s, 403); assert.equal(mails.length, 0); assert.equal(store, null);
});
await t('preview sends and stores nothing', async () => { const r = await post(S, { action: 'preview', questions: [{ q: 'A <b>?' }] }); assert.equal(r.j.to, 'w@x.co'); assert.match(r.j.html, /A &lt;b&gt;\?/); assert.equal(mails.length, 0); assert.equal(store, null); });
await t('bad questions refused', async () => { for (const q of [[], [{ q: ' ' }], [{ q: 'a', line: 99 }], Array(11).fill({ q: 'a' })]) assert.equal((await post(S, { action: 'ask', questions: q })).s, 400); });
await t('ask: saved, one email to the writer, opens on the questions, no token in the link', async () => {
  conflicts = 2; const r = await post(S, { action: 'ask', questions: [{ q: 'What should the subtitle say?', line: 3 }, { q: 'One voice or many?' }] });
  assert.deepEqual([r.s, r.j.asked, r.j.emailed], [200, 2, true]); assert.equal(mails.length, 1); assert.equal(mails[0].to, 'w@x.co'); assert.equal(mails[0].subject, 'Two quick questions on A Book');
  assert.ok(mails[0].html.includes(`https://genovus.io/writers/${ROOM}#wr-questions`)); assert.ok(!/[?&]t=/.test(mails[0].html)); assert.ok(readQuestions(store).items.every((x) => x.emailedAt));
});
await t('asking the same thing again sends nothing', async () => { assert.equal((await post(S, { action: 'ask', questions: [{ q: 'one voice or many?' }] })).s, 409); assert.equal(mails.length, 1); });
await t('reminder waits a day', async () => { assert.equal((await post(S, { action: 'remind' })).s, 409); now += 25 * 3600e3; assert.equal((await post(S, { action: 'remind' })).s, 200); assert.match(mails[1].subject, /^Reminder: two quick/); });
await t('the writer sees the questions but never who asked', async () => { const r = await get(W, `r=${ROOM}`); assert.equal(r.j.questions.length, 2); assert.ok(!JSON.stringify(r.j).includes('s@genovus.io')); });
await t('answers record, land in the queue, and tell the asker once at the end', async () => {
  const [a, b] = readQuestions(store).items; assert.equal((await post(W, { action: 'answer', id: a.id, answer: '  ' })).s, 400);
  assert.equal((await post(W, { action: 'answer', id: a.id, answer: 'Homecoming' })).s, 200); assert.equal(told.length, 0);
  let q = (await get(S, 'queue=1')).j.rooms[0]; assert.equal(q.ready[0].means, 'Homecoming'); assert.equal(q.waiting.length, 1);
  await post(W, { action: 'answer', id: b.id, answer: 'One' }); assert.deepEqual(told, ['s@genovus.io']);
  await post(S, { action: 'handled', keys: q.ready.map((x: { key: string }) => x.key) }); q = (await get(S, 'queue=1')).j.rooms[0]; assert.deepEqual(q.ready.map((x: { means: string }) => x.means), ['One']);
  await post(W, { action: 'answer', id: a.id, answer: 'New words' }); q = (await get(S, 'queue=1')).j.rooms[0]; assert.equal(q.ready.length, 1 + (now === now ? 0 : 1));
});
await t('a changed answer comes back into the queue', () => {
  const d = { schema: 'writers.questions/1' as const, items: [], handled: { 'c:2@T1': { by: 's', at: 'x' } } };
  assert.equal(roomQueue(m, { 2: { decision: 'ok', at: 'T1' } }, d).ready.length, 0); assert.equal(roomQueue(m, { 2: { decision: 'ok', at: 'T2' } }, d).ready.length, 1);
  assert.equal(roomQueue(m, { 2: { decision: 'ok', at: 'T1' } }, d).unanswered, 4);
});
await t('email failure is reported, question stays, remind can retry at once', async () => {
  failMail = true; let r = await post(S, { action: 'ask', questions: [{ q: 'Third?' }] }); assert.equal(r.j.emailed, false); assert.ok(r.j.error);
  failMail = false; r = await post(S, { action: 'remind' }); assert.equal(r.j.emailed, true);
});
await t('withdraw hides it and it cannot be answered', async () => { const x = readQuestions(store).items.at(-1)!; assert.equal((await post(S, { action: 'withdraw', id: x.id })).s, 200); assert.equal((await post(W, { action: 'answer', id: x.id, answer: 'a' })).s, 409); assert.ok(!writerQuestions(readQuestions(store)).some((q) => q.id === x.id)); });
await t('Helix drafts are cleaned and never sent by themselves', async () => {
  answers = { 3: { decision: 'change', note: 'add a subtitle', at: 'T' } }; const k = mails.length, r = await post(S, { action: 'suggest' });
  assert.deepEqual(r.j.suggestions.map((x: { q: string; line?: number }) => [x.q, x.line]), [['What should it say?', 3], ['General?', undefined]]); assert.equal(mails.length, k); assert.deepEqual(readSuggestions(null, m), []);
});
await t('email subject cannot carry a line break', () => assert.ok(!/[\r\n]/.test(questionsEmail({ title: 'A\r\nBcc: x', questions: [{ q: 'q' }], url: 'u' }).subject)));
console.log(`writers questions: ${n} checks passed`);
{ const { filedAs, roomSource } = await import('../lib/writers-core.ts'); const e = { applied: { 2: { v: '1.2', did: 'Fixed', at: 'T1' } } } as never;
  assert.deepEqual(filedAs(e, 2, 'T1'), { tag: 'In version 1.2', did: 'Fixed' }); assert.equal(filedAs(e, 2, 'T2').tag, 'Changed since v1.2'); assert.equal(filedAs(e, 3, 'T1').tag, 'With our team');
  const r = { roomId: ROOM, source: { path: 'source/a.pdf' }, source_word: { path: 'source/a.docx', name: 'A.docx' } } as never;
  assert.ok(roomSource(r)!.key.endsWith('a.pdf')); assert.equal(roomSource(r, true)!.name, 'A.docx'); assert.equal(roomSource({ roomId: ROOM, source: { path: 'source/a.pdf' } } as never, true), null);
  console.log('filed answers and the Word copy: 6 checks passed'); }
{ const { roomQueue, emptyQuestions } = await import('../lib/writers-questions.ts');
  const m = (at?: string) => ({ roomId: ROOM, title: 'T', corrections: [{ line: 9 }], edit: { choices: [], asks: [], notes: [{ line: 9, id: 'T09', title: 'x', suggestion: 'y' }], applied: at ? { 9: { v: '1.2', did: 'x', at } } : undefined } }) as never;
  const c = { 9: { action: 'change', note: 'six', at: 'T1' } } as never;
  assert.equal(roomQueue(m(), c, emptyQuestions()).ready.length, 1); assert.equal(roomQueue(m('T1'), c, emptyQuestions()).ready.length, 0); assert.equal(roomQueue(m('T0'), c, emptyQuestions()).ready.length, 1);
  console.log('answers in a published version leave the queue, changed ones return: 3 checks passed'); }
