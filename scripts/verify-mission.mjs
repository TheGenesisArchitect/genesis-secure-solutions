// Verify Mission Control (GEN-ENTERPRISE-ORCHESTRATION-004) locally against the private Blob snapshots: staff page
// renders productions, chamber, orders and feed; presentation mode uses the allowlisted projection and leaks nothing;
// signed-out callers get 401. Contract 2: 304 on an unchanged snapshot, `since` cursor deltas without duplicates, the
// staff evidence drawer, null shown as an em dash. Read-only: it signs in as an admin and looks.
//   node --env-file=.env.local scripts/verify-mission.mjs [outDir]
//   env: MC_PORT (dev server, default 3917), MC_CDP_PORT (Chrome debug, default 9499), MC_NEXT_ARGS (e.g. --webpack in a
//   git worktree whose node_modules is a junction, which Turbopack refuses)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const OUT = process.argv[2] || path.join(os.tmpdir(), 'genovus-verify');
const PORT = Number(process.env.MC_PORT || 3917), ORIGIN = `http://localhost:${PORT}`;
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
const dev = spawn('npx', ['next', 'dev', ...(process.env.MC_NEXT_ARGS || '').split(' ').filter(Boolean), '-p', String(PORT)], { stdio: 'ignore', shell: true, env: { ...process.env } });
for (let i = 0; i < 150 && !(await up()); i++) await sleep(1000);

const CH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = Number(process.env.MC_CDP_PORT || 9499), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'genovus-verify-'));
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

// signed out: the API refuses
check((await fetch(`${ORIGIN}/api/console/mission`)).status === 401, 'signed-out API call returns 401');
check((await fetch(`${ORIGIN}/api/console/mission?view=present`)).status === 401, 'signed-out presentation call returns 401');

await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const link = must(await db.auth.admin.generateLink({ type: 'magiclink', email }), 'link');
await go(`/auth/continue?t=${encodeURIComponent(link.properties.hashed_token)}&next=${encodeURIComponent('/console/mission')}`);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Continue/.test(x.textContent)); b && b.click(); return !!b; })()`);
for (let i = 0; i < 40 && !(await ev('location.pathname')).startsWith('/console'); i++) await sleep(250);
await go('/console/mission');
for (let i = 0; i < 240 && !(await ev(`document.querySelectorAll('.mc-card').length`)); i++) await sleep(250);   // first compile can be slow
let t = await ev('document.body.innerText');
check(await ev(`document.querySelectorAll('.mc-card').length`) >= 4, `production cards render (${await ev(`document.querySelectorAll('.mc-card').length`)})`);
const show = JSON.parse(await ev(`fetch('/api/console/mission?view=present').then((r) => r.text())`));   // names come from the private snapshot, never this public file
check(show.projects.length >= 1 && show.projects.every((p) => t.includes(p.title)), `the approved samples are on screen (${show.projects.length})`);
check(/Live/.test(await ev(`document.querySelector('.mc-live')?.innerText || ''`)), 'live indicator is on');
check(await ev(`document.querySelectorAll('.mc-feed li').length`) >= 20, `activity feed renders (${await ev(`document.querySelectorAll('.mc-feed li').length`)} rows)`);
check(/engineering worker 1/.test(t) && /sequential queue|agent workers running in their own worktrees/.test(t), 'capacity shows the real workers and says whether lanes run in sequence or in parallel');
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

// contract 2: envelope, conditional requests, cursor deltas
const c1 = await ev(`(async () => {
  for (let k = 0; k < 4; k++) {
    const a = await fetch('/api/console/mission', { cache: 'no-store' }); const tag = a.headers.get('etag'); const body = await a.json();
    const times = [], timing = []; let b;
    for (let j = 0; j < 5; j++) { const t = performance.now(); b = await fetch('/api/console/mission', { cache: 'no-store', headers: { 'if-none-match': tag } }); times.push(performance.now() - t); timing.push(b.headers.get('server-timing')); if (b.status !== 304) break; }
    const ms = times.sort((x, y) => x - y)[Math.floor(times.length / 2)];
    const f = body.feed[0] || {};
    if (b.status === 304 || k === 3) return { status: b.status, ms, timing: timing.at(-1), len: (await b.text()).length, contract: body.contract_version, cursor: body.cursor, size: JSON.stringify(body).length,
      env: ['schema', 'id', 'seq', 'mode', 'source_at', 'observed_at', 'project', 'kind', 'level', 'source', 'cost_basis'].every((x) => x in f) && f.schema === 'mc.event/1',
      modes: [...new Set(body.feed.map((x) => x.mode))].sort().join(','), seqUnique: new Set(body.feed.map((x) => x.seq)).size === body.feed.length };
  }
})()`);
check(c1.contract === 2 && typeof c1.cursor === 'number' && c1.env && c1.seqUnique, `staff feed events carry the mc.event/1 envelope with a unique seq cursor (cursor ${c1.cursor}, modes ${c1.modes})`);
check(c1.status === 304 && c1.len === 0, `unchanged snapshot answers 304 with no body (median ${Math.round(c1.ms)} ms; ${c1.timing}; full body ${c1.size} bytes)`);
const c2 = await ev(`(async () => {
  const full = await (await fetch('/api/console/mission', { cache: 'no-store' })).json();
  const seqs = full.feed.map((f) => f.seq).sort((a, b) => b - a), since = seqs[Math.min(6, seqs.length - 1)];
  const d1 = await (await fetch('/api/console/mission?since=' + since, { cache: 'no-store' })).json();
  const d2 = await (await fetch('/api/console/mission?since=' + d1.cursor, { cache: 'no-store' })).json();
  const ids = [...d2.feed, ...d1.feed].map((f) => f.id);
  return { since, n1: d1.feed.length, expected: full.feed.filter((f) => f.seq > since).length, newer: d1.feed.every((f) => f.seq > since) && d2.feed.every((f) => f.seq > d1.cursor),
    delta: d1.delta === true && d2.delta === true, unique: new Set(ids).size === ids.length, n2: d2.feed.length, size: JSON.stringify(d1).length, summary: Array.isArray(d1.orders) && Array.isArray(d1.projects) };
})()`);
check(c2.delta && c2.newer && c2.n1 >= c2.expected && c2.n1 >= 1 && c2.summary, `since=<seq> returns only newer feed events plus the summary (${c2.n1} newer than ${c2.since}; ${c2.size} bytes)`);
check(c2.unique, `two since polls return no duplicate events (${c2.n1} + ${c2.n2})`);
await sleep(5000);   // let the page run a few 2 s polls on its own
const c3 = await ev(`(() => { const r = performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/console/mission?since='));
  const ids = [...document.querySelectorAll('.mc-feed li[data-id]')].map((li) => li.dataset.id);
  return { polls: r.length, s304: r.filter((e) => e.responseStatus === 304).length, unique: new Set(ids).size === ids.length, rows: ids.length }; })()`);
check(c3.polls >= 2, `the page polls with its cursor every 2 s (${c3.polls} since-polls, ${c3.s304} answered 304)`);
check(c3.unique && c3.rows > 0, `the merged feed on screen has no duplicate events (${c3.rows} rows)`);

// evidence drawer (staff): a milestone ref, then feed rows; unknown values show as an em dash
const drawer = async () => { for (let i = 0; i < 40 && (await ev(`document.querySelector('.mc-drawer')?.dataset.loaded`)) !== '1'; i++) await sleep(100); return ev(`document.querySelector('.mc-drawer')?.textContent || ''`); };   // textContent: labels are uppercased by CSS
const dd = (k) => ev(`document.querySelector('.mc-drawer [data-k="${k}"] dd')?.textContent ?? null`);
await ev(`document.querySelector('.mc-ref')?.click()`);
let dt = await drawer();
check(/Source time/.test(dt) && /Observed/.test(dt) && !/no longer in the snapshot/.test(dt), 'a milestone ref opens its evidence (level, source, times)');
await ev(`document.querySelector('.mc-drawer button').click()`);
const rowIds = await ev(`[...document.querySelectorAll('.mc-feed li[data-id]')].map((li) => li.dataset.id)`);
let pick = null;
for (const rid of rowIds.slice(0, 60)) {
  const r = JSON.parse(await ev(`fetch('/api/console/mission?evidence=${rid}').then((r) => r.text())`));
  if (r.event && r.event.order === null && r.event.cost_basis === null) { pick = r.event; break; }
}
check(!!pick, `found a record whose order and cost basis are null in the API (${pick?.kind})`);
if (pick) {
  await ev(`document.querySelector('.mc-feed li[data-id="${pick.id}"]').click()`);
  dt = await drawer();
  check(dt.includes(pick.id) && /Source time/.test(dt) && /Agent/.test(dt) && /Attempt/.test(dt) && (await dd('Source')) === pick.source, `evidence drawer opens for a feed row with source, times, actor, order and attempt`);
  check((await dd('Order')) === '—' && (await dd('Cost basis')) === '—', 'null values render as an em dash, not 0');
  await shot('mc-evidence', 1200);
  await ev(`document.querySelector('.mc-drawer button').click()`);
}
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
const leak = /"detail":|"evidence":|cost_basis|"source":|"observed_at":|"artifacts":|\$\d|usd/i;
check(api.includes('"mode":"presentation"') && api.includes('"contract_version":2') && !leak.test(api), 'presentation API serves the allowlisted projection only (no detail, evidence, cost basis or money)');
const papi = await ev(`fetch('/api/console/mission?view=present&since=0').then((r) => r.text())`);
check(papi.includes('"delta":true') && !leak.test(papi), 'presentation since-mode is the projection too');
check((await ev(`fetch('/api/console/mission?view=present&evidence=x').then((r) => r.status)`)) === 403, 'evidence endpoint is staff only');
await ev(`document.querySelector('.mc-feed li')?.click()`); await sleep(300);
const pd = await ev(`document.querySelector('.mc-drawer') ? [...document.querySelectorAll('.mc-drawer dt')].map((x) => x.textContent).join('|') : ''`);
check(pd === 'Evidence level|Time|Record', `presentation evidence shows only level, time and showcase words (${pd})`);
await ev(`document.querySelector('.mc-drawer button')?.click()`);
await shot('mc-present', 1800);
await ev(`localStorage.setItem('mc.present','0')`);
// mobile
await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await go('/console/mission'); await sleep(1500);
check(await ev(`document.documentElement.scrollWidth <= 392`), `no sideways scroll at 390 px (${await ev('document.documentElement.scrollWidth')})`);
fs.writeFileSync(path.join(OUT, 'mc-phone.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));

ws.close(); chrome.kill(); spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F'], { stdio: 'ignore' });
spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' });
setTimeout(() => process.exit(), 1500);
