// Render check for Sound Suite listen + score (order SOUND-LISTEN-SCORE) on a local dev server with headless Chrome.
//  REAL production (read-only, from ?p=<slug>): Needs scoring lists the blind set first, a rack Play starts the shared
//    transport, switching versions keeps the playhead and applies the level match, Range streaming (206), sealed named
//    versions 423, blind letters play, the scoring sheet starts EMPTY with Submit disabled, the key is not in any
//    payload, and NO write request is sent (a listen POST to the real production is blocked at the network layer).
//  FIXTURE production (synthetic, neutral, created here and deleted afterwards): the full submit -> reveal path with
//    a synthetic key, write-once 409, and the sealed version opening after the submit.
// Stops its dev server by port PID only (never all node). Screenshots to <outDir>.
//   FG_WEBPACK=1 FG_PORT=8812 node --env-file=<platform>/.env.local scripts/verify-sound-listen.mjs <real slug> [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { put, del, list, get } from '@vercel/blob';

const REAL = process.argv[2];
const OUT = process.argv[3] || path.join(os.tmpdir(), 'genovus-verify-sound-listen');
if (!REAL) throw new Error('usage: verify-sound-listen.mjs <real production slug> [outDir]');
const FX = 'fixture-sound-check', FXSET = 'set-fx';
const PORT = Number(process.env.FG_PORT || 8812), ORIGIN = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
if (/prod/i.test(process.env.VERCEL_ENV ?? '')) throw new Error('refusing: production environment');
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = (r, w) => { if (r.error) throw new Error(`${w}: ${r.error.message}`); return r.data; };
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };
const up = async () => { try { return (await fetch(ORIGIN, { redirect: 'manual' })).status > 0; } catch { return false; } };
if (await up()) throw new Error(`port ${PORT} is busy`);

// ---------------------------------------------------------------- synthetic fixture (Blob, private)
const J = { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0 };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-fx-'));
const ff = (args) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' }); if (r.status) throw new Error('ffmpeg failed'); };
ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=8', '-c:a', 'aac', '-b:a', '128k', path.join(tmp, 'a.m4a')]);
ff(['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=8', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', path.join(tmp, 'v.mp4')]);
const rubric = { name: 'CSI v1', criteria: ['emotional_impact', 'music_progression', 'ear_candy', 'dialogue', 'foley_realism', 'dynamics_silence', 'sonic_identity', 'technical_mixing'], weights: { emotional_impact: 20, music_progression: 20, ear_candy: 15, dialogue: 10, foley_realism: 10, dynamics_silence: 10, sonic_identity: 10, technical_mixing: 5 }, formula: 'sum(weight x rating) / 10', pass: { overall: 90, each: 8 }, na: [] };
const fxItem = (id, sealed, ctl = false) => ({ id, kind: 'version', group: 'trailer', label: id, duration_s: 8, gain_db: id === 'fx-v1' ? 0.9 : 0, gain_ref: 'fx-v2', sealed_by: sealed, internal_control: ctl, files: { audio: { path: `${id}.m4a`, type: 'audio/mp4', codec: 'aac 128k' }, video: { path: `${id}.mp4`, type: 'video/mp4', codec: 'h264 320x180' } } });
const fxManifest = { schema: 'sonic.media/1', production: FX, generated_at: new Date().toISOString(), tenant_id: 'genovus', reference_version: 'fx-v2',
  items: [fxItem('fx-v1', null), fxItem('fx-v2', null), fxItem('fx-v3', FXSET), fxItem('fx-ctl', FXSET, true)], takes: [],
  blind: [{ set_id: FXSET, title: 'fixture exam', letters: ['A', 'B', 'C'], duration_s: 8, files: Object.fromEntries(['A', 'B', 'C'].map((L) => [L, { path: `blind/${FXSET}/${L}.mp4`, type: 'video/mp4' }])),
    level_match: { target_I_LUFS: -14, spread_LU: 0.01, tolerance_LU: 0.5, note: 'synthetic' }, rubric, hard_gates: [], sealed_members: ['fx-v3', 'fx-ctl'] }] };
const fxBench = { schema: 'sonic.workbench/1', contract: 'synthetic fixture', generated_at: new Date().toISOString(), stale_after_s: 86400, tenant_id: 'genovus', project_id: FX,
  production: { slug: FX, title: 'Fixture production', client: 'Fixture' }, order_id: null, attempt_id: null, modes: {}, selected: null, versions: [], stages: [], conflicts: [],
  csi: { value: null, status: 'pending', rubric: 'CSI v1' }, events: [] };
const fxPrefixes = [`missioncontrol/media/${FX}/`, `missioncontrol/blindkey/${FX}/`, `missioncontrol/blindscores/${FX}/`];
async function teardown() {
  for (const prefix of fxPrefixes) { const r = await list({ prefix, limit: 200 }); if (r.blobs.length) await del(r.blobs.map((b) => b.pathname)); }
  await del(`missioncontrol/sonicworkbench/${FX}.json`).catch(() => {});
  // the fixture's Mission Control inbox item (never applied: the fixture is not a production)
  const r = await list({ prefix: 'missioncontrol/inbox/', limit: 1000 });
  for (const b of r.blobs.filter((x) => /^missioncontrol\/inbox\/[^/]+\.json$/.test(x.pathname))) {
    const g = await get(b.pathname, { access: 'private', useCache: false }).catch(() => null);
    const t = g?.stream ? await new Response(g.stream).text() : '';
    if (t.includes(`"project":"${FX}"`)) { await del(b.pathname); console.log(`fixture inbox item removed: ${b.pathname.split('/').pop()}`); }
  }
}
await teardown();
for (const it of fxManifest.items) { await put(`missioncontrol/media/${FX}/${it.id}.m4a`, fs.readFileSync(path.join(tmp, 'a.m4a')), { ...J, contentType: 'audio/mp4' }); await put(`missioncontrol/media/${FX}/${it.id}.mp4`, fs.readFileSync(path.join(tmp, 'v.mp4')), { ...J, contentType: 'video/mp4' }); }
for (const L of ['A', 'B', 'C']) await put(`missioncontrol/media/${FX}/blind/${FXSET}/${L}.mp4`, fs.readFileSync(path.join(tmp, 'v.mp4')), { ...J, contentType: 'video/mp4' });
await put(`missioncontrol/blindkey/${FX}/${FXSET}/key.json`, JSON.stringify({ A: 'fx-ctl', B: 'fx-v3', C: 'fx-v2' }), J);
await put(`missioncontrol/media/${FX}/manifest.json`, JSON.stringify(fxManifest), J);
await put(`missioncontrol/sonicworkbench/${FX}.json`, JSON.stringify(fxBench), J);
console.log('fixture uploaded');

// ---------------------------------------------------------------- dev server + chrome
const admin = must(await db.from('staff').select('user_id').eq('role', 'admin').limit(1).single(), 'admin');
const email = must(await db.auth.admin.getUserById(admin.user_id), 'email').user.email;
const dev = spawn('npx', ['next', 'dev', ...(process.env.FG_WEBPACK ? ['--webpack'] : []), '-p', String(PORT)], { stdio: 'ignore', shell: true, env: { ...process.env } });
for (let i = 0; i < 400 && !(await up()); i++) await sleep(1000);
const CH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const cport = Number(process.env.FG_CDP || 9561), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'genovus-verify-'));
process.on('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {} });   // the headless Chrome profile is throwaway (58 piled up in Temp)
const chrome = spawn(CH, ['--headless=new', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--remote-debugging-port=${cport}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let tabs; for (let i = 0; i < 60; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${cport}/json`)).json(); if (tabs.find((x) => x.type === 'page')) break; } catch {} await sleep(250); }
const ws = new WebSocket(tabs.find((x) => x.type === 'page').webSocketDebuggerUrl);
let id = 0; const pend = new Map(); const on = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else if (m.method) on.get(m.method)?.(m.params); };
await new Promise((r) => (ws.onopen = r));
const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => (await cdp('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result?.result?.value;
await cdp('Page.enable');
const go = async (u) => { const l = new Promise((r) => on.set('Page.loadEventFired', r)); await cdp('Page.navigate', { url: ORIGIN + u }); await l; await sleep(2500); };
const shot = async (name, w, h) => { await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(700); fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); };
const waitFor = async (js, n = 80) => { for (let i = 0; i < n; i++) { if (await ev(js)) return true; await sleep(250); } return false; };
const api = (u, init) => ev(`fetch(${JSON.stringify(u)}, ${JSON.stringify(init ?? {})}).then(async (r) => ({ s: r.status, cr: r.headers.get('content-range'), ar: r.headers.get('accept-ranges'), t: r.headers.get('content-type')?.includes('json') ? await r.text() : '' }))`);

try {
  check((await fetch(`${ORIGIN}/api/console/sonicforge/media?p=${REAL}&f=x.m4a`)).status === 401, 'signed out: media 401');
  check((await fetch(`${ORIGIN}/api/console/sonicforge/listen?p=${REAL}`)).status === 401, 'signed out: listen 401');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const link = must(await db.auth.admin.generateLink({ type: 'magiclink', email }), 'link');
  await go(`/auth/continue?t=${encodeURIComponent(link.properties.hashed_token)}&next=${encodeURIComponent('/console/enterprise')}`);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Continue/.test(x.textContent)); b && b.click(); return !!b; })()`);
  for (let i = 0; i < 40 && !(await ev('location.pathname'))?.startsWith('/console'); i++) await sleep(250);
  await ev(`localStorage.setItem('fg.present', '0')`);

  // block ANY write to the real production's scores at the network layer (the exam must never be touched by a check)
  const writes = [];
  await cdp('Fetch.enable', { patterns: [{ urlPattern: `*sonicforge/listen?p=${REAL}*`, requestStage: 'Request' }] });
  on.set('Fetch.requestPaused', async (p) => {
    if (p.request.method !== 'GET') { writes.push(p.request.url); await cdp('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }); }
    else await cdp('Fetch.continueRequest', { requestId: p.requestId });
  });

  // ------------------------------------------------ REAL production (read-only)
  await go(`/console/enterprise/sound?p=${REAL}`);
  check(await waitFor(`!!document.querySelector('.sl-needs li')`), 'Needs scoring renders');
  check(await ev(`document.querySelector('.sl-needs li')?.dataset.k === 'blind'`), `blind set listed first: "${await ev(`document.querySelector('.sl-needs li')?.innerText.split('\\n')[0]`)}"`);
  const L = JSON.parse((await api(`/api/console/sonicforge/listen?p=${REAL}`)).t || '{}');
  const set = L.blind?.[0];
  check(!!set && set.submitted === null && JSON.stringify(L.reveal) === '{}', 'listen API: blind set unsubmitted, nothing revealed');
  check(!JSON.stringify(L).includes('blindkey') && !/OPEN_AFTER|KEY_v/i.test(JSON.stringify(L)), 'listen API: no sealed path or key file name in the payload');
  const sealedV = L.items.find((i) => i.sealed_by);
  check(!!sealedV && !sealedV.files.audio && sealedV.gain_db === null, `sealed named version ${sealedV?.id} has no files or gain in the payload`);
  const open = L.items.find((i) => !i.sealed_by && i.files.audio);
  const r206 = await api(`/api/console/sonicforge/media?p=${REAL}&f=${encodeURIComponent(open.files.audio.path)}`, { headers: { range: 'bytes=0-1023' } });
  check(r206.s === 206 && /^bytes 0-1023\//.test(r206.cr ?? '') && r206.ar === 'bytes', `Range on ${open.id}.m4a -> 206 ${r206.cr}`);
  const rb = await api(`/api/console/sonicforge/media?p=${REAL}&f=${encodeURIComponent(set.files.A.path)}`, { headers: { range: 'bytes=0-99' } });
  check(rb.s === 206, 'blind letter A streams (206) under its neutral name');
  check((await api(`/api/console/sonicforge/media?p=${REAL}&f=${encodeURIComponent(sealedV.id + '.m4a')}`)).s === 423, 'sealed named version -> 423 before scoring');
  check((await api(`/api/console/sonicforge/media?p=${REAL}&f=${encodeURIComponent(set.files.A.path)}&view=present`)).s === 404, 'presentation: blind letter -> 404');
  check((await api(`/api/console/sonicforge/media?p=${REAL}&f=..%2Fstate.json`)).s === 400, 'traversal path -> 400');

  await ev(`[...document.querySelectorAll('.sw-play')].find((b) => /os-v2\\.3|reference/.test(b.getAttribute('aria-label')) )?.click() ?? document.querySelector('.sw-play').click()`);
  check(await waitFor(`(() => { const v = document.querySelector('.sl-player video'); return v && !v.paused && v.currentTime > 2; })()`, 120), 'rack Play: the shared transport plays the version (picture + score)');
  await ev(`document.querySelector('.sl-player video').currentTime = 30`); await sleep(1500);
  const t0 = await ev(`document.querySelector('.sl-player video').currentTime`);
  await ev(`[...document.querySelectorAll('.sl-chip')].find((b) => /\\+0\\.9/.test(b.innerText))?.click()`);
  check(await waitFor(`/applied/.test(document.querySelector('.sl-now').innerText) && /\\+0\\.9/.test(document.querySelector('.sl-now').innerText)`), 'switching shows gain to match and the applied gain');
  await sleep(2500);
  const t1 = await ev(`document.querySelector('.sl-player video').currentTime`);
  check(Math.abs(t1 - t0) < 4 && t1 > 29, `switching versions keeps the playhead (${t0.toFixed(1)} s -> ${t1.toFixed(1)} s)`);
  await shot('sound-listen-1440-playing', 1440, 1700);
  await ev(`document.querySelector('.sl-letter').click()`); await sleep(2500);
  check(await ev(`/Blind A/.test(document.querySelector('.sl-now').innerText) && /no gain applied/.test(document.querySelector('.sl-now').innerText)`), 'blind A plays in the same transport, no audition gain');
  check(await ev(`[...document.querySelectorAll('.sl-crit input[type=number]')].every((i) => i.value === '')`), 'scoring sheet starts empty (no default scores)');
  check(await ev(`[...document.querySelectorAll('.sl-letterform legend b')].every((b) => b.innerText === '—')`), 'CSI shows — until all 8 criteria are rated');
  check(await ev(`[...document.querySelectorAll('.sl-submit button')].find((b) => /Submit scores/.test(b.textContent))?.disabled === true`), 'Submit disabled until every letter is fully rated');
  await ev(`document.getElementById('sl-blind-${set.set_id}').scrollIntoView()`);
  await shot('sound-listen-1440-blind', 1440, 1100);
  await ev(`window.scrollTo(0, 0)`);
  // Helix voice path: play a version by name through the ws-media event
  const hx = await ev(`new Promise((res) => window.dispatchEvent(new CustomEvent('genovus:ws-media', { detail: { action: 'play', take: 'os-v2.2a', reply: res } })))`);
  check(hx?.ok === true && /2\.2a/.test(hx.loaded), `Helix ws-media plays a version by name (${JSON.stringify(hx)})`);
  const hs = await ev(`new Promise((res) => window.dispatchEvent(new CustomEvent('genovus:ws-media', { detail: { action: 'play', take: '${sealedV.id}', reply: res } })))`);
  check(hs?.ok === false && /sealed/.test(hs.error), 'Helix cannot play a sealed version by name');
  await shot('sound-listen-390', 390, 1500);
  check(writes.length === 0, 'no write request was sent for the real production');

  // ------------------------------------------------ FIXTURE: full submit -> reveal
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await go(`/console/enterprise/sound?p=${FX}`);
  check(await waitFor(`!!document.querySelector('#sl-blind-${FXSET} .sl-crit input')`), 'fixture: blind sheet renders');
  // type scores like a person (React-controlled inputs): A all 9, B all 10 with technical 7, C all 6
  await ev(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const vals = { A: 9, B: 10, C: 6 };
    for (const [L, v] of Object.entries(vals)) for (const i of document.querySelectorAll('input[id^="sl-${FXSET}-' + L + '-"]')) { set.call(i, String(L === 'B' && i.id.endsWith('technical_mixing') ? 7 : v)); i.dispatchEvent(new Event('input', { bubbles: true })); }
    return true; })()`);
  await sleep(600);
  check(await ev(`[...document.querySelectorAll('#sl-blind-${FXSET} .sl-letterform legend b')].map((b) => b.innerText).join()`) === '90.0,98.5,60.0', 'fixture: weighted totals live in the draft (90.0, 98.5, 60.0)');
  await ev(`[...document.querySelectorAll('.sl-submit button')].find((b) => /Submit scores/.test(b.textContent)).click()`); await sleep(300);
  check(await ev(`/can.t be changed/.test(document.querySelector('.sl-submit').innerText)`), 'fixture: submit asks for a final yes');
  await ev(`[...document.querySelectorAll('.sl-submit button')].find((b) => /Yes, submit/.test(b.textContent)).click()`);
  check(await waitFor(`!!document.querySelector('.sl-reveal')`), 'fixture: submitted -> reveal shown');
  check(await ev(`[...document.querySelectorAll('.sl-reveal tbody tr')].map((r) => r.children[1].innerText).join()`) === 'fx-ctl,fx-v3,fx-v2', 'fixture: key revealed per letter');
  check(await ev(`/PASS/.test(document.querySelector('.sl-reveal tbody tr').innerText) && /below 8: Technical mixing/.test(document.querySelectorAll('.sl-reveal tbody tr')[1].innerText)`), 'fixture: pass rule applied (A passes, B fails on a criterion < 8)');
  check(await ev(`![...document.querySelectorAll('.sl-chip')].some((c) => c.dataset.sealed === '1')`), 'fixture: sealed versions open after the submit');
  await shot('sound-listen-1440-reveal-fixture', 1440, 1300);
  const again = await api(`/api/console/sonicforge/listen?p=${FX}&set=${FXSET}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ letters: {} }) });
  check(again.s === 400 || again.s === 409, 'fixture: a second submit is refused');
  const full = { letters: Object.fromEntries(['A', 'B', 'C'].map((L) => [L, { scores: Object.fromEntries(rubric.criteria.map((c) => [c, 10])) }])) };
  check((await api(`/api/console/sonicforge/listen?p=${FX}&set=${FXSET}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(full) })).s === 409, 'fixture: complete second submit -> 409 (write-once)');
  check((await api(`/api/console/sonicforge/media?p=${FX}&f=fx-v3.m4a`, { headers: { range: 'bytes=0-9' } })).s === 206, 'fixture: sealed version streams after submit');

  await ev(`localStorage.setItem('fg.present', '1')`);
  await go(`/console/enterprise/sound?p=${REAL}`); await sleep(1500);
  check(await ev(`!document.querySelector('.sl-room')`), 'presentation mode: listening room not rendered');
  check((await api(`/api/console/sonicforge/listen?p=${REAL}&view=present`)).t === '{"mode":"presentation","withheld":true}', 'presentation: listen API withheld');
  await ev(`localStorage.setItem('fg.present', '0')`);
} finally {
  await teardown();
  console.log('fixture removed');
  ws.close(); chrome.kill(); spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F'], { stdio: 'ignore' });
  spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${fails ? `${fails} FAILED` : 'ALL PASS'} · screenshots: ${OUT}`);
  setTimeout(() => process.exit(fails ? 1 : 0), 500);
}
