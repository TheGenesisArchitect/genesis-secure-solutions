// Verify the staff Data Center (production intelligence) on the PREVIEW database: every tab renders from the private
// Blob summary, the projects table carries CACS, recipes and scorecards show, and a project drill-down opens.
// Read-only: it signs in as an admin and looks.
//   node --env-file=.env.local scripts/verify-datacenter.mjs [outDir]   (VERIFY_WEBPACK=1 in a git worktree: Turbopack refuses a linked node_modules)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const OUT = process.argv[2] || path.join(os.tmpdir(), 'genovus-verify');
const PORT = 3913, ORIGIN = `http://localhost:${PORT}`;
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
const dev = spawn('npx', ['next', 'dev', '-p', String(PORT), ...(process.env.VERIFY_WEBPACK ? ['--webpack'] : [])], { stdio: 'ignore', shell: true, env: { ...process.env } });
for (let i = 0; i < 150 && !(await up()); i++) await sleep(1000);

const CH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9498, profile = fs.mkdtempSync(path.join(os.tmpdir(), 'genovus-verify-'));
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
const waitHall = async () => { for (let i = 0; i < 80; i++) { if (await ev(`document.querySelectorAll('.hall-root .rack-tag').length`) >= 26) return true; await sleep(250); } return false; };
const shot = async (name, h = 900) => { await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(500); fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); };
await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const link = must(await db.auth.admin.generateLink({ type: 'magiclink', email }), 'link');
await go(`/auth/continue?t=${encodeURIComponent(link.properties.hashed_token)}&next=${encodeURIComponent('/console/studio')}`);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Continue/.test(x.textContent)); b && b.click(); return !!b; })()`);
for (let i = 0; i < 40 && !(await ev('location.pathname')).startsWith('/console'); i++) await sleep(250);


await go('/console/datacenter');
let t = await ev('document.body.innerText');
check(/Every build, measured/.test(t) && /Cost per approved second/i.test(t), 'Data Center opens on Intelligence with the CACS tile');
check(/Mesiah & Zion/.test(t) && /The Last Two Normal People/.test(t) && /Broadway Musical/.test(t) && /Sundance Short/.test(t), 'projects table lists active and intake projects');
check(/\$0\.66\/s/.test(t), 'Mesiah & Zion CACS reads $0.66/s');
check(!/126%/.test(t) && /0% of \$10/.test(t), 'commercial baseline spend is outside the Clutch & Doodle build budget');
check(/What got better/.test(t) && /Latest lessons/.test(t), 'improvement log and lessons render');
check(await ev(`!!document.querySelector('a[href="/console/datacenter"]')`), 'Data Center is in the console nav');
await shot('dc-intelligence', 2200);
await go('/console/datacenter?tab=recipes');
t = await ev('document.body.innerText');
check(await ev(`document.querySelectorAll('.dc-recipe').length`) >= 16 && /R-S2V-DIALOG/.test(t) && /Candidate recipes/.test(t), `recipe library renders (${await ev(`document.querySelectorAll('.dc-recipe').length`)} cards)`);
await shot('dc-recipes', 2400);
await go('/console/datacenter?tab=scorecards');
check(/teaser57 v0\.4/.test(await ev('document.body.innerText')) && /Hold/i.test(await ev('document.body.innerText')), 'scorecards tab shows the v0.4 DMI hold');
await shot('dc-scorecards');
await go('/console/datacenter?tab=projects&project=mesiah-zion');
t = await ev('document.body.innerText');
check(/Deliveries/.test(t) && /teaser v3\.0/.test(t) && /Recipes used/.test(t), 'project drill-down shows deliveries, scorecards and recipes');
await shot('dc-project-mz', 2600);
await go('/console/datacenter?tab=scopes');
t = await ev('document.body.innerText');
check(/Built for expansion/.test(t) && /X2-vault-resize/.test(t) && /trailer60/.test(t) && /NEEDS EXPANSION/i.test(t) && /cost . 1\.5/i.test(t), 'scopes tab shows equipment, price, verdicts and the expansion path');
await shot('dc-scopes', 3200);
await go('/console/datacenter?tab=hall');
await waitHall();
check(await ev(`document.querySelectorAll('.hall-root canvas').length`) >= 1 && await ev(`document.querySelectorAll('.hall-root .rack-tag').length`) === 26, `Hall renders the room (${await ev(`document.querySelectorAll('.hall-root .rack-tag').length`)} racks + machines)`);
check(await ev(`document.querySelectorAll('.hall-root .rack-tag.node').length`) === 2 && /N02/.test(await ev(`[...document.querySelectorAll('.hall-root .rack-tag.node')].map((e) => e.innerText).join(' ')`)), 'Studio Edge bench shows the laptop and the desktop');
check(await ev(`document.querySelectorAll('.hall-root .zone-tag').length`) >= 6, 'map view labels the zones');
await shot('dc-hall-map', 1100);
await ev(`document.querySelector('.hall-root canvas').dataset.mark = 'first'`);
await ev(`(() => { const a = [...document.querySelectorAll('.mp-drawer a.mp-link')].find((x) => /mesiah-zion/.test(x.getAttribute('href'))); a.click(); return !!a; })()`);
let lit = 0; for (let i = 0; i < 40; i++) { lit = await ev(`document.querySelectorAll('.hall-root .rack-tag.lit').length`); if (lit > 5 && /mesiah-zion/.test(await ev('location.search'))) break; await sleep(250); }
check(lit > 5 && /tab=hall&project=mesiah-zion/.test(await ev('location.search')) && await ev(`document.querySelector('.hall-root canvas')?.dataset.mark === 'first'`), `drawer pick lights ${lit} racks in place (no reload of the room)`);
check(/Mesiah & Zion/.test(await ev(`document.querySelector('.hall-root #card')?.innerText || ''`)) && /CACS/.test(await ev(`document.querySelector('.hall-root #card')?.innerText || ''`)), 'project card opens inside the Hall');
await shot('dc-hall-project', 1100);
await ev(`(() => { const q = document.querySelector('.hall-root #q'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(q, 'How full is the vault?'); q.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.hall-root #ask').requestSubmit(); return true; })()`);
await sleep(600);
check(/Vault tldgdm1tet/.test(await ev(`document.querySelector('.hall-root #answer')?.innerText || ''`)), 'Ask the Data Center answers from the live summary');
await ev(`(() => { const q = document.querySelector('.hall-root #q'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(q, 'Studio machines'); q.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.hall-root #ask').requestSubmit(); return true; })()`);
await sleep(600);
check(/of 2 machines online/.test(await ev(`document.querySelector('.hall-root #answer')?.innerText || ''`)) && /Studio Edge · N01/i.test(await ev(`document.querySelector('.hall-root #card')?.innerText || ''`)), `machines answer + card: ${(await ev(`document.querySelector('.hall-root #answer')?.innerText || ''`)).slice(0, 80)}`);
await shot('dc-hall-machines', 1100);
await ev(`document.querySelector('.hall-root [data-mode=walk]').click()`); await sleep(1800);
check(await ev(`document.querySelector('.hall-root').classList.contains('walk')`), 'Walk view switches the camera into the aisle');
await shot('dc-hall-walk', 1100);
await ev(`(() => { const q = document.querySelector('.hall-root #q'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(q, 'desktop'); q.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.hall-root #ask').requestSubmit(); return true; })()`);
await ev(`document.querySelector('.hall-root #cardx')?.click()`); await sleep(1600);
await shot('dc-hall-bench-walk', 1100);
await go('/console/datacenter?tab=ledger');
check(await ev(`document.querySelectorAll('table.t tbody tr').length`) >= 10, 'GPU session ledger renders');
await shot('dc-ledger', 1400);

ws.close(); chrome.kill(); spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F'], { stdio: 'ignore' });
spawn('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' });
setTimeout(() => process.exit(), 1500);
