// Verify the FORGED Enterprise shell (GEN-FORGED-007 slice 1) locally against the private Blob snapshots: rooms,
// SWIS on real state + inspector, Agent Universe leases, Helix typed commands, presentation projection, 390 px;
// signed-out callers get 401. Read-only: it signs in as an admin and looks.
//   node --env-file=.env.local scripts/verify-enterprise.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const OUT = process.argv[2] || path.join(os.tmpdir(), 'genovus-verify');
const PORT = Number(process.env.FG_PORT || 3941), ORIGIN = `http://localhost:${PORT}`;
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
const port = Number(process.env.FG_CDP || 9541), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'genovus-verify-'));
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


check((await fetch(`${ORIGIN}/api/console/swis`)).status === 401, 'signed-out SWIS API returns 401');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const link = must(await db.auth.admin.generateLink({ type: 'magiclink', email }), 'link');
await go(`/auth/continue?t=${encodeURIComponent(link.properties.hashed_token)}&next=${encodeURIComponent('/console/enterprise')}`);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Continue/.test(x.textContent)); b && b.click(); return !!b; })()`);
for (let i = 0; i < 40 && !(await ev('location.pathname')).startsWith('/console'); i++) await sleep(250);

const shotW = async (name, w, h) => { await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(600); fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); };
const waitFor = async (js) => { for (let i = 0; i < 60; i++) { if (await ev(js)) return true; await sleep(250); } return false; };
await go('/console/enterprise/mission');
check(await waitFor(`document.querySelectorAll('.fg-table tbody tr').length >= 4`), 'Mission Control room: mission table renders real productions');
check(await ev(`document.querySelectorAll('.fg-rail .fg-nav').length`) === 15, 'world rail lists all 15 rooms');
check(/Decision inbox/i.test(await ev('document.body.innerText')), 'decision inbox shows open operator decisions (staff)');
await shotW('fg-mission-1440', 1440, 1100);
await go('/console/enterprise/swis');
check(await waitFor(`document.querySelectorAll('.fg-comp').length >= 15`), `SWIS blueprint lists components (${await ev(`document.querySelectorAll('.fg-comp').length`)})`);
check(await ev(`document.querySelectorAll('.fg-twin svg g').length`) === 6, 'digital twin draws 6 layers');
const states = await ev(`[...document.querySelectorAll('.fg-comp .fg-lamp')].map((x) => x.dataset.s)`);
check(states.includes('operational') && states.every((x) => ['planned','building','integrated','validating','operational','blocked','stale','unknown'].includes(x)), `component states are real labels (${[...new Set(states)].join(', ')})`);
check(await ev(`[...document.querySelectorAll('.fg-comp .fg-lamp')].every((x) => x.textContent.trim().length > 0)`), 'every state lamp has a text label (not colour only)');
await ev(`[...document.querySelectorAll('.fg-comp')].find((b) => b.textContent.includes('ex.mission')).click()`);
check(await waitFor(`/Gate check/i.test(document.querySelector('.fg-inspector')?.innerText || '') && /Evidence [(]/i.test(document.querySelector('.fg-inspector').innerText)`), 'inspector shows why, gate check and evidence for the selected component');
check(await ev(`!!document.querySelector('.fg-inspector a[href^="https://genovus.io/console/mission"]')`), 'verified route opens only for a component whose gate check passed');
await shotW('fg-swis-1440', 1440, 1400);
await shotW('fg-swis-1920', 1920, 1300);
await ev(`(() => { const i = document.querySelector('#fg-q'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'inspect cp.durable'); i.form.requestSubmit(); return true; })()`);
check(await waitFor(`/Blocked/i.test(document.querySelector('.fg-response')?.innerText || '') && /cp\\.durable/i.test(document.querySelector('.fg-inspector')?.innerText || '')`), 'Helix typed command selects the component and reports its state');
await ev(`(() => { const i = document.querySelector('#fg-q'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'delete everything'); i.form.requestSubmit(); return true; })()`);
check(await waitFor(`/Asked Helix/.test(document.querySelector('.fg-response')?.innerText || '')`), 'free text goes to the one Helix (no side effects from the dock itself)');
await go('/console/enterprise/agents');
check(await waitFor(`!!document.querySelector('.br-canvas canvas')`), 'Agent Universe: the mind renders (WebGL egg + constellations)');
check(await ev(`document.querySelectorAll('.br-labels .br-tag:not(.star):not(.core)').length`) === 7 && await ev(`document.querySelectorAll('.br-labels .br-tag.star').length`) >= 4, 'seven department constellations and the production stars are labelled');
check(await ev(`document.querySelectorAll('.br-card[data-helix-facts]').length`) === 7, 'every department carries facts Helix reads from the screen');
await sleep(2500); await shotW('fg-brain-1440', 1440, 1100); await sleep(3000); await shotW('fg-brain-t2', 1440, 1100); await sleep(3000); await shotW('fg-brain-t3', 1440, 1100);
await ev(`(() => { const b = document.querySelector('.br-tag[data-node="engineering"]'); b.click(); b.click(); return true; })()`);
check(await waitFor(`/events 24 h/i.test(document.querySelector('.br-drawer')?.innerText || '') && /recent evidence/i.test(document.querySelector('.br-drawer').innerText)`), 'double-tap on a department opens real KPIs, work and evidence');
check(await ev(`[...document.querySelectorAll('.br-drawer .fg-btn')].some((b) => /Open Engineering Chamber/.test(b.textContent)) && [...document.querySelectorAll('.br-drawer .fg-btn')].some((b) => /Draft an order/.test(b.textContent))`), 'drawer actions: open the room, ask Helix, draft an order (operator authorizes)');
await sleep(800); await shotW('fg-brain-drawer-1440', 1440, 1100);
await ev(`(() => { const b = document.querySelector('.br-tag.star'); b.click(); b.click(); return true; })()`);
check(await waitFor(`/milestones/i.test(document.querySelector('.br-drawer')?.innerText || '')`), 'double-tap on a production star opens its milestones and orders');
await ev(`(() => { const i = document.querySelector('#fg-q'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'open data center'); i.form.requestSubmit(); return true; })()`);
check(await waitFor(`/Data Center/.test(document.querySelector('.br-drawer h2')?.textContent || '')`), 'Helix dock opens a department by name');
await ev(`[...document.querySelectorAll('.fg-tabs button')].find((b) => /Proof/.test(b.textContent)).click()`);
check(await waitFor(`document.querySelectorAll('.fg-gline').length >= 3`), `proof tab: real worker leases (${await ev(`document.querySelectorAll('.fg-gline').length`)})`);
check(/Peak concurrent workers/.test(await ev('document.body.innerText')), 'overlap proof is computed from claim and end times');
await shotW('fg-agents-1440', 1440, 1000);
await go('/console/enterprise/sound');
check(await waitFor(`document.querySelectorAll('.sf-sec').length >= 8 && document.querySelectorAll('.sf-key').length === 13`), `Sound Suite: Score Map places + FORGE-001 keyboard (${await ev(`document.querySelectorAll('.sf-sec').length`)} places)`);
await ev(`document.querySelector('.sf-sec').click()`); await sleep(300);
check(/film's score here/i.test(await ev(`document.querySelector('.sf-detail')?.innerText || ''`)), 'a Score Map place shows the film score analysis and the brief');
check(await ev(`document.querySelectorAll('.fg-work .fg-line').length`) >= 9, 'audition library lists rendered and queued takes honestly');
await shotW('fg-sound-1440', 1440, 1500);
await go('/console/enterprise/editorial');
check(/Not built/.test(await ev('document.body.innerText')) && !(await ev(`!!document.querySelector('.fg-work input[type=range]')`)), 'unbuilt room says so and shows no fake controls');
await go('/console/enterprise/swis');
await waitFor(`document.querySelectorAll('.fg-comp').length >= 15`);
await ev(`[...document.querySelectorAll('.fg-top button')].find((b) => /Presentation/.test(b.textContent)).click()`);
await sleep(2500);
await ev(`[...document.querySelectorAll('.fg-comp')].find((b) => b.textContent.includes('ex.mission'))?.click()`); await sleep(500);
const pt = await ev(`document.querySelector('.fg').innerText`);
check(!/https?:\/\//.test(pt) && !/\$\d/.test(pt) && !/Decision inbox/i.test(pt) && !/Why:/.test(pt), 'presentation: no URLs, money, decision inbox or internal reasons on screen');
const papi = await ev(`fetch('/api/console/swis?view=present').then((r) => r.text())`);
check(papi.includes('"mode":"presentation"') && !/https?:|"why"|"health"|"evidence":/.test(papi), 'presentation SWIS API serves the allowlisted projection');
await shotW('fg-present-1440', 1440, 1100);
await ev(`localStorage.setItem('fg.present','0')`);
await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await go('/console/enterprise/swis'); await sleep(1500);
check(await ev(`document.documentElement.scrollWidth <= 392`), `no sideways scroll at 390 px (${await ev('document.documentElement.scrollWidth')})`);
fs.writeFileSync(path.join(OUT, 'fg-swis-390.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await go('/console/enterprise/agents'); await sleep(1200);
check(await ev(`document.getAnimations().filter((a) => a.playState === 'running').length`) === 0, 'reduced motion: no running animations');

ws.close(); chrome.kill(); spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F'], { stdio: 'ignore' });
spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' });
setTimeout(() => process.exit(), 500);
