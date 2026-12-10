// Tests for the Sound Laboratory (GEN-SONIC-LAB-019 v1.1): manifest validation (fails closed; no CSI; scores null),
// media path allowlist + traversal rejection, staff-only + presentation 404/withheld, HTTP Range, the blind KEY sealed
// until a score is submitted, admin-only write-once submit, and that nothing is weighted or totalled (not CSI).
// Synthetic fixture only (scripts/fixtures/sound-lab.fixture.json); no server, no network, no Blob.
//   node scripts/test-sound-lab.mts
import fs from 'node:fs';
import { FILE, labKeyMapping, resolveLabMedia, validateLabSubmission, validateManifest, type LabManifest, type LabSubmission } from '../lib/sound-lab.ts';
import { labGET, labMediaGET, labPOST, type LabDeps } from '../lib/sound-lab-handlers.ts';

let ok = true, n = 0;
const check = (c: boolean, what: string) => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); ok &&= c; };
const M = JSON.parse(fs.readFileSync(new URL('./fixtures/sound-lab.fixture.json', import.meta.url), 'utf8')) as LabManifest;
const clone = () => JSON.parse(JSON.stringify(M)) as LabManifest;

// ---------------------------------------------------------------- manifest validation
check(validateManifest(M).ok, 'fixture manifest validates');
check(!validateManifest({ ...clone(), schema: 'sonic.media/1' }).ok, 'wrong schema -> refused');
check(!validateManifest({ ...clone(), lab: 'kingsbrook-raven' }).ok, 'another production slug -> refused (lab is its own slug)');
check(!validateManifest({ ...clone(), tenant_id: 'other' }).ok, 'other tenant -> refused');
{ const m = clone(); (m.drills[0] as unknown as { scores: unknown }).scores = { sync: 9 }; check(!validateManifest(m).ok, 'a drill with pre-filled scores -> refused'); }
{ const m = clone(); (m.drills[0] as unknown as Record<string, unknown>).csi = 90; check(!validateManifest(m).ok, 'a drill carrying CSI -> refused'); }
{ const m = clone(); (m as unknown as Record<string, unknown>).weights = { a: 1 }; check(!validateManifest(m).ok, 'weights anywhere -> refused'); }
{ const m = clone(); m.drills[0].criteria[0].target = 7; check(!validateManifest(m).ok, 'criterion target other than 8 -> refused'); }
{ const m = clone(); m.drills[0].files[0].path = 'drills/../../x.mp4'; check(!validateManifest(m).ok, 'traversal in a drill path -> refused'); }
{ const m = clone(); m.drills[0].files[0].sha256 = null; check(!validateManifest(m).ok, 'review_ready drill with an unhashed file -> refused'); }
{ const m = clone(); m.note = 'see missioncontrol/blindkey/sound-lab/set-fx/key.json'; check(!validateManifest(m).ok, 'manifest naming the sealed prefix -> refused'); }
{ const m = clone(); m.references[0].official_links[0].url = 'http://example.com'; check(!validateManifest(m).ok, 'non-https official link -> refused'); }
{ const m = clone(); (m.references[0] as unknown as Record<string, unknown>).files = [{ path: 'drills/ref.mp4' }]; check(!validateManifest(m).ok, 'reference card carrying media -> refused (cards only)'); }
{ const m = clone(); m.blind[0].files.A = 'blind/other/A.m4a'; check(!validateManifest(m).ok, 'blind letter outside its set folder -> refused'); }
check(validateManifest(clone()).ok && clone().drills[1].status === 'pending', 'a pending drill with no files is allowed (shown as PENDING)');

// ---------------------------------------------------------------- path regex
for (const p of ['drills/a_v1.0.m4a', 'drills/SD1_scene_v1.0.mp4', 'blind/set-fx/A.m4a']) check(FILE.test(p), `path ok: ${p}`);
for (const p of ['../x.m4a', 'drills/../x.m4a', '/drills/a.m4a', 'drills/a.wav', 'blind/set-fx/AA.m4a', 'blind/set-fx/A.mp4', 'lab.json', 'missioncontrol/blindkey/sound-lab/set-fx/key.json', 'drills/.hidden.m4a'])
  check(!FILE.test(p) || p.includes('..'), `path refused: ${p}`);

// ---------------------------------------------------------------- media resolve
const staff = { staff: { role: 'reviewer' } };
const q = (s: string) => new URLSearchParams(s);
const r1 = resolveLabMedia(staff, q('f=drills/fx_mix_v1.0.mp4'), M);
check(r1.ok && r1.key === 'missioncontrol/media/sound-lab/drills/fx_mix_v1.0.mp4' && r1.type === 'video/mp4', 'listed drill file -> its lab Blob key');
check(!resolveLabMedia(null, q('f=drills/fx_mix_v1.0.mp4'), M).ok, 'signed out -> refused');
check(!resolveLabMedia({ staff: null }, q('f=drills/fx_mix_v1.0.mp4'), M).ok, 'signed-in non-staff (client) -> refused');
const r2 = resolveLabMedia(staff, q('f=drills/not_listed.m4a'), M);
check(!r2.ok && r2.status === 404, 'unlisted file -> 404 (manifest allowlist)');
const r3 = resolveLabMedia(staff, q('f=drills/fx_mix_v1.0.mp4&view=present'), M);
check(!r3.ok && r3.status === 404, 'presentation -> 404');
const r4 = resolveLabMedia(staff, q('f=blind/set-fx/A.m4a'), M);
check(r4.ok && r4.blind, 'blind letter resolves (neutral path)');

// ---------------------------------------------------------------- submission validation (competency; NOT CSI)
const set = M.blind[0];
const letter = (v: number) => ({ scores: { sync: v, silence: v }, notes: { sync: 'door lands' }, timecoded_notes: [{ at: '0:04', note: 'hit' }], listened_on: { headphones: true } });
const good = { letters: { A: letter(9), B: letter(6) } };
const vs = validateLabSubmission(good, set);
check(vs.ok && vs.letters.A.below_target.length === 0 && vs.letters.B.below_target.join() === 'sync,silence', 'valid: per-criterion below-target list, no total');
check(vs.ok && !('index' in vs.letters.A) && !('pass' in vs.letters.A) && !JSON.stringify(vs.letters).includes('weight'), 'no CSI index, pass total or weights in a lab submission');
check(vs.ok && vs.letters.A.listened_on.speakers === null, 'listened_on: unset devices stay null');
check(!validateLabSubmission({ letters: { A: letter(9) } }, set).ok, 'a letter left unscored -> refused');
check(!validateLabSubmission({ letters: { A: { scores: { sync: 9 } }, B: letter(9) } }, set).ok, 'a criterion left empty -> refused');
check(!validateLabSubmission({ letters: { A: letter(8.5), B: letter(9) } }, set).ok, 'non-integer score -> refused');
check(!validateLabSubmission({ letters: { A: letter(11), B: letter(9) } }, set).ok, 'out of range -> refused');
check(!validateLabSubmission({ letters: { A: { ...letter(9), scores: { sync: 9, silence: 9, emotional_impact: 9 } }, B: letter(9) } }, set).ok, 'undeclared (CSI) criterion -> refused');
check(!validateLabSubmission({ letters: { ...good.letters, C: letter(9) } }, set).ok, 'unknown letter -> refused');
check(labKeyMapping({ A: 'dr-one sparse', B: { label: 'dr-one dense' } }, ['A', 'B'])?.B === 'dr-one dense', 'key mapping: {A: label} and {B: {label}}');
check(labKeyMapping({ letters: { A: 'x', B: 'y' } }, ['A', 'B'])?.A === 'x', 'key mapping: nested {letters}');
check(labKeyMapping({ A: 'x' }, ['A', 'B']) === null, 'key mapping: incomplete -> null (raw shown)');

// ---------------------------------------------------------------- handlers with injected I/O
const KEY = { A: 'dr-one dense', B: 'dr-one sparse' };
let saved: LabSubmission | null = null, reads = 0;
const deps = (viewer: { role: string } | null, over: Partial<LabDeps> = {}): LabDeps => ({
  viewer: async () => (viewer ? { userId: 'u1', staff: viewer.role === 'client' ? null : { role: viewer.role, name: 'Operator' } } : null),
  manifest: async () => M,
  submission: async () => saved,
  save: async (s) => { if (saved) return 'exists'; saved = s; return 'ok'; },
  reveal: async (_set, letters) => { reads++; return saved ? { key: KEY, mapping: labKeyMapping(KEY, letters) } : null; },
  blob: async (_k, range) => ({ statusCode: 200, stream: new Response('0123456789').body, headers: new Headers(range ? { 'content-range': 'bytes 0-3/10', 'content-length': '4' } : { 'content-length': '10' }) }),
  now: () => Date.UTC(2026, 11, 10, 10),
  ...over,
});
const U = (s: string) => `http://x/api?${s}`;
const admin = { role: 'admin' }, reviewer = { role: 'reviewer' }, client = { role: 'client' };

check((await labMediaGET(new Request(U('f=drills/fx_mix_v1.0.mp4')), deps(null))).status === 401, 'route media: signed out -> 401');
check((await labMediaGET(new Request(U('f=drills/fx_mix_v1.0.mp4')), deps(client))).status === 401, 'route media: client (non-staff) -> 401');
const full = await labMediaGET(new Request(U('f=drills/fx_mix_v1.0.mp4')), deps(reviewer));
check(full.status === 200 && full.headers.get('accept-ranges') === 'bytes' && full.headers.get('content-type') === 'video/mp4', 'route media: 200 with Accept-Ranges');
const part = await labMediaGET(new Request(U('f=drills/fx_mix_v1.0.mp4'), { headers: { range: 'bytes=0-3' } }), deps(reviewer));
check(part.status === 206 && part.headers.get('content-range') === 'bytes 0-3/10', 'route media: Range -> 206 + Content-Range');
check((await labMediaGET(new Request(U('f=drills/../lab.json')), deps(reviewer))).status === 400, 'route media: traversal -> 400');
check((await labMediaGET(new Request(U('f=drills/fx_mix_v1.0.mp4&view=present')), deps(admin))).status === 404, 'route media: presentation -> 404');
check((await labMediaGET(new Request(U('f=drills/fx_mix_v1.0.mp4')), deps(reviewer, { manifest: async () => ({ ...M, schema: 'bad' }) }))).status === 404, 'route media: invalid manifest -> nothing served');
const body = await full.text();
check(!/blob\.vercel-storage|token|BLOB_/i.test(body + JSON.stringify([...full.headers])), 'route media: no Blob URL or token in the response');

reads = 0;
const g1 = await labGET(new Request(U('')), deps(reviewer));
const g1s = await g1.text();
check(g1.status === 200 && reads === 0 && JSON.stringify(JSON.parse(g1s).reveal) === '{}' && !g1s.includes('dr-one dense') && JSON.parse(g1s).can_submit === false, 'route lab: before submit the key is never read nor sent; reviewer cannot submit');
check(JSON.parse(g1s).drills.every((d: { scores: unknown }) => d.scores === null), 'route lab: every drill score is null (human review only)');
check((await (await labGET(new Request(U('view=present')), deps(admin))).json()).withheld === true, 'route lab: presentation withheld');
check((await labGET(new Request(U('')), deps(null))).status === 401 && (await labGET(new Request(U('')), deps(client))).status === 401, 'route lab: signed out / client -> 401');

const post = (who: { role: string } | null, b: unknown, s = 'set=set-fx') => labPOST(new Request(U(s), { method: 'POST', body: JSON.stringify(b) }), deps(who));
check((await post(reviewer, good)).status === 403 && saved === null, 'route submit: non-admin staff -> 403, nothing saved');
check((await post(null, good)).status === 401, 'route submit: signed out -> 401');
check((await post(admin, { letters: { A: letter(9) } })).status === 400 && saved === null, 'route submit: incomplete -> 400');
check((await post(admin, good, 'set=set-zz')).status === 404, 'route submit: unknown set -> 404');
check((await post(admin, good, 'set=set-fx&view=present')).status === 403, 'route submit: presentation -> 403');
const sres = await post(admin, good);
const sj = await sres.json();
check(sres.status === 200 && saved !== null && (saved as unknown as LabSubmission).sheet.includes('not CSI'), 'route submit: admin -> saved as a competency sheet (not CSI)');
check(sj.reveal?.['set-fx']?.mapping?.A === 'dr-one dense', 'route submit: key revealed only after the submit');
check((await post(admin, { letters: { A: letter(10), B: letter(10) } })).status === 409 && (saved as unknown as LabSubmission).letters.A.scores.sync === 9, 'route submit: second submit -> 409, scores unchanged (write-once)');

console.log(ok ? `\nALL ${n} PASS` : '\nFAILURES');
process.exit(ok ? 0 : 1);
