// Tests for Sound Suite listening + blind scoring (order SOUND-LISTEN-SCORE): CSI math, submission validation, media
// access (auth, manifest allowlist, sealing, presentation), HTTP Range pass-through, and that the blind KEY is withheld
// until a score is submitted. Synthetic production, set and key; no server, no network, no Blob.
//   node scripts/test-sound-listen.mts
import { CRITERIA, csiIndex, csiPass, validateSubmission, resolveMedia, presentAllows, cleanRange, listenView, keyMapping, type MediaManifest, type Submission, type Reveal } from '../lib/sound-listen.ts';
import { mediaGET, listenGET, listenPOST, type Deps } from '../lib/sound-listen-handlers.ts';
import { newSet, type PresentMap } from '../lib/present-sets.ts';

let ok = true, n = 0;
const check = (c: boolean, what: string) => { n++; console.log(`${c ? 'PASS' : 'FAIL'}  ${what}`); ok &&= c; };
const all = (v: number) => Object.fromEntries(CRITERIA.map((c) => [c, v])) as Record<(typeof CRITERIA)[number], number>;

// ---------------------------------------------------------------- CSI math
check(csiIndex(all(10)) === 100, 'all 10s -> 100');
check(csiIndex(all(9)) === 90, 'all 9s -> 90');
check(csiIndex({ ...all(9), dialogue: null }) === null, 'one criterion missing -> null (never a partial total)');
check(csiIndex({ ...all(9), ear_candy: 11 }) === null, 'out of range -> null');
check(csiIndex({ ...all(8), emotional_impact: 10, music_progression: 10 }) === 88, 'weights 20/20/15/10/10/10/10/5: 8s with two 10s -> 88');
check(csiIndex({ emotional_impact: 9, music_progression: 9.5, ear_candy: 8, dialogue: 8.5, foley_realism: 7, dynamics_silence: 9, sonic_identity: 8, technical_mixing: 10 }) === 86.5, 'mixed halves -> 86.5');
const p1 = csiPass(all(9));
check(p1.pass === true && p1.below.length === 0, 'pass: 90 overall, all >= 8');
const p2 = csiPass({ ...all(10), technical_mixing: 7 });
check(p2.index === 98.5 && p2.pass === false && p2.below.join() === 'technical_mixing', 'fail: 98.5 overall but one criterion < 8');
const p3 = csiPass({ ...all(9), emotional_impact: 8, music_progression: 8 });
check(p3.index === 86 && p3.pass === false && p3.below.length === 0, 'fail: every criterion >= 8 but overall < 90');
check(csiPass({}).pass === null, 'unrated -> pass null');

// ---------------------------------------------------------------- submission validation
const rubric = { name: 'CSI v1', criteria: [...CRITERIA], weights: { emotional_impact: 20, music_progression: 20, ear_candy: 15, dialogue: 10, foley_realism: 10, dynamics_silence: 10, sonic_identity: 10, technical_mixing: 5 }, formula: '', pass: { overall: 90, each: 8 }, na: [] };
const set = { letters: ['A', 'B', 'C'], rubric };
const letter = (v: number) => ({ scores: all(v), notes: { dialogue: 'line at 0:21 clear' }, timecoded_notes: [{ at: '0:44.5', note: 'card hit' }], listened_on: { headphones: true, phone: true } });
const good = { letters: { A: letter(9), B: letter(8), C: letter(6.5) } };
const vs = validateSubmission(good, set);
check(vs.ok && vs.letters.A.index === 90 && vs.letters.A.pass && vs.letters.C.index === 65 && !vs.letters.C.pass, 'valid submission: totals and pass recomputed server-side');
check(vs.ok && vs.letters.A.listened_on.speakers === null && vs.letters.A.listened_on.headphones === true, 'listened_on: unset devices stay null (never defaulted)');
check(!validateSubmission({ letters: { A: letter(9), B: letter(9) } }, set).ok, 'a letter left unscored -> refused');
check(!validateSubmission({ letters: { ...good.letters, A: { scores: { ...all(9), sonic_identity: null } } } }, set).ok, 'a criterion left empty -> refused');
check(!validateSubmission({ letters: { ...good.letters, A: { scores: { ...all(9), dialogue: 8.3 } } } }, set).ok, 'non-half score -> refused');
check(!validateSubmission({ letters: { ...good.letters, D: letter(9) } }, set).ok, 'unknown letter -> refused');
check(!validateSubmission(good, { ...set, rubric: { ...rubric, weights: { ...rubric.weights, ear_candy: 20 } } }).ok, 'reweighted rubric -> refused');
const injected = { letters: { ...good.letters, A: { ...letter(9), index: 100, pass: true, scores: { ...all(5) } } } };
const vi = validateSubmission(injected, set);
check(vi.ok && vi.letters.A.index === 50 && vi.letters.A.pass === false, 'client-sent index/pass ignored');

// ---------------------------------------------------------------- synthetic manifest
const M: MediaManifest = {
  schema: 'sonic.media/1', production: 'prod-x', generated_at: '2026-12-09T00:00:00Z', tenant_id: 'genovus', reference_version: 'v2',
  items: [
    { id: 'v1', kind: 'version', group: 'trailer', label: 'v1', duration_s: 120, gain_db: 0.9, gain_ref: 'v2', sealed_by: null, internal_control: false, files: { audio: { path: 'v1.m4a', type: 'audio/mp4', bytes: 1, sha256: 'a1' }, video: { path: 'v1.mp4', type: 'video/mp4', bytes: 2, sha256: 'b1' } } },
    { id: 'v2', kind: 'version', group: 'trailer', label: 'v2', duration_s: 120, gain_db: 0, gain_ref: 'v2', sealed_by: null, internal_control: false, files: { audio: { path: 'v2.m4a', type: 'audio/mp4' } } },
    { id: 'v3', kind: 'version', group: 'trailer', label: 'v3', duration_s: 120, gain_db: -0.3, gain_ref: 'v2', sealed_by: 'set-q', internal_control: false, files: { audio: { path: 'v3.m4a', type: 'audio/mp4', bytes: 9, sha256: 'secret-hash' }, video: { path: 'v3.mp4', type: 'video/mp4' } } },
    { id: 'v3-ctl', kind: 'version', group: 'trailer', label: 'v3-ctl', duration_s: 120, gain_db: -0.2, gain_ref: 'v2', sealed_by: 'set-q', internal_control: true, files: { audio: { path: 'v3-ctl.m4a', type: 'audio/mp4' } } },
  ],
  takes: [],
  blind: [{ set_id: 'set-q', title: 'q exam', letters: ['A', 'B', 'C'], duration_s: 120, files: { A: { path: 'blind/set-q/A.mp4', type: 'video/mp4' }, B: { path: 'blind/set-q/B.mp4', type: 'video/mp4' }, C: { path: 'blind/set-q/C.mp4', type: 'video/mp4' } },
    level_match: { target_I_LUFS: -14, spread_LU: 0.01, tolerance_LU: 0.5, note: '' }, rubric, hard_gates: [], sealed_members: ['v3', 'v3-ctl'] }],
};
const staff = { staff: { role: 'reviewer' } };
const q = (s: string) => new URLSearchParams(s);
const no = (r: ReturnType<typeof resolveMedia>, st: number) => !r.ok && r.status === st;
check(no(resolveMedia(null, q('p=prod-x&f=v1.m4a'), M, () => false), 401), 'media: signed out -> 401');
check(no(resolveMedia({ staff: null }, q('p=prod-x&f=v1.m4a'), M, () => false), 401), 'media: client (non-staff) -> 401');
for (const f of ['../state.json', 'blind/set-q/../../x.mp4', 'v1.wav', 'x/y/z.m4a', '.m4a', 'blind/set-q/a.mp4', 'manifest.json'])
  check(no(resolveMedia(staff, q(`p=prod-x&f=${encodeURIComponent(f)}`), M, () => false), 400), `media: bad path rejected: ${f}`);
check(no(resolveMedia(staff, q('p=prod-x&f=v9.m4a'), M, () => false), 404), 'media: file not in the manifest -> 404');
check(no(resolveMedia(staff, q('p=prod-y&f=v1.m4a'), M, () => false), 404), 'media: manifest of another production -> 404');
const r1 = resolveMedia(staff, q('p=prod-x&f=v1.mp4'), M, () => false);
check(r1.ok && r1.key === 'missioncontrol/media/prod-x/v1.mp4' && r1.type === 'video/mp4', 'media: listed version -> its private key');
check(no(resolveMedia(staff, q('p=prod-x&f=v3.m4a'), M, () => false), 423), 'media: sealed named version BEFORE scoring -> 423');
check(resolveMedia(staff, q('p=prod-x&f=v3.m4a'), M, (s) => s === 'set-q').ok, 'media: sealed named version AFTER scoring -> plays');
const rb = resolveMedia(staff, q('p=prod-x&f=blind/set-q/B.mp4'), M, () => false);
check(rb.ok && rb.key === 'missioncontrol/media/prod-x/blind/set-q/B.mp4', 'media: blind letter streams by neutral name before scoring');
check(no(resolveMedia(staff, q('p=prod-x&f=blind/set-q/B.mp4&view=present'), M, () => true), 404), 'presentation: blind letter -> 404');
check(no(resolveMedia(staff, q('p=prod-x&f=v3.m4a&view=present'), M, () => true), 404), 'presentation: sealed version -> 404 even after scoring');
check(no(resolveMedia(staff, q('p=prod-x&f=v3-ctl.m4a&view=present'), M, () => true), 404), 'presentation: internal control -> 404');

// presentation sets
const map: PresentMap = { 'prod-x': { slug: 'prod-x', alias: 'Production B', approved: true, assets: ['trailer', 'soundtrack'], surprise: [] } };
const S = (f: (s: ReturnType<typeof newSet>) => void) => { const s = newSet('m', 'Meeting'); f(s); return s; };
check(presentAllows(null, map, 'prod-x', 'trailer'), 'presentation: no set -> shown');
check(!presentAllows(null, map, 'prod-z', 'trailer'), 'presentation: production unknown to the presentation -> 404');
check(!presentAllows(S((s) => s.hide.productions.push('prod-x')), map, 'prod-x', 'trailer'), 'presentation: hidden production -> 404');
check(!presentAllows(S((s) => s.alias.push('prod-x')), map, 'prod-x', 'trailer'), 'presentation: aliased production -> 404');
check(!presentAllows(S((s) => s.hide.windows.push('sound')), map, 'prod-x', 'trailer'), 'presentation: Sound window hidden -> 404');
check(!presentAllows(S((s) => { s.hide.assets['prod-x'] = ['trailer']; }), map, 'prod-x', 'trailer'), 'presentation: trailer asset hidden -> 404');
check(presentAllows(S((s) => { s.hide.assets['prod-x'] = ['magazine']; }), map, 'prod-x', 'trailer'), 'presentation: another asset hidden -> trailer still shown');

// range
check(cleanRange('bytes=0-') === 'bytes=0-' && cleanRange('bytes=100-199') === 'bytes=100-199' && cleanRange('bytes=-500') === 'bytes=-500', 'range: single ranges pass');
check(cleanRange('bytes=0-1,5-9') === null && cleanRange('items=0-1') === null && cleanRange('bytes=a-b') === null, 'range: multi/garbage ignored');

// listen view: sealed metadata withheld
const lv = listenView(M, { 'set-q': null });
const lvs = JSON.stringify(lv);
check(!lvs.includes('secret-hash') && !lvs.includes('v3.m4a') && lv.items.find((i) => i.id === 'v3')!.gain_db === null, 'listen view: sealed version has no files/hash/gain before scoring');
check(!lvs.includes('blindkey') && lv.blind[0].submitted === null, 'listen view: no sealed path, set not submitted');
const lv2 = listenView(M, { 'set-q': { set_id: 'set-q' } as Submission });
check(JSON.stringify(lv2).includes('v3.m4a'), 'listen view: sealed version opens after scoring');

// key mapping heuristics (synthetic keys of several shapes)
check(JSON.stringify(keyMapping({ A: 'v3', B: 'v2', C: 'v3-ctl' }, ['A', 'B', 'C'])) === '{"A":"v3","B":"v2","C":"v3-ctl"}', 'key: {A: version}');
check(keyMapping({ set: 'q', key: { A: { version: 'v3' }, B: { version: 'v2' }, C: { file: 'v3-ctl.mp4' } } }, ['A', 'B', 'C'])?.C === 'v3-ctl.mp4', 'key: nested {key: {A: {version}}}');
check(keyMapping({ v3: 'A', v2: 'B', 'v3-ctl': 'C' }, ['A', 'B', 'C'])?.B === 'v2', 'key: inverted {version: letter}');
check(keyMapping([{ letter: 'A', version: 'v3' }, { letter: 'B', version: 'v2' }, { letter: 'C', version: 'x' }], ['A', 'B', 'C'])?.A === 'v3', 'key: array of {letter, version}');
check(keyMapping({ note: 'unknown shape' }, ['A', 'B', 'C']) === null, 'key: unknown shape -> null (UI shows the raw key)');

// ---------------------------------------------------------------- handlers (routes) with injected I/O
const KEY = { A: 'v3-ctl', B: 'v3', C: 'v2' };
let saved: Submission | null = null, reads: string[] = [], inbox: Record<string, unknown>[] = [];
const deps = (viewer: { role: string } | null, over: Partial<Deps> = {}): Deps => ({
  viewer: async () => (viewer ? { userId: 'u1', staff: { role: viewer.role, name: 'Operator' } } : null),
  manifest: async (s) => (s === 'prod-x' ? M : null),
  submitted: async () => saved != null,
  submission: async () => saved,
  save: async (s) => { if (saved) return 'exists'; saved = s; return 'ok'; },
  reveal: async (_s, set): Promise<Reveal | null> => { reads.push(set); return saved ? { key: KEY, mapping: keyMapping(KEY, ['A', 'B', 'C']), level_per_letter: null, media: null } : null; },
  blob: async (_k, range) => ({ statusCode: 200, stream: new Response('0123456789').body, headers: new Headers(range ? { 'content-range': 'bytes 0-3/10', 'content-length': '4' } : { 'content-length': '10' }) }),
  presentAllows: async () => true,
  inbox: async (it) => { inbox.push(it); },
  itemId: (t) => `${t}-abc`,
  now: () => Date.UTC(2026, 11, 9, 20),
  ...over,
});
const U = (s: string) => `http://x/api?${s}`;
const admin = { role: 'admin' }, reviewer = { role: 'reviewer' };

check((await mediaGET(new Request(U('p=prod-x&f=v1.m4a')), deps(null))).status === 401, 'route media: signed out -> 401');
const full = await mediaGET(new Request(U('p=prod-x&f=v1.m4a')), deps(reviewer));
check(full.status === 200 && full.headers.get('accept-ranges') === 'bytes' && full.headers.get('content-type') === 'audio/mp4', 'route media: 200 with Accept-Ranges');
const part = await mediaGET(new Request(U('p=prod-x&f=v1.mp4'), { headers: { range: 'bytes=0-3' } }), deps(reviewer));
check(part.status === 206 && part.headers.get('content-range') === 'bytes 0-3/10' && part.headers.get('content-length') === '4', 'route media: Range -> 206 + Content-Range');
let sentRange: string | null = 'unset';
await mediaGET(new Request(U('p=prod-x&f=v1.mp4'), { headers: { range: 'bytes=0-1,4-5' } }), deps(reviewer, { blob: async (_k, r) => { sentRange = r; return { statusCode: 200, stream: new Response('x').body, headers: new Headers() }; } }));
check(sentRange === null, 'route media: multi-range not forwarded upstream');
const body = await (await mediaGET(new Request(U('p=prod-x&f=v1.m4a')), deps(reviewer))).text();
check(!/blob\.vercel-storage|token|BLOB_/i.test(body + JSON.stringify([...full.headers])), 'route media: no Blob URL or token in the response');
check((await mediaGET(new Request(U('p=prod-x&f=v3.m4a')), deps(reviewer))).status === 423, 'route media: sealed version before scoring -> 423');
check((await mediaGET(new Request(U('p=prod-x&f=v1.m4a&view=present')), deps(reviewer, { presentAllows: async () => false }))).status === 404, 'route media: hidden in the active presentation set -> 404');
check((await mediaGET(new Request(U('p=prod-x&f=blind/set-q/A.mp4&view=present')), deps(reviewer))).status === 404, 'route media: blind in presentation -> 404');

// listen GET before submit: no key anywhere, key store never read
reads = [];
const g1 = await listenGET(new Request(U('p=prod-x')), deps(reviewer));
const g1s = await g1.text();
check(g1.status === 200 && reads.length === 0 && JSON.stringify(JSON.parse(g1s).reveal) === '{}' && !g1s.includes('"A":"v3') && JSON.parse(g1s).blind[0].submitted === null && JSON.parse(g1s).can_submit === false, 'route listen: before submit the key is never read nor sent; reviewer cannot submit');
check((await (await listenGET(new Request(U('p=prod-x&view=present')), deps(admin))).json()).withheld === true, 'route listen: presentation withheld');
check((await listenGET(new Request(U('p=prod-x')), deps(null))).status === 401, 'route listen: signed out -> 401');
// POST
const post = (who: { role: string } | null, b: unknown, s = 'p=prod-x&set=set-q') => listenPOST(new Request(U(s), { method: 'POST', body: JSON.stringify(b) }), deps(who));
check((await post(reviewer, good)).status === 403 && saved === null, 'route submit: non-admin staff -> 403, nothing saved');
check((await post(null, good)).status === 401, 'route submit: signed out -> 401');
check((await post(admin, { letters: { A: letter(9) } })).status === 400 && saved === null, 'route submit: incomplete -> 400, nothing saved');
check((await post(admin, good, 'p=prod-x&set=set-zz')).status === 404, 'route submit: unknown set -> 404');
check((await post(admin, good, 'p=prod-x&set=set-q&view=present')).status === 403, 'route submit: presentation -> 403');
const sres = await post(admin, good);
const sj = await sres.json();
check(sres.status === 200 && saved !== null && sj.ledger === 'queued', 'route submit: admin -> saved, ledger inbox queued');
check(sj.reveal?.['set-q']?.mapping?.A === 'v3-ctl' && sj.blind[0].submitted.letters.A.index === 90, 'route submit: key revealed only now, with weighted totals');
check(inbox.length === 1 && inbox[0].kind === 'csi' && (inbox[0].payload as { set_id: string }).set_id === 'set-q', 'route submit: inbox item kind csi (-> csi.scored)');
check((await post(admin, { letters: { A: letter(10), B: letter(10), C: letter(10) } })).status === 409 && (saved as unknown as Submission).letters.A.index === 90, 'route submit: second submit -> 409, scores unchanged (write-once)');
check(JSON.stringify(await (await listenGET(new Request(U('p=prod-x')), deps(reviewer))).json()).includes('v3.m4a'), 'route listen: sealed versions playable after submit');
check((await mediaGET(new Request(U('p=prod-x&f=v3.m4a')), deps(reviewer))).status === 200, 'route media: sealed version streams after submit');

console.log(ok ? `\nALL ${n} PASS` : '\nFAILURES');
process.exit(ok ? 0 : 1);
