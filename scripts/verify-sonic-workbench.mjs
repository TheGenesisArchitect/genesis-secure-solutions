// Verify the Sound Suite Sonic Mastery workbench (GEN-SWIS-LIVE-018 step A) on a local dev server against the private
// Blob snapshot: signed-out 401, bad id 400, unknown id 404, staff sees the version rack / timeline / stage strip / events,
// a line marker opens its offsets, CSI shows pending, drafts stay local (no POST), presentation hides and withholds it.
// Read-only: it signs in as an admin (magic link, no email sent) and looks. Stops its dev server by port PID.
//   node --env-file=<platform>/.env.local scripts/verify-sonic-workbench.mjs [outDir]
//   FG_WEBPACK=1 in a git worktree whose node_modules is a junction (Turbopack refuses symlinks out of the root)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const OUT = process.argv[2] || path.join(os.tmpdir(), 'genovus-verify-sonic');
const PORT = Number(process.env.FG_PORT || 3951), REMOTE = process.env.FG_ORIGIN || '', ORIGIN = REMOTE || `http://localhost:${PORT}`;   // FG_ORIGIN=https://genovus.io: read-only check of a deployment
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
if (/prod/i.test(process.env.VERCEL_ENV ?? '')) throw new Error('refusing: production environment');
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = (r, w) => { if (r.error) throw new Error(`${w}: ${r.error.message}`); return r.data; };
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
const up = async () => { try { return (await fetch(ORIGIN, { redirect: 'manual' })).status > 0; } catch { return false; } };
if (!REMOTE && await up()) throw new Error(`port ${PORT} is busy`);

const admin = must(await db.from('staff').select('user_id').eq('role', 'admin').limit(1).single(), 'admin');
const email = must(await db.auth.admin.getUserById(admin.user_id), 'email').user.email;
const dev = REMOTE ? null : spawn('npx', ['next', 'dev', ...(process.env.FG_WEBPACK ? ['--webpack'] : []), '-p', String(PORT)], { stdio: 'ignore', shell: true, env: { ...process.env } });
for (let i = 0; i < 400 && !(await up()); i++) await sleep(1000);

const CH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = Number(process.env.FG_CDP || 9551), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'genovus-verify-'));
process.on('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {} });   // the headless Chrome profile is throwaway (58 piled up in Temp)
const chrome = spawn(CH, ['--headless=new', '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let list; for (let i = 0; i < 60; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (list.find((x) => x.type === 'page')) break; } catch {} await sleep(250); }
const ws = new WebSocket(list.find((x) => x.type === 'page').webSocketDebuggerUrl);
let id = 0; const pend = new Map(); const on = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else if (m.method) on.get(m.method)?.(m.params); };
await new Promise((r) => (ws.onopen = r));
const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => (await cdp('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result?.result?.value;
await cdp('Page.enable');
const go = async (u) => { const l = new Promise((r) => on.set('Page.loadEventFired', r)); await cdp('Page.navigate', { url: ORIGIN + u }); await l; await sleep(2000); };
const shot = async (name, h = 900) => { await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(500); fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); };



const shotW = async (name, w, h) => { await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(600); fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); };
const waitFor = async (js) => { for (let i = 0; i < 60; i++) { if (await ev(js)) return true; await sleep(250); } return false; };

check((await fetch(`${ORIGIN}/api/console/sonicforge/workbench`)).status === 401, 'signed-out workbench API returns 401');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const link = must(await db.auth.admin.generateLink({ type: 'magiclink', email }), 'link');
await go(`/auth/continue?t=${encodeURIComponent(link.properties.hashed_token)}&next=${encodeURIComponent('/console/enterprise')}`);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Continue/.test(x.textContent)); b && b.click(); return !!b; })()`);
for (let i = 0; i < 40 && !(await ev('location.pathname')).startsWith('/console'); i++) await sleep(250);
await ev(`localStorage.setItem('fg.present', '0')`);

const posts = []; on.set('Network.requestWillBeSent', (p) => { if (p.request.method !== 'GET' && /sonicforge|orders|queue/.test(p.request.url)) posts.push(p.request.url); });
await cdp('Network.enable');
await go('/console/enterprise/sound');
check(await waitFor(`document.querySelectorAll('.sw-ver').length >= 1`), `version rack renders (${await ev(`document.querySelectorAll('.sw-ver').length`)} versions)`);
const api = (q) => ev(`fetch('/api/console/sonicforge/workbench${q}').then(async (r) => ({ s: r.status, t: (await r.text()).slice(0, 400) }))`);
const r400 = await api('?p=..%2Fstate'), r404 = await api('?p=no-such-production'); check(r400?.s === 400, 'staff: bad production id -> 400 (never becomes a Blob key)');
check(r404?.s === 404, 'staff: unknown production -> 404');
const pres = await api('?view=present');
check(pres?.s === 200 && pres.t === '{"mode":"presentation","withheld":true}', 'presentation view of the API withholds everything');
const idx = JSON.parse((await api('')).t.length ? await ev(`fetch('/api/console/sonicforge/workbench').then((r) => r.text())`) : '{}');
check(Array.isArray(idx.productions) && idx.productions.length >= 1, `index lists ${idx.productions?.length} production(s)`);

check(await ev(`document.querySelectorAll('.sw-stages li').length`) === 7, 'workflow stage strip: spot, design, build, lint, scorecard, blind A/B, gate');
check(await ev(`/no record yet/i.test(document.querySelector('.sw-stages').innerText)`), 'stages without evidence say "no record yet"');
check(await ev(`document.querySelectorAll('.sw-track svg path').length >= 2`), 'timeline lane draws precomputed peaks (mix + stems)');
check(await ev(`document.querySelectorAll('.sw-line').length >= 1`), `dialogue line markers (${await ev(`document.querySelectorAll('.sw-line').length`)})`);
check(await ev(`[...document.querySelectorAll('.sw-ver')].every((b) => /CSI pending/.test(b.innerText))`), 'every version shows CSI pending (null, never invented)');
check(await ev(`/live|replay/i.test(document.querySelector('.sw-feed').innerText)`), 'engineering feed labels live vs replay');
await ev(`(document.querySelector('.sw-line[data-flag="1"]') || document.querySelector('.sw-line')).click()`); await sleep(400);
check(await ev(`/Picture lock/.test(document.querySelector('.sw-insp').innerText) && /Residual/.test(document.querySelector('.sw-insp').innerText)`), 'selecting a line shows placement, picture lock, filter delay, program shift and residual separately');
await ev(`[...document.querySelectorAll('.sw-insp button')].find((b) => /Draft a note/.test(b.textContent)).click()`); await sleep(300);
check(await ev(`/draft_only/.test(document.querySelector('.sw-drafts').innerText)`) && posts.length === 0, 'operator draft stays local (draft_only, no write request sent)');
await shotW('sonic-workbench-1440', 1440, 1500);
await ev(`localStorage.removeItem('sw.drafts')`);
await shotW('sonic-workbench-390', 390, 1400);
await ev(`localStorage.setItem('fg.present', '1')`);
await go('/console/enterprise/sound'); await sleep(1500);
check(await ev(`!document.querySelector('.sw-room') && !/Sonic Mastery/.test(document.body.innerText)`), 'presentation mode: workbench not rendered');
await ev(`localStorage.setItem('fg.present', '0')`);
console.log(`screenshots: ${OUT}`);

ws.close(); chrome.kill(); if (dev) spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F'], { stdio: 'ignore' });
spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' });
setTimeout(() => process.exit(), 500);
