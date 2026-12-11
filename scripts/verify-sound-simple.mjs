// Render check for the SIMPLE Sound Suite listen path (operator 2026-12-10): read-only on a real production.
// Start listening -> blind A plays; A/B/C in the player; switching keeps the playhead; the sheet is the letter you hear;
// results collapse to one line. Every write to the real production's scores is blocked at the network layer.
//   FG_WEBPACK=1 FG_PORT=8812 node --env-file=<platform>/.env.local scripts/verify-sound-simple.mjs <real slug> [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const REAL = process.argv[2];
const OUT = process.argv[3] || path.join(os.tmpdir(), 'genovus-verify-sound-simple');
if (!REAL) throw new Error('usage: verify-sound-simple.mjs <real production slug> [outDir]');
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
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const link = must(await db.auth.admin.generateLink({ type: 'magiclink', email }), 'link');
  await go(`/auth/continue?t=${encodeURIComponent(link.properties.hashed_token)}&next=${encodeURIComponent('/console/enterprise')}`);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Continue/.test(x.textContent)); b && b.click(); return !!b; })()`);
  for (let i = 0; i < 40 && !(await ev('location.pathname'))?.startsWith('/console'); i++) await sleep(250);
  await ev(`localStorage.setItem('fg.present', '0')`);
  const writes = [];
  await cdp('Fetch.enable', { patterns: [{ urlPattern: `*sonicforge/listen?p=${REAL}*`, requestStage: 'Request' }] });
  on.set('Fetch.requestPaused', async (p) => {
    if (p.request.method !== 'GET') { writes.push(p.request.url); await cdp('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }); }
    else await cdp('Fetch.continueRequest', { requestId: p.requestId });
  });

  await go(`/console/enterprise/sound?p=${REAL}`);
  check(await waitFor(`!!document.querySelector('.sl-start .sl-go')`, 120), 'a "Start listening" button is the first thing in the Listen panel');
  await shot('simple-1-start', 1440, 1100);
  await ev(`document.querySelector('.sl-start .sl-go').click()`);
  check(await waitFor(`(() => { const v = document.querySelector('.sl-player video'); return v && !v.paused && v.currentTime > 2; })()`, 160), 'pressing Start listening PLAYS blind A (picture + sound)');
  check(await ev(`/Blind A/.test(document.querySelector('.sl-now').innerText)`), 'the player says Blind A');
  check(await ev(`document.querySelectorAll('.sl-transport .sl-big .sl-letter').length === 3`), 'A / B / C sit in the player transport');
  check(await ev(`!document.querySelector('.sl-start')`), 'the start card gets out of the way once listening');
  await ev(`document.querySelector('.sl-player video').currentTime = 30`); await sleep(1500);
  const t0 = await ev(`document.querySelector('.sl-player video').currentTime`);
  await ev(`[...document.querySelectorAll('.sl-transport .sl-letter')].find((b) => b.textContent === 'B').click()`);
  check(await waitFor(`/Blind B/.test(document.querySelector('.sl-now').innerText)`), 'B loads from the player');
  await sleep(3000);
  const t1 = await ev(`document.querySelector('.sl-player video').currentTime`);
  const playing = await ev(`!document.querySelector('.sl-player video').paused`);
  check(Math.abs(t1 - t0) < 5 && t1 > 29 && playing, `switching A->B keeps the playhead and keeps playing (${t0.toFixed(1)} s -> ${t1.toFixed(1)} s)`);
  check(await ev(`/your score for b/i.test(document.querySelector('.sl-blind .fg-label').innerText)`), 'the score sheet follows the letter you hear (B)');
  check(await ev(`document.querySelectorAll('.sl-quick input[type=range]').length === 8`), '8 sliders, one per CSI criterion');
  await ev(`(() => { const i = document.querySelector('.sl-quick input[type=range]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '7.5'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  check(await waitFor(`document.querySelector('.sl-progress').innerText.includes('B 1' + '/8')`), 'moving a slider records it (B 1/8)');
  check(await ev(`!document.querySelector('.sl-submit button')`), 'no Submit until every letter is rated (and no confirm step)');
  await shot('simple-2-listening', 1440, 1500);
  check(await ev(`[...document.querySelectorAll('.sl-result summary')].some((s) => /v3\.0 exam/.test(s.innerText) && /76\.5/.test(s.innerText))`), 'the scored v3.0 set shows as one results line (A os-v3.0 76.5 ...)');
  check(await ev(`(() => { const d = document.querySelector('details.sw-eng'); return !!d && !d.open; })()`), 'engineering details are folded away (closed) under the listening panel');
  check(writes.length === 0, `no write request to the real production (${writes.length})`);
} catch (e) { console.log('FAIL  ' + (e?.stack || e)); fails++; }
finally {
  ws.close(); chrome.kill(); spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F'], { stdio: 'ignore' });
  spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' });
}
console.log(fails ? `\n${fails} FAIL` : '\nALL PASS'); process.exit(fails ? 1 : 0);
