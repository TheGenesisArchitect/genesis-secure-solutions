// Checks for the Helix Notes room's pure logic (lib/helix-notes-room.ts): a note becomes a well-formed work order,
// notes land in the right column, nothing old sinks. Run: node scripts/verify-helix-notes.mts
const R = await import('../lib/helix-notes-room.ts');
let pass = 0, fail = 0;
const check = (name: string, ok: boolean, got?: unknown) => { if (ok) pass++; else { fail++; console.log(`FAIL ${name}`, got ?? ''); } };
const now = Date.parse('2026-12-18T15:00:00Z');
const base = { chapter: null, created_at: '2026-12-17T10:00:00Z', updated_at: '2026-12-17T10:00:00Z' };
const q = { ...base, id: 'q', kind: 'question', text: 'What does the sample library cost per month?', status: 'new', work: null };
const planned = { ...base, id: 'p', kind: 'idea', text: 'Show render cost on each shot', status: 'drafted', created_at: '2026-12-01T10:00:00Z',
  work: { title: 'Per-shot render cost chip', area: 'Studio', acceptance: ['Each shot shows its GPU cost', 'Totals match the ledger'], steps: ['a'] } };
const oos = { ...base, id: 'o', kind: 'risk', text: 'Weather', status: 'drafted', work: { title: 'Out of scope', area: 'Other' } };
const sent = { ...base, id: 's', kind: 'action_item', text: 'Fix it', status: 'accepted', work: { order: { id: 'HX-ENTERPRI-1218-AAA', project: 'enterprise', lane: '', at: '', by: 'Op', prev: 'new' } } };
const done = { ...base, id: 'd', kind: 'idea', text: 'x', status: 'dismissed', work: null };

const o1 = R.orderFromNote(planned as never);
check('a planned note uses its plan title and checks', o1.title === 'Per-shot render cost chip' && o1.done_when === 'Each shot shows its GPU cost; Totals match the ledger' && o1.lane === 'production', o1);
const o2 = R.orderFromNote(q as never);
check('an unplanned question still makes a valid order', /^Question: What does/.test(o2.title) && /answered/.test(o2.done_when) && o2.lane === 'planning', o2);
check('an "Out of scope" plan is not used as the order', /^Risk: Weather/.test(R.orderFromNote(oos as never).title));
check('order fields fit the engine limits', o2.title.length <= 150 && o2.done_when.length <= 300);
check('lanes are valid engine lanes', [o1, o2].every((o) => (R.LANES as readonly string[]).includes(o.lane)));

const none = new Map();
const g = R.groupNotes([q, planned, oos, sent, done] as never, none);
check('new and drafted notes need a move', g.move.map((n: { id: string }) => n.id).join() === 'p,q,o', g.move.map((n: { id: string }) => n.id));
check('a note sent to an agent sits with the agent', g.agent.length === 1 && g.agent[0].id === 's');
check('dismissed is done', g.done.length === 1);
const g2 = R.groupNotes([sent] as never, new Map([['HX-ENTERPRI-1218-AAA', { order: 'HX-ENTERPRI-1218-AAA', state: 'done' }]]));
check('when its order is done the note comes back to finish', g2.progress.length === 1);
check('order line: not in the snapshot yet', /reaches Mission Control/.test(R.orderLine(sent.work.order as never, undefined)));
check('order line: draft waits for approval', /waiting for the operator/.test(R.orderLine(sent.work.order as never, { order: 'x', state: 'draft' })));
check('headline counts the untouched week-old notes', /1 untouched over 7 days/.test(R.notesHeadline(g, now)), R.notesHeadline(g, now));
check('age in days', R.ageDays('2026-12-11T15:00:00Z', now) === 7);
console.log(`${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
