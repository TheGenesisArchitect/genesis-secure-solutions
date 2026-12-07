// Verify Mission Control (GEN-ENTERPRISE-ORCHESTRATION-004) locally against the private Blob snapshots: staff page
// renders productions, chamber, orders and feed; presentation mode uses the allowlisted projection and leaks nothing;
// signed-out callers get 401. Read-only: it signs in as an admin and looks.
//   node --env-file=.env.local scripts/verify-mission.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const OUT = process.argv[2] || path.join(os.tmpdir(), 'genovus-verify');
const PORT = 3917, ORIGIN = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
if (/prod/i.test(process.env.VERCEL_ENV ?? '')) throw new Error('refusing: production environment');
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = (r, w) => { if (r.error) throw new Error(`${w}: ${r.error.message}`); return r.data; };
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
const up = async () => { try { return (await fetch(ORIGIN, { redirect: 'manual' })).status > 0; } catch { return false; } };
if (await up()) throw new Error(`port ${PORT} is busy`);

const admin = must(await db.from('staff').select('user_id').eq('role', 'admin').limit(1).single(), 'admin');
const email = must(await db.auth.admin.getUserById(admin.user_id), 'email').user.email;
const dev = spawn('npx', ['next', 'dev', '-p', String(PORT)], { stdio: 'ignore', shell: true, env: { ...process.env } });
for (let i = 0; i < 150 && !(await up()); i++) await sleep(1000);

const CH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9499, profile = fs.mkdtempSync(path.join(os.tmpdir(), 'genovus-verify-'));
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

// signed out: the API refuses
check((await fetch(`${ORIGIN}/api/console/mission`)).status === 401, 'signed-out API call returns 401');
check((await fetch(`${ORIGIN}/api/console/mission?view=present`)).status === 401, 'signed-out presentation call returns 401');

await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const link = must(await db.auth.admin.generateLink({ type: 'magiclink', email }), 'link');
await go(`/auth/continue?t=${encodeURIComponent(link.properties.hashed_token)}&next=${encodeURIComponent('/console/mission')}`);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Continue/.test(x.textContent)); b && b.click(); return !!b; })()`);
for (let i = 0; i < 40 && !(await ev('location.pathname')).startsWith('/console'); i++) await sleep(250);
await go('/console/mission');
for (let i = 0; i < 40 && !(await ev(`document.querySelectorAll('.mc-card').length`)); i++) await sleep(250);
let t = await ev('document.body.innerText');
check(await ev(`document.querySelectorAll('.mc-card').length`) >= 4, `production cards render (${await ev(`document.querySelectorAll('.mc-card').length`)})`);
const show = JSON.parse(await ev(`fetch('/api/console/mission?view=present').then((r) => r.text())`));   // names come from the private snapshot, never this public file
check(show.projects.length >= 1 && show.projects.every((p) => t.includes(p.title)), `the approved samples are on screen (${show.projects.length})`);
check(/Live/.test(await ev(`document.querySelector('.mc-live')?.innerText || ''`)), 'live indicator is on');
check(await ev(`document.querySelectorAll('.mc-feed li').length`) >= 20, `activity feed renders (${await ev(`document.querySelectorAll('.mc-feed li').length`)} rows)`);
check(/engineering worker 1/.test(t) && /sequential queue/.test(t), 'capacity shows one real worker and says lanes are sequential');
check(await ev(`!!document.querySelector('a[href="/console/mission"]')`), 'Mission Control is in the console nav');
await shot('mc-staff', 2000);
let t0 = Date.now();
await ev(`document.querySelector('.mc-card').click()`);
for (let i = 0; i < 40 && !(await ev(`!!document.querySelector('.mc-chamber')`)); i++) await sleep(25);
check(Date.now() - t0 < 1000 && await ev(`document.querySelectorAll('.mc-plan article').length`) >= 5, `chamber opens with milestones (${Date.now() - t0} ms incl. round trips)`);
check(await ev(`document.querySelectorAll('.mc-timeline i').length`) > 20, 'chamber timeline plots recorded events');
await ev(`[...document.querySelectorAll('.mc-chamber button')].find((b) => /Replay/.test(b.textContent)).click()`); await sleep(900);
check(/history replay/i.test(await ev(`document.querySelector('.mc-replay')?.innerText || ''`)), 'history replay is labelled as history');
await shot('mc-chamber', 2000);
// presentation mode
await ev(`[...document.querySelectorAll('.mc-head button')].find((b) => /Presentation/.test(b.textContent)).click()`);
for (let i = 0; i < 40 && !(await ev(`document.querySelector('.mc')?.dataset.present === '1' && !!document.querySelector('.mc-card')`)); i++) await sleep(250);
await sleep(1500);
const pt = await ev(`document.querySelector('.mc').innerText`);
check(await ev(`getComputedStyle(document.querySelector('.mc')).position`) === 'fixed', 'presentation mode covers the console chrome');
check(!/\$\d/.test(pt) && !/[A-Z]:[\/]/.test(pt) && !/Projects\//.test(pt) && !/sha256|usd/i.test(pt), 'presentation screen shows no money, paths or hashes');
const staffOnly = JSON.parse(await ev(`fetch('/api/console/mission').then((r) => r.text())`)).projects.filter((p) => !p.sample).map((p) => p.title);
check(staffOnly.every((x) => !pt.includes(x)), `presentation shows only the approved samples (${staffOnly.length} others hidden)`);
const api = await ev(`fetch('/api/console/mission?view=present').then((r) => r.text())`);
check(api.includes('"mode":"presentation"') && !/"detail":|"evidence":|\$\d|"usd"/.test(api), 'presentation API serves the allowlisted projection only');
await shot('mc-present', 1800);
await ev(`localStorage.setItem('mc.present','0')`);
// mobile
await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await go('/console/mission'); await sleep(1500);
check(await ev(`document.documentElement.scrollWidth <= 392`), `no sideways scroll at 390 px (${await ev('document.documentElement.scrollWidth')})`);
fs.writeFileSync(path.join(OUT, 'mc-phone.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));

ws.close(); chrome.kill(); spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F'], { stdio: 'ignore' });
spawn('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' });
setTimeout(() => process.exit(), 1500);
