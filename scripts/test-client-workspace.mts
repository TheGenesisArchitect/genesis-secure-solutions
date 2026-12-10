// Client Workspace security + behaviour tests (pure; SYNTHETIC fixture accounts only).
//   node scripts/test-client-workspace.mts
import * as C from '../lib/client-workspace.ts';
import { FIXTURE_MISSION, FIXTURE_REGISTRY } from '../lib/client-workspace-fixture.ts';
import { soundListenAllows } from '../lib/creative-studio-media.ts';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, info?: unknown) => { if (ok) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`  FAIL ${name}`, info === undefined ? '' : JSON.stringify(info).slice(0, 400)); } };
const NOW = '2026-12-09T21:00:00Z';

const pf = C.buildPortfolio({ registry: FIXTURE_REGISTRY, mission: FIXTURE_MISSION as never });
const A = 'northwind-pictures', B = 'meridian-films';
const memberA = { userId: 'u-a', email: 'a@client.example', staff: null, memberships: [{ slug: 'fixture-northwind' }] };
const memberB = { userId: 'u-b', email: 'b@client.example', staff: null, memberships: [{ slug: 'fixture-meridian' }] };
const stranger = { userId: 'u-x', email: 'x@else.example', staff: null, memberships: [{ slug: 'some-agency' }] };
const admin = { userId: 'u-s', staff: { role: 'admin', name: 'Admin' }, memberships: [] };
const lead = { userId: 'u-l', staff: { role: 'account_lead', name: 'Lead' }, memberships: [] };
const reviewer = { userId: 'u-r', staff: { role: 'reviewer', name: 'Rev' }, memberships: [] };
const id = { trailer: 'northwind-saga:trailer:final-trailer-v1.4', character: 'northwind-saga:cut:character-cut-v0.6', blind: 'northwind-saga:score:score-exam-blind-v3',
  pkg: 'northwind-saga:delivery:final-package-v2.3', take: 'northwind-saga:take:NW01A', surprise: 'harbor-lights:cut:teaser-surprise', bFinal: 'quiet-river:cut:final-cut-v5', mag: 'northwind-saga:magazine:living-magazine' };
let stA = C.emptyState(A); const stB = C.emptyState(B);

// ---- registry-only portfolio ----
check('portfolio from the registry: takes become their own assets; internal marked', pf.productions['northwind-saga'].assets.some((a) => a.id === id.take) && pf.productions['northwind-saga'].assets.find((a) => a.id === id.blind)!.internal);

// ---- client A can never read client B (API-level: the same functions the routes call) ----
const ctxA = C.resolveClient(memberA, pf)!;
check('member of A resolves to A', ctxA.account.key === A && ctxA.canWrite && !ctxA.asStaff);
check('member of A asking for B (?as=B) gets nothing', C.resolveClient(memberA, pf, { want: B }) === null);
check('a signed-in non-member gets nothing', C.resolveClient(stranger, pf) === null && C.resolveClient(stranger, pf, { want: A }) === null);
check('A’s view of B’s state is refused (state/account mismatch)', C.clientView(pf, A, stB) === null);
check('A cannot reach B’s asset by id (media/comment/score lookup)', C.visibleAsset(pf, ctxA, stA, id.bFinal) === null);
check('A cannot comment on B’s production', C.addComment(pf, ctxA, stA, { production: 'quiet-river', text: 'hi' }, NOW).status === 404);
const vA = C.clientView(pf, A, stA, 'u-a')!;
check('A’s view lists only A’s productions', vA.productions.every((p) => ['northwind-saga', 'harbor-lights'].includes(p.slug)));

// ---- visibility defaults: client-ready / delivered only; hidden + internal 404 ----
const shown = vA.productions.flatMap((p) => p.assets.map((a) => a.id));
check('default: only registry client-ready items are shown', shown.sort().join(',') === [id.trailer, id.mag].sort().join(','), shown);
check('a production with nothing released is invisible (surprise stays a surprise)', !vA.productions.some((p) => p.slug === 'harbor-lights'));
for (const [k, x] of [['hidden (not client-ready)', id.character], ['internal blind exam', id.blind], ['internal package not sent', id.pkg], ['take not released', id.take], ['surprise', id.surprise]] as const) {
  check(`404 for ${k}`, C.visibleAsset(pf, ctxA, stA, x) === null);
}
check('bad / crafted asset ids are refused', [null, '', '../x', 'northwind-saga:trailer:../../etc', 'missioncontrol/media/x'].every((x) => C.visibleAsset(pf, ctxA, stA, x) === null));

// ---- only staff mark client-ready; internal needs admin + confirm ----
check('a client cannot mark anything client-ready', C.setFlag(pf, memberA as never, stA, { asset: id.character, client_ready: true }, NOW).status === 403);
check('a reviewer cannot mark anything client-ready', C.setFlag(pf, reviewer, stA, { asset: id.character, client_ready: true }, NOW).status === 403);
check('an account lead cannot release internal work', C.setFlag(pf, lead, stA, { asset: id.blind, client_ready: true, confirm_internal: true }, NOW).status === 403);
check('an admin releasing internal work must confirm (409)', C.setFlag(pf, admin, stA, { asset: id.blind, client_ready: true }, NOW).status === 409);
check('staff cannot flag an asset of another account in this account’s state', C.setFlag(pf, admin, stA, { asset: id.bFinal, client_ready: true }, NOW).status === 404);
let r = C.setFlag(pf, lead, stA, { asset: id.take, client_ready: true, scoring: true }, NOW);
check('an account lead releases a take for client scoring', r.status === 200 && r.state!.flags[id.take].scoring === true, r.body);
stA = r.state!;
check('the released take is now visible and playable through the client media route only', (() => { const v = C.clientView(pf, A, stA, 'u-a')!; const a = v.productions[0].assets.find((x) => x.id === id.take); return !!a && a.play!.src === `/api/creative-studio/media?asset=${encodeURIComponent(id.take)}`; })());
r = C.setFlag(pf, admin, stA, { asset: id.trailer, client_ready: false }, NOW);
check('staff can hide a default-ready item (flag overrides the registry default)', r.status === 200 && C.visibleAsset(pf, ctxA, r.state!, id.trailer) === null);

// ---- comments, requests, scoring ----
r = C.addComment(pf, ctxA, stA, { asset: id.take, at_s: 64.25, text: 'Love the lift at the minute mark' }, NOW, 'a');
check('timecoded comment on a visible item', r.status === 200 && (r.body.comment as C.Comment).at_s === 64.3);
stA = r.state!;
r = C.addRequest(pf, ctxA, stA, { production: 'northwind-saga', title: 'A 30-second cut', detail: 'for socials' }, NOW, 'form', 'b');
check('requests are drafts (never auto-execute)', r.status === 200 && (r.body.request as C.ClientRequest).status === 'draft');
stA = r.state!;
check('requests cannot target a hidden production', C.addRequest(pf, ctxA, stA, { production: 'harbor-lights', title: 'x' }, NOW).status === 404);
const all10 = Object.fromEntries(C.CSI_CRITERIA.map((c) => [c.id, 10]));
r = C.addScore(pf, ctxA, stA, { asset: id.take, criteria: all10, note: 'yes' }, NOW, 'c');
check('scoring: CSI v1 eight criteria, all 10 = 100', r.status === 200 && r.body.total === 100, r.body);
stA = r.state!;
check('scoring: weights match the Sound Suite (20/20/15/10/10/10/10/5)', C.CSI_CRITERIA.map((c) => c.w).join('/') === '20/20/15/10/10/10/10/5' && C.csiTotal({ criteria: { ...all10, technical_mixing: 0 } }) === 95);
check('scoring refused for an item not sent for scoring', C.addScore(pf, ctxA, stA, { asset: id.mag, criteria: all10 }, NOW).status === 404);
check('scoring refused with a missing criterion', C.addScore(pf, ctxA, stA, { asset: id.take, criteria: { emotional_impact: 9 } }, NOW).status === 400);

// ---- staff preview is read-only; visits ----
const prev = C.resolveClient(admin, pf, { want: A })!;
check('staff preview of a real account is read-only', prev.asStaff && !prev.canWrite && C.addComment(pf, prev, stA, { asset: id.take, text: 'x' }, NOW).status === 403);
check('fixture mode never lets staff act in a real (non-fixture) account', C.resolveClient(admin, pf, { want: A, fixtureMode: true })!.canWrite === false);
{ const fx = { ...pf, accounts: pf.accounts.map((x) => ({ ...x, fixture: true })) };
  check('fixture mode lets staff act in a synthetic fixture account (local render checks only)', C.resolveClient(admin, fx, { want: A, fixtureMode: true })!.canWrite === true); }
const v1 = C.recordVisit(ctxA, stA, '/creative-studio', NOW)!;
check('visit recorded, then throttled for 15 minutes', !!v1 && C.recordVisit(ctxA, v1, '/creative-studio', '2026-12-09T21:10:00Z') === null && !!C.recordVisit(ctxA, v1, '/x', '2026-12-09T21:16:00Z'));
check('staff previews are not client visits', C.recordVisit(prev, stA, '/creative-studio', NOW) === null);
stA = v1;
const sum = C.staffSummary(pf, A, stA)!;
check('staff see last visit and unread notes', sum.last_visit === NOW && sum.unread >= 3 && sum.open_requests === 1, sum);

// ---- uploads ----
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
check('upload: over 4 MB refused (413)', (C.checkUpload('big.png', C.UPLOAD_MAX_BYTES + 1, png) as { status: number }).status === 413);
check('upload: an executable renamed .png is refused (415)', (C.checkUpload('logo.png', 6, exe) as { status: number }).status === 415);
check('upload: empty refused', !C.checkUpload('x.png', 0, png).ok);
const ok = C.checkUpload('../../evil name.PNG', 8, png);
check('upload: a real PNG is accepted with a sanitized name', ok.ok && ok.name === '.. .. evil name.png'.replace(/ /g, ' ') || (ok.ok && !ok.name.includes('/')), ok);
r = C.addUpload(pf, ctxA, stA, { production: 'northwind-saga', name: 'ref.png', mime: 'image/png', bytes: 8 }, NOW, 'd');
check('upload key is server-made inside the account prefix and never returned', r.status === 200 && r.state!.uploads[0].key.startsWith(`clientworkspace/${A}/uploads/`) && !('key' in (r.body.upload as object) && (r.body.upload as { key?: string }).key));
stA = r.state!;

// ---- client payload + Helix scope ----
const view = C.clientView(pf, A, stA, 'u-a')!;
const forbidden = ['Meridian', 'Quiet River', 'Harbor Lights', 'Surprise teaser', 'Score exam', 'blind set', 'Final delivery package', 'D:/fixture', 'Sovi', 'journal', 'FIXTURE-DRIVE-NW-STAFF'];
check('client payload: no other client, internal work, local path, storage key or staff field', C.clientLeaks(view, forbidden).length === 0, C.clientLeaks(view, forbidden));
const brief = C.clientBrief(view);
check('client Helix brief: only this client’s released work', /Northwind Pictures/.test(brief) && forbidden.every((f) => !brief.includes(f)), brief);
check('client Helix rules: only the brief, no other clients or costs, changes become requests', /Answer only from the BRIEF/.test(C.CLIENT_SYSTEM('')) && /Never mention, compare with or guess about any other client/.test(C.CLIENT_SYSTEM('')) && /TAKE IT AS A REQUEST/.test(C.CLIENT_SYSTEM('')));
check('client Helix: a "title :: detail" note becomes a request draft', JSON.stringify(C.helixRequest({ kind: 'request', text: 'Louder ending :: the last hit, please' })) === JSON.stringify({ title: 'Louder ending', detail: 'the last hit, please' }) && C.helixRequest({ kind: 'note', text: 'x' }) === null);
check('leak guard catches a local path and a staff field', C.clientLeaks({ a: 'C:/Users/x/file.mov' }, []).includes('local path') && C.clientLeaks({ internal: true }, []).includes('staff field'));

// ---- Sound Listen media adapter (client stream may never reach sealed / blind / internal-control files) ----
const man = { schema: 'sonic.media/1', production: 'northwind-saga', generated_at: NOW, tenant_id: 't', reference_version: null, takes: [], blind: [],
  items: [{ id: 'v2.3', kind: 'version', group: 'g', label: 'v2.3', duration_s: 1, gain_db: null, gain_ref: null, sealed_by: null, internal_control: false, files: { audio: { path: 'v2.3.m4a', type: 'audio/mp4' } } },
    { id: 'v2.4', kind: 'version', group: 'g', label: 'v2.4', duration_s: 1, gain_db: null, gain_ref: null, sealed_by: 'set1', internal_control: false, files: { audio: { path: 'v2.4.m4a', type: 'audio/mp4' } } },
    { id: 'ctl', kind: 'version', group: 'g', label: 'ctl', duration_s: 1, gain_db: null, gain_ref: null, sealed_by: null, internal_control: true, files: { audio: { path: 'ctl.m4a', type: 'audio/mp4' } } }] } as never;
check('media adapter: a listed, unsealed version streams', soundListenAllows(man, 'missioncontrol/media/northwind-saga/v2.3.m4a'));
check('media adapter: sealed, internal-control, blind, unlisted and other-production files never', !soundListenAllows(man, 'missioncontrol/media/northwind-saga/v2.4.m4a') && !soundListenAllows(man, 'missioncontrol/media/northwind-saga/ctl.m4a') && !soundListenAllows(man, 'missioncontrol/media/northwind-saga/blind/s1/A.mp4') && !soundListenAllows(man, 'missioncontrol/media/northwind-saga/other.m4a') && !soundListenAllows(man, 'missioncontrol/media/quiet-river/v2.3.m4a'));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
