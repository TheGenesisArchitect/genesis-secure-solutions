// Verify the Capture room edit engine (lib/capture-edit.ts) on a SYNTHETIC record (the real one is private and never
// enters this public repo): spoken phrases resolve to the right item and step or ask which one; dates read naturally;
// a repeated yes applies once; undo puts back only what that change did (later log lines survive) and refuses when a
// later change touched the same item; "today" is the date passed in, never the server's UTC date.
// Run: node scripts/verify-capture-edit.mts
const E = await import('../lib/capture-edit.ts');
let pass = 0, fail = 0;
const check = (name: string, ok: unknown, info?: unknown) => { if (ok) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`  FAIL ${name}`, JSON.stringify(info ?? '').slice(0, 400)); } };

const base = {
  updated: '2030-03-01', lanes: [], opportunities: [], feed: [],
  readiness: [
    { id: 'sam', title: 'SAM.gov registration: UEI and CAGE', state: 'blocked', needsSam: false, start: '2030-03-01', end: '2030-04-01', now: 'waiting', blocker: 'Bank letter', steps: [{ t: 'Fix the bank name' }, { t: 'Upload the bank letter' }, { t: 'Entity info', done: '2030-02-20' }] },
    { id: 'local', title: 'City, county and school vendor portals', state: 'active', needsSam: false, start: '2030-03-01', end: '2030-04-15', now: '', steps: [{ t: 'School district: request the vendor form', done: '2030-03-01' }, { t: 'School district: return the form when it arrives' }, { t: 'City W-9' }] },
    { id: 'pp', title: 'Past-performance references', state: 'next', needsSam: false, start: '2030-03-02', end: '2030-03-20', now: '' },
    { id: 'vet', title: 'SBA VetCert as SDVOSB', state: 'later', needsSam: true, start: '2030-04-01', end: '2030-06-01', now: '' },
  ],
  milestones: [{ date: '2030-03-10', title: 'State registration opens', kind: 'event' }],
  log: [{ date: '2030-02-28', what: 'Seed entry' }],
} as never as Parameters<typeof E.planCapture>[1];
const T = '2030-03-05', who = { id: 'u1', name: 'Operator' };
const plan = (a: Record<string, unknown>, r = base) => E.planCapture(a, r, T);
const ok = (p: ReturnType<typeof plan>) => (p.ok ? p : null);

console.log('resolving what was said');
const p1 = ok(plan({ action: 'step_done', step: 'bank letter' }));
check('a step found by a few words, across items', p1?.op.item === 'sam' && p1.op.step === 1, p1);
const p2 = ok(plan({ action: 'step_done', step: 'school form' }));
check('finishing prefers the open step over a finished namesake', p2?.op.item === 'local' && p2.op.step === 1, p2);
const p3 = plan({ action: 'step_done', item: 'local' });
check('an item with several open steps asks which', !p3.ok && (p3.choices?.length ?? 0) === 2, p3);
check('the "SAM" alias finds the SAM card', ok(plan({ action: 'clear_blocker', item: 'SAM' }))?.op.item === 'sam');
check('an unknown item lists the choices', (() => { const p = plan({ action: 'set_status', item: 'zebra', status: 'done' }); return !p.ok && p.choices?.length === 4; })());
check('"in progress" means active', ok(plan({ action: 'set_status', item: 'references', status: 'in progress' }))?.op.state === 'active');
check('an already-done step says so', (() => { const p = plan({ action: 'step_done', item: 'sam', step: 'entity info' }); return !p.ok && /already done/.test(p.error); })());
check('end before start is refused', !plan({ action: 'set_dates', item: 'pp', end: '2030-03-01' }).ok);

console.log('dates');
check('Jan 10 rolls to next year once past', E.parseDate('Jan 10', T) === '2031-01-10');
check('3/20 stays this year', E.parseDate('3/20', T) === '2030-03-20');
check('in 2 weeks', E.parseDate('in 2 weeks', T) === '2030-03-19');
check('March 3rd (just past) stays this year', E.parseDate('March 3rd', T) === '2030-03-03');
check('Feb 30 is unreadable', E.parseDate('Feb 30', T) === null);

console.log('applying and undoing');
let r = base as E.CaptureRecord;
const a = E.applyCapture(r, p1!.op, who, 'c1', p1!.summary, T, new Date('2030-03-06T02:30:00Z')); r = a.rec;
check('"today" is the operator date passed in, not UTC', r.readiness[0].steps![1].done === T && r.updated === T, r.readiness[0].steps![1]);
check('finishing a step logs it', r.log[0].what.includes('Upload the bank letter'));
check('a repeated yes applies once', E.applyCapture(r, p1!.op, who, 'c1', p1!.summary, T).already && r.rev === 1);
const pl = ok(plan({ action: 'log', text: 'Called the SBA' }, r))!; r = E.applyCapture(r, pl.op, who, 'c2', pl.summary, T).rec;
const pd = ok(plan({ action: 'add_date', text: 'Form due', date: 'Mar 12' }, r))!; r = E.applyCapture(r, pd.op, who, 'c3', pd.summary, T).rec;
check('a new date sorts into place', r.milestones.map((m) => m.date).join() === '2030-03-10,2030-03-12');
const u1 = E.undoCapture(r, 'c1', who);
check('undo restores the step and keeps later log lines', !('error' in u1) && !u1.rec.readiness[0].steps![1].done && u1.rec.log.some((x) => x.what === 'Called the SBA') && !u1.rec.log.some((x) => x.what.includes('Upload the bank letter')), u1);
const pc = ok(plan({ action: 'clear_blocker', item: 'sam' }, r))!; r = E.applyCapture(r, pc.op, who, 'c4', pc.summary, T).rec;
const u2 = E.undoCapture(r, 'c1', who);
check('undo is refused when a later change touched the same item', 'error' in u2 && /later change/.test(u2.error), u2);
const u3 = E.undoCapture(r, 'c4', who);
check('the newest change undoes cleanly', !('error' in u3) && u3.rec.readiness[0].state === 'blocked' && u3.rec.readiness[0].blocker === 'Bank letter');
check('undo twice is refused', 'error' in E.undoCapture((u3 as { rec: E.CaptureRecord }).rec, 'c4', who));
const pa = ok(plan({ action: 'add_item', text: 'State annual registration', start: 'Mar 10', end: 'Apr 1' }, r))!;
const ra = E.applyCapture(r, pa.op, who, 'c5', pa.summary, T).rec;
check('a new item gets an id and appears', ra.readiness.some((x) => x.title === 'State annual registration'));
const ua = E.undoCapture(ra, 'c5', who);
check('undoing a new item removes it', !('error' in ua) && !ua.rec.readiness.some((x) => x.title === 'State annual registration'));
const pLead = ok(plan({ action: 'add_item', text: 'Screen graphics for productions', end: 'Apr 15', lane: 'commercial', market: 'Film & TV', buyer: 'Trilith Studios', link: 'https://www.trilithstudios.com/trilith-plus' }, r))!;
const rl = E.applyCapture(r, pLead.op, who, 'c6', pLead.summary, T).rec.readiness.find((x) => x.title === 'Screen graphics for productions');
check('a commercial lead keeps its lane, market, buyer and link', rl?.lane === 'commercial' && rl.market === 'Film & TV' && rl.buyer === 'Trilith Studios' && /^https:/.test(rl.link ?? '') && /commercial lead/.test(pLead.summary), { rl, s: pLead.summary });
check('a lead link must be https', !ok(plan({ action: 'add_item', text: 'X lead', end: 'Apr 15', lane: 'commercial', link: 'javascript:alert(1)' }, r))!.op.link);
check('the input record is never changed in place', base.readiness[0].steps![1].done === undefined && base.log.length === 1);

console.log('bids and decisions');
const opps = [
  { id: 'u-A1', title: 'Multimedia Production Services', buyer: 'Department Of The Army · Forces Command', incumbent: 'X', award: 'A1', usaspending: '', start: '2029-01-01', end: '2030-09-01', amount: 500000, naics: '512110', vehicle: 'Open market', needs: [], fit: 90, next: '', lane: 'feed', why: ['video and media'] },
  { id: 'u-A2', title: 'Case Management System Modernization', buyer: 'National Science Foundation', incumbent: 'Y', award: 'A2', usaspending: '', start: '2029-01-01', end: '2030-10-01', amount: 1900000, naics: '541511', vehicle: 'Open market', needs: [], fit: 76, next: '', lane: 'feed', why: ['software development'] },
] as never as Parameters<typeof E.planCapture>[3];
const pb = ok(E.planCapture({ action: 'decide', opp: 'multimedia', decision: 'pursue' }, r, T, opps));
check('"pursue the multimedia one" = Bid on that award', pb?.op.decision === 'bid' && pb.op.opp === 'u-A1' && pb.op.tags?.join() === 'video and media,Department Of The Army', pb);
r = E.applyCapture(r, pb!.op, who, 'd1', pb!.summary, T).rec;
check('the decision is stored with who and the learning tags', r.decisions?.['u-A1']?.d === 'bid' && r.decisions['u-A1'].by === 'Operator');
check('deciding the same again says so', (() => { const p = E.planCapture({ action: 'decide', opp: 'u-A1', decision: 'bid' }, r, T, opps); return !p.ok && /already/.test(p.error); })());
const pp = ok(E.planCapture({ action: 'decide', opp: 'multimedia', decision: 'pass', note: 'needs a cleared crew' }, r, T, opps))!;
const rp = E.applyCapture(r, pp.op, who, 'd2', pp.summary, T).rec;
check('changing the call names the old one', /was Bid/.test(pp.summary) && rp.decisions?.['u-A1']?.d === 'pass');
const ud = E.undoCapture(rp, 'd2', who);
check('undo puts the earlier call back', !('error' in ud) && ud.rec.decisions?.['u-A1']?.d === 'bid');
const ab = ok(E.planCapture({ action: 'add_bid', text: 'County website redesign RFP', buyer: 'Sample County', date: 'Mar 30', link: 'https://example.gov/rfp/12', amount: '$80k' }, r, T))!;
check('an open bid is planned with its due date', ab?.op.date === '2030-03-30' && ab.op.amount === 80000, ab);
const rb = E.applyCapture(r, ab.op, who, 'b1', ab.summary, T).rec;
const bid = rb.bids?.[0];
check('the bid lands on the board as kind bid, due date set', bid?.kind === 'bid' && bid.due === '2030-03-30' && bid.link === 'https://example.gov/rfp/12');
const pbd = ok(E.planCapture({ action: 'decide', opp: 'county website', decision: 'bid' }, rb, T, opps))!;
const rbd = E.applyCapture(rb, pbd.op, who, 'b2', pbd.summary, T).rec;
check('a hand-added bid can be decided on', rbd.decisions?.[bid!.id]?.d === 'bid');
check('undoing the bid is refused while a decision on it stands', 'error' in E.undoCapture(rbd, 'b1', who));
check('a past due date is refused', !E.planCapture({ action: 'add_bid', text: 'Old', date: '2030-03-01' }, r, T).ok);

console.log('learning from calls');
const more = [{ ...(opps as never as object[])[0], id: 'u-A3', title: 'Training Video Series', why: ['video and media'], fit: 70 }, { ...(opps as never as object[])[1], id: 'u-A4', title: 'Grants Portal', buyer: 'National Science Foundation', why: ['web or portal'], fit: 70 }] as never as Parameters<typeof E.learnFit>[0];
const lf = E.learnFit(more, { 'u-A1': { d: 'bid', at: '', by: 'x', tags: ['video and media', 'Department Of The Army'] }, 'u-A2': { d: 'pass', at: '', by: 'x', tags: ['software development', 'National Science Foundation'] } });
check('a lane you bid on leans similar rows up, with the reason', lf[0].fit === 82 && lf[0].fitBase === 70 && /pursued similar/.test(lf[0].why!.at(-1)!), lf[0]);
check('an agency you passed on leans its rows down', lf[1].fit === 64 && /passed on similar/.test(lf[1].why!.at(-1)!), lf[1]);
check('no calls, no change', E.learnFit(more, {})[0].fit === 70);

console.log('opportunity vs wins');
{
  const K = await import('../lib/capture-kpi.ts');
  check('the decided bid kept its value from the feed', rbd.decisions?.[bid!.id]?.amount === 80000, rbd.decisions?.[bid!.id]);
  check('a result needs a Bid or Team call first', (() => { const p = E.planCapture({ action: 'outcome', opp: 'u-A2', outcome: 'won' }, rbd, T, opps); return !p.ok && /isn’t marked Bid or Team/.test(p.error); })());
  const ps = ok(E.planCapture({ action: 'outcome', opp: 'county website', outcome: 'turned in' }, rbd, T, opps))!;
  check('"turned in" = Submitted', ps?.op.outcome === 'submitted', ps);
  const rs = E.applyCapture(rbd, ps.op, who, 'o1', ps.summary, T).rec;
  const pw = ok(E.planCapture({ action: 'outcome', opp: 'county website', outcome: 'we won', amount: '$76,500' }, rs, T, opps))!;
  const rw = E.applyCapture(rs, pw.op, who, 'o2', pw.summary, T).rec;
  check('a win keeps the award amount and names the earlier result', rw.decisions?.[bid!.id]?.outcome?.o === 'won' && rw.decisions[bid!.id].outcome!.amount === 76500 && /was Submitted/.test(pw.summary), pw);
  const uw = E.undoCapture(rw, 'o2', who);
  check('undo puts Submitted back', !('error' in uw) && uw.rec.decisions?.[bid!.id]?.outcome?.o === 'submitted');
  check('a value must be a dollar amount', !E.planCapture({ action: 'set_value', opp: 'u-A1', amount: 'lots' }, rw, T, opps).ok);
  const pv = ok(E.planCapture({ action: 'set_value', opp: 'u-A1', amount: '1.2m', note: 'RFP p.2' }, rw, T, opps))!;
  const rv = E.applyCapture(rw, pv.op, who, 'v1', pv.summary, T).rec;
  check('a stated value is stored with its source and updates the call', rv.values?.['u-A1']?.amount === 1200000 && rv.values['u-A1'].src === 'RFP p.2' && rv.decisions?.['u-A1']?.amount === 1200000, rv.values);
  const uv = E.undoCapture(rv, 'v1', who);
  check('undo takes the value back out', !('error' in uv) && !uv.rec.values?.['u-A1']);
  const sam = [{ id: 's-1', kind: 'bid', title: 'Portal', buyer: 'X', due: '2030-04-01', amount: 0 }, { id: 's-2', kind: 'bid', title: 'Video', buyer: 'Y', due: '2030-04-02', amount: 50000 }, { id: 's-3', kind: 'bid', title: 'Old', buyer: 'Z', due: '2030-03-01', amount: 999999 }] as never as Parameters<typeof K.captureKpi>[2];
  const k = K.captureKpi(rv, opps as never, sam, T);
  check('open bids count only stated values; unpriced ones are counted, past-due ones dropped', k.openBids.usd === 50000 + 80000 && k.openBids.n === 2 && k.openBids.noValue === 1, k.openBids);
  check('re-competes use their last award value (passed ones excluded)', k.recompetes.n >= 1 && k.recompetes.usd > 0, k.recompetes);
  check('won counts the award amount; win rate by count', k.won.usd === 76500 && k.won.n === 1 && k.winRate === 1 && k.pursuing.n === 1 && k.pursuing.usd === 1200000, k);
  const legacy = { ...rv, decisions: { ...rv.decisions, 's-2': { d: 'bid', at: '2030-03-04T00:00:00Z', by: 'Operator', title: 'Video' } } } as typeof rv;
  check('a call made before values were kept still finds its amount on the board', K.captureKpi(legacy, opps as never, sam, T).callUsd['s-2'] === 50000);
  check('the goal splits: the won hand-added bid counts in open bids, the u- call in re-competes', k.pools.open.won.usd === 76500 && k.pools.open.available === k.openBids.usd && k.callPool['u-A1'] === 'recompete' && k.pools.recompete.pursuing.usd === 1200000 && k.pools.recompete.won.n === 0, k.pools);
  check('open-bid share is won over open bids only', Math.abs((k.pools.open.share ?? 0) - 76500 / k.openBids.usd) < 1e-9);
  check('share = won over available', Math.abs((k.share ?? 0) - 76500 / k.available) < 1e-9);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
