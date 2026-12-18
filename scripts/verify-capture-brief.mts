// Plain-Node check for the actionable Capture brief (lib/capture-brief.ts briefCards). Synthetic data only.
//   node scripts/verify-capture-brief.mts
const B = await import('../lib/capture-brief.ts');
let pass = 0, fail = 0;
const check = (name: string, ok: unknown, info?: unknown) => { if (ok) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`  FAIL ${name}`, JSON.stringify(info ?? '').slice(0, 500)); } };
const today = '2026-12-18';
const opp = (id: string, o: Record<string, unknown> = {}) => ({ id, kind: 'bid', source: 'manual', lane: 'feed', title: `Sample bid ${id}`, description: '', buyer: 'Sample County · Purchasing', incumbent: 'n/a', award: '', end: '2027-03-01', fit: 70, why: '', next: '', link: `https://example.gov/${id}`, due: '2026-12-23', ...o });
const rec = {
  updated: today, entity: {}, lanes: [], opportunities: [], log: [], feed: [], milestones: [],
  readiness: [
    { id: 'r1', title: 'Registration', state: 'active', needsSam: false, start: '2026-12-01', end: '2026-12-30', now: '', steps: [{ t: 'Sign the form', who: 'operator' }, { t: 'Upload W-9', who: 'operator' }, { t: 'Draft letter', who: 'claude' }] },
    { id: 'r2', title: 'Portal access', state: 'blocked', needsSam: false, start: '2026-12-01', end: '2026-12-30', now: '', blocker: 'Ticket open with the help desk' },
    { id: 'r3', title: 'Old item', state: 'dropped', needsSam: false, start: '2026-12-01', end: '2026-12-30', now: '', steps: [{ t: 'Ignore me', who: 'operator' }] },
  ],
  bids: [opp('b1'), opp('b2', { fit: 90, due: '2027-01-20' }), opp('b3', { due: '2026-12-01' })],
  decisions: { b1: { d: 'bid', title: 'Sample bid b1', by: 'op', at: '2026-12-16T00:00:00Z' } },
} as never;
const rfps = [{ id: 'x', capture_id: 'b1', name: 'County RFP 12', facts: [{ id: 'due', group: 'dates', k: 'Proposals due', v: 'Noon Dec 23', page: 5, quote: 'q' }], flags: [{ id: 'f', text: 'Start date conflict between pages.', facts: ['due'] }], checked: { passed: 1, of: 1 } }];
const lanes = [{ id: 'a', name: 'Lane A', private: false, file: 'a', waiting_on_you: true }, { id: 'b', name: 'Lane B', private: false, file: 'b', waiting_on_you: false }];
const chamber = [{ id: 'c1', name: 'Helix voice', state: 'degraded' }, { id: 'c2', name: 'Blob', state: 'operational' }];

const brief = B.buildBrief(rec, [], [], today, { rfps: rfps as never, lanes: lanes as never, chamber });
const cards = brief.cards ?? [];
const kinds = cards.map((c) => c.kind);
check('sections kept for the email and Helix', brief.sections.length === 5 && typeof brief.headline === 'string');
check('order: due, you, blocked, calls, lanes, eng', JSON.stringify(kinds) === JSON.stringify(['due', 'you', 'blocked', 'call', 'lanes', 'eng']), kinds);
const due = cards[0];
check('due card: the bid you called, with the Reader highlight and cite', due.opp === 'b1' && due.highlight?.cite === 'p. 5' && /conflict/.test(due.highlight.text) && /checked facts/.test(due.why), due);
check('due card asks Helix to brief from the Reader, with page cites', /Brief me on County RFP 12/.test(due.ask) && /page cites/.test(due.ask));
check('due card: no Bid/Watch buttons (already called)', !due.decide);
const you = cards[1];
check('you card: only operator steps, open ones, of live items', you.item === 'r1' && JSON.stringify(you.steps) === JSON.stringify(['Sign the form', 'Upload W-9']), you);
check('blocked card says the blocker', cards[2].item === 'r2' && /help desk/.test(cards[2].why));
const call = cards[3];
check('call card: undecided, not past due, decide buttons, Reader order offered', call.opp === 'b2' && call.decide === true && /Reader/.test(call.send ?? '') && call.link?.external === true, call);
check('past-due bid is not a call', !cards.some((c) => c.opp === 'b3'));
check('lanes card counts waiting lanes and links Mission Control', cards[4].title.startsWith('1 of 2') && cards[4].link?.href === '/console/enterprise/mission');
check('engineering card names what is not operational', /1 part not operational/.test(cards[5].title) && /Helix voice/.test(cards[5].why) && cards[5].link?.href === '/console/enterprise/swis');
check('every card has an Ask', cards.every((c) => c.ask.length > 20));
check('every send is a draft order, never an action', cards.filter((c) => c.send).every((c) => /^Draft /.test(c.send!)));
const bare = B.buildBrief(rec, [], [], today);
check('without other rooms: no lanes or engineering cards', !(bare.cards ?? []).some((c) => c.kind === 'lanes' || c.kind === 'eng'));
check('without the Reader: ask is a plain question', /What do we know about/.test((bare.cards ?? []).find((c) => c.opp === 'b2')!.ask));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
