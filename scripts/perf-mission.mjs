// Measure Mission Control (and the other console routes, for regression) against the ENT-MC-001 §5 targets on a
// PRODUCTION build: LCP / CLS per cold load, an INP proxy from Event Timing over real CDP-driven interactions, at
// baseline and at 4x CPU throttling; keyboard reach + visible focus; reduced motion; a manual accessibility pass
// (labels, roles, contrast); stale / error / empty states via request interception; signed-out access; console
// errors on the other console routes. Read-only: it signs in as an admin on the PREVIEW database and looks.
// It writes only numbers and element descriptors (no page text) to <outDir>/perf-mission.json plus screenshots.
//   npx next build && node --env-file=.env.local scripts/perf-mission.mjs <outDir>
// Expects a finished `next build` in the cwd; it runs `next start` on PORT itself and stops only what it started.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const OUT = process.argv[2] || path.join(os.tmpdir(), 'genovus-perf');
const PORT = 3931, CDP_PORT = 9531, ORIGIN = `http://localhost:${PORT}`;
const RUNS = Number(process.env.PERF_RUNS || 5);
const ROUTES = ['/console/mission', '/console', '/console/datacenter', '/console/studio'];
const MC = '/console/mission';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
if (/prod/i.test(process.env.VERCEL_ENV ?? '')) throw new Error('refusing: production environment');
if (!fs.existsSync('.next/BUILD_ID')) throw new Error('no production build: run `next build` first');
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = (r, w) => { if (r.error) throw new Error(`${w}: ${r.error.message}`); return r.data; };
const R = { started_at: new Date().toISOString(), build_id: fs.readFileSync('.next/BUILD_ID', 'utf8').trim(), runs_per_route: RUNS, checks: [] };
const check = (ok, what, extra) => { R.checks.push({ ok: !!ok, what, ...(extra ? { extra } : {}) }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); };
const up = async () => { try { return (await fetch(ORIGIN, { redirect: 'manual' })).status > 0; } catch { return false; } };
if (await up()) throw new Error(`port ${PORT} is busy`);

// ---- hardware + browser, read from the OS (and how busy the host is: these are lab numbers on a shared machine) ----
const ps = (c) => spawnSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8' }).stdout.trim();
const CH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
R.hardware = {
  os: `${os.type()} ${os.release()} ${os.arch()}`, cpu: os.cpus()[0]?.model.trim(), logical_cpus: os.cpus().length,
  physical_cores: Number(ps('(Get-CimInstance Win32_Processor).NumberOfCores')) || null,
  ram_gb: +(os.totalmem() / 2 ** 30).toFixed(1), gpu: ps('(Get-CimInstance Win32_VideoController).Name -join "; "'),
  chrome: ps(`(Get-Item '${CH}').VersionInfo.ProductVersion`), node: process.version,
};
const cpuLoad = () => { const v = [0, 1, 2].map(() => Number(ps('(Get-CimInstance Win32_Processor).LoadPercentage'))).filter((x) => Number.isFinite(x)); return v.length ? Math.round(v.reduce((a, b) => a + b) / v.length) : null; };
R.hardware.cpu_load_pct_before = cpuLoad();

// ---- production server ----
const server = spawn('npx', ['next', 'start', '-p', String(PORT)], { stdio: 'ignore', shell: true, env: { ...process.env, APP_ORIGIN: 'https://genovus.io', NODE_ENV: 'production' } });
for (let i = 0; i < 90 && !(await up()); i++) await sleep(1000);
if (!(await up())) throw new Error('next start did not come up');

// ---- signed out (no browser) ----
{
  // The console has a loading.tsx boundary, so a redirect() thrown by requireStaff() after streaming starts arrives as
  // HTTP 200 carrying a NEXT_REDIRECT marker + meta refresh to /signin. Both forms count as a redirect; the status is recorded.
  R.signed_out = {};
  for (const r of ROUTES) {
    const res = await fetch(ORIGIN + r, { redirect: 'manual' }); const body = res.status === 200 ? await res.text() : '';
    const to = res.headers.get('location') ?? (body.match(/NEXT_REDIRECT;[a-z]+;([^;]+);/) || [])[1] ?? null;
    const meta = /http-equiv="refresh" content="\d+;url=\/signin/.test(body);
    R.signed_out[r] = { status: res.status, to: to?.replace(/\?.*/, '') ?? null, meta_refresh: meta, staff_markup: /mc-card|mc-feed/.test(body) };
    check(/^\/signin/.test(to ?? '') && !R.signed_out[r].staff_markup, `signed-out ${r} redirects to sign-in (HTTP ${res.status}${res.status === 200 ? ', streamed redirect + meta refresh' : ''}) and serves no staff markup`);
  }
  for (const q of ['', '?view=present']) check((await fetch(`${ORIGIN}/api/console/mission${q}`)).status === 401, `signed-out /api/console/mission${q} returns 401`);
}

let chrome = null, ws = null;
const cleanup = () => { try { ws?.close(); } catch {} try { chrome?.kill(); } catch {}
  spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' }); };
const finish = (fatal) => { R.finished_at = new Date().toISOString(); if (fatal) R.fatal = String(fatal?.stack ?? fatal); R.errors ??= errors;
  R.summary = { pass: R.checks.filter((c) => c.ok).length, fail: R.checks.filter((c) => !c.ok).length, complete: !fatal };
  fs.writeFileSync(path.join(OUT, 'perf-mission.json'), JSON.stringify(R, null, 2)); };
let route = 'signin'; const errors = {};
try {
// ---- chrome over CDP (real GPU path, no swiftshader: these are performance numbers) ----
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'genovus-perf-'));
chrome = spawn(CH, ['--headless=new', '--hide-scrollbars', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
let list; for (let i = 0; i < 60; i++) { try { list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json(); if (list.find((x) => x.type === 'page')) break; } catch {} await sleep(250); }
ws = new WebSocket(list.find((x) => x.type === 'page').webSocketDebuggerUrl);
let id = 0; const pend = new Map(); const on = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else if (m.method) for (const f of on.get(m.method) ?? []) f(m.params); };
await new Promise((r) => (ws.onopen = r));
const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const listen = (m, f) => { on.set(m, [...(on.get(m) ?? []), f]); return () => on.set(m, (on.get(m) ?? []).filter((x) => x !== f)); };
const ev = async (x) => { const r = await cdp('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(`eval: ${r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text}`); return r.result?.result?.value; };
await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Network.enable');
const desktop = () => cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await desktop();

// Errors per route (uncaught exceptions, console.error, browser log errors).
const err = (kind, text) => { (errors[route] ??= []).push({ kind, text: String(text).slice(0, 240) }); };
listen('Runtime.exceptionThrown', (p) => err('exception', p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
listen('Runtime.consoleAPICalled', (p) => p.type === 'error' && err('console.error', p.args?.map((a) => a.value ?? a.description).join(' ')));
listen('Log.entryAdded', (p) => p.entry.level === 'error' && err(`log.${p.entry.source}`, `${p.entry.text} ${p.entry.url ?? ''}`));

// Metrics collector installed before any page script runs.
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
  const pm = window.__pm = { lcp: [], ls: [], ev: [] };
  const d1 = (e) => e.tagName.toLowerCase() + (e.className ? '.' + String(e.className.baseVal ?? e.className).trim().split(/\\s+/).slice(0, 2).join('.') : '');
  const d = (e) => { if (!e) return null; const a = e.parentElement?.closest('[class]'); return (a ? d1(a) + ' > ' : '') + d1(e); };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) pm.lcp.push({ t: e.startTime, size: e.size, el: d(e.element) }); }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) pm.ls.push({ t: e.startTime, v: e.value, input: e.hadRecentInput }); }).observe({ type: 'layout-shift', buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) pm.ev.push({ n: e.name, t: e.startTime, d: e.duration, id: e.interactionId, delay: e.processingStart - e.startTime, proc: e.processingEnd - e.processingStart }); }).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch {}
})();` });

const go = async (u, settle = 0, label) => { route = label ?? u.split('?')[0]; const l = new Promise((r) => { const off = listen('Page.loadEventFired', () => { off(); r(); }); }); await cdp('Page.navigate', { url: ORIGIN + u }); await l; if (settle) await sleep(settle); };
const shot = async (name) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
const waitFor = async (expr, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr)) return true; await sleep(100); } return false; };

// ---- sign in as an admin (magic link on the preview database) ----
const adminRow = must(await db.from('staff').select('user_id').eq('role', 'admin').limit(1).single(), 'admin');
const email = must(await db.auth.admin.getUserById(adminRow.user_id), 'email').user.email;
const link = must(await db.auth.admin.generateLink({ type: 'magiclink', email }), 'link');
await go(`/auth/continue?t=${encodeURIComponent(link.properties.hashed_token)}&next=${encodeURIComponent(MC)}`, 1500);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Continue/.test(x.textContent)); b && b.click(); return !!b; })()`);
for (let i = 0; i < 60 && !String(await ev('location.pathname')).startsWith('/console'); i++) await sleep(250);
check(String(await ev('location.pathname')).startsWith('/console') && (await ev('location.origin')) === ORIGIN, `admin signed in (preview database) and still on ${ORIGIN}`);
R.webgl_renderer = await ev(`(() => { try { const g = document.createElement('canvas').getContext('webgl'); const x = g.getExtension('WEBGL_debug_renderer_info'); return g.getParameter(x.UNMASKED_RENDERER_WEBGL); } catch { return null; } })()`);

// ---- input helpers (trusted input through CDP) ----
const center = async (sel, idx = 0) => ev(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})][${idx}]; if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const centerText = async (sel, re) => ev(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((b) => ${re}.test(b.textContent)); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const click = async (pt) => { if (!pt) return false; await sleep(60); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }); return true; };
const KEYS = { p: ['p', 'KeyP', 80, 'p'], Escape: ['Escape', 'Escape', 27, ''], Tab: ['Tab', 'Tab', 9, ''], Enter: ['Enter', 'Enter', 13, '\r'], ' ': [' ', 'Space', 32, ' '] };
for (let n = 0; n <= 9; n++) KEYS[String(n)] = [String(n), `Digit${n}`, 48 + n, String(n)];
const key = async (k, mods = 0) => { const [kk, code, vk, text] = KEYS[k]; await cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: kk, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text: text || undefined, modifiers: mods }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods }); };

// ---- stats ----
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };
const sum = (a) => ({ n: a.length, p50: pct(a, 50), p75: pct(a, 75), max: a.length ? Math.max(...a) : null });
const clsOf = (ls) => { let best = 0, cur = 0, first = -1, last = -1; for (const s of ls.filter((x) => !x.input).sort((a, b) => a.t - b.t)) { if (first >= 0 && s.t - last < 1000 && s.t - first < 5000) cur += s.v; else { cur = s.v; first = s.t; } last = s.t; best = Math.max(best, cur); } return best; };

// One cold load: cache disabled, read LCP (before any input), CLS, TTFB and FCP after the client has fetched its data.
async function load(u) {
  await go(u);
  if (u === MC) await waitFor(`document.querySelectorAll('.mc-card').length > 0 || !!document.querySelector('.mc-empty')`, 15000);
  await sleep(3000);
  if ((await ev('location.origin')) !== ORIGIN) throw new Error(`left the local server: ${await ev('location.href')}`);
  return ev(`(() => { const pm = window.__pm, n = performance.getEntriesByType('navigation')[0], f = performance.getEntriesByName('first-contentful-paint')[0];
    const l = pm.lcp[pm.lcp.length - 1]; return { lcp: l ? l.t : null, lcp_el: l ? l.el : null, cands: pm.lcp, ls: pm.ls, ttfb: n ? n.responseStart : null, fcp: f ? f.startTime : null, dcl: n ? n.domContentLoadedEventEnd : null }; })()`);
}

// The interaction script on Mission Control: 26 real clicks and key presses; each one's worst Event Timing entry.
async function interactions() {
  const out = [];
  const act = async (name, fn) => {
    const t = await ev('performance.now()');
    const ok = await fn();
    await sleep(450);
    const d = await ev(`(() => { const e = window.__pm.ev.filter((x) => x.t >= ${t}); if (!e.length) return null; const w = e.reduce((a, b) => (b.d > a.d ? b : a)); return { d: w.d, n: w.n, delay: w.delay, proc: w.proc }; })()`);
    out.push({ name, ok: ok !== false, ...(d ?? { d: null }) });
  };
  const cards = await ev(`document.querySelectorAll('.mc-card').length`);
  await act('click card 1 (open chamber)', async () => click(await center('.mc-card', 0)));
  await act('click chamber Close', async () => click(await centerText('.mc-chamber button', '/Close/')));
  await act('click card 2 (open)', async () => click(await center('.mc-card', Math.min(1, cards - 1))));
  await act('click card 2 again (close)', async () => click(await center('.mc-card', Math.min(1, cards - 1))));
  await act('key 1 (open)', () => key('1'));
  await act('key Escape (close)', () => key('Escape'));
  await act('key 2 (open)', () => key('2'));
  await act('click Replay history', async () => click(await centerText('.mc-chamber button', '/Replay/')));
  await act('click Stop replay', async () => click(await centerText('.mc-chamber button', '/Stop replay/')));
  await act('key Escape (close)', () => key('Escape'));
  const filters = await ev(`document.querySelectorAll('.mc-filter button').length`);
  for (let i = 1; i < filters; i++) await act(`click filter ${i + 1}/${filters}`, async () => click(await center('.mc-filter button', i)));
  await act('click filter All', async () => click(await center('.mc-filter button', 0)));
  await act('key p (presentation on)', () => key('p'));
  await sleep(800);
  await act('key p (presentation off)', () => key('p'));
  await sleep(800);
  await act('click Presentation button (on)', async () => click(await centerText('.mc-head button', '/Presentation/')));
  await sleep(800);
  await act('click Presentation button (off)', async () => click(await centerText('.mc-head button', '/Presentation/')));
  await sleep(800);
  await act('key 3 (open)', () => key('3'));
  await act('key Escape (close)', () => key('Escape'));
  await act('key 4 (open)', () => key('4'));
  await act('key Escape (close)', () => key('Escape'));
  await act('click card 1 (open)', async () => click(await center('.mc-card', 0)));
  await act('click card 1 (close)', async () => click(await center('.mc-card', 0)));
  await ev(`localStorage.setItem('mc.present','0')`);
  return out;
}

// ---- performance profiles ----
R.profiles = {};
await cdp('Network.setCacheDisabled', { cacheDisabled: true });
for (const [name, rate] of [['baseline', 1], ['cpu4x', 4]]) {
  await cdp('Emulation.setCPUThrottlingRate', { rate });
  const P = (R.profiles[name] = { cpu_throttle: rate, routes: {} });
  for (const u of ROUTES) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(await load(u));
    // The console's "What's new" toast mounts 2.5 s after load for anyone who has not dismissed it, and is usually the
    // largest text, so it becomes LCP. Also report LCP without it (the candidate before the toast) = a returning user.
    const noToast = (r) => { const c = r.cands.filter((x) => !/whats-new/.test(x.el ?? '')); return c.length ? c[c.length - 1].t : null; };
    const lcp = runs.map((r) => r.lcp).filter((x) => x != null), cls = runs.map((r) => clsOf(r.ls));
    P.routes[u] = { lcp_ms: sum(lcp), lcp_without_whats_new_toast_ms: sum(runs.map(noToast).filter((x) => x != null)), toast_was_lcp: runs.filter((r) => /whats-new/.test(r.lcp_el ?? '')).length, cls: sum(cls), ttfb_ms: sum(runs.map((r) => r.ttfb)), fcp_ms: sum(runs.map((r) => r.fcp).filter((x) => x != null)), lcp_elements: [...new Set(runs.map((r) => r.lcp_el))], raw: runs.map((r) => ({ lcp: r.lcp, lcp_no_toast: noToast(r), cls: clsOf(r.ls), ttfb: r.ttfb, fcp: r.fcp, lcp_el: r.lcp_el })) };
    console.log(`${name} ${u}: LCP p75 ${Math.round(P.routes[u].lcp_ms.p75)} ms (without toast ${Math.round(P.routes[u].lcp_without_whats_new_toast_ms.p75)}), CLS p75 ${P.routes[u].cls.p75?.toFixed(3)}, TTFB p75 ${Math.round(P.routes[u].ttfb_ms.p75)} ms`);
  }
  // INP proxy on Mission Control, after a fresh load.
  await load(MC);
  const it = await interactions();
  const durs = it.map((x) => x.d ?? 0);   // null = every entry under the 16 ms Event Timing threshold
  const clsAfter = clsOf(await ev('window.__pm.ls'));
  P.inp = { interactions: it.length, observed: it.filter((x) => x.d != null).length, ...sum(durs), cls_whole_session: clsAfter, samples: it };
  console.log(`${name} INP proxy over ${it.length} interactions: p50 ${P.inp.p50} p75 ${P.inp.p75} max ${P.inp.max} ms; session CLS ${clsAfter.toFixed(3)}`);
}
await cdp('Emulation.setCPUThrottlingRate', { rate: 1 });
await cdp('Network.setCacheDisabled', { cacheDisabled: false });

// ---- keyboard: tab order reaches every control in .mc, focus ring visible, keys work ----
await go(MC); await waitFor(`document.querySelectorAll('.mc-card').length > 0`);
await sleep(800);
await ev(`document.querySelector('.mc-card').click()`); await sleep(400);   // chamber open, so its Replay and Close are counted too
const KB = (R.keyboard = {});
await ev(`(() => { [...document.querySelectorAll('.mc button, .mc a[href], .mc [tabindex]:not([tabindex="-1"]), .mc input, .mc select')].forEach((e, i) => e.dataset.vid = i); document.activeElement?.blur(); window.scrollTo(0, 0); return true; })()`);
KB.controls = await ev(`document.querySelectorAll('[data-vid]').length`);
const reached = new Map(); let tabs = 0;
const focusInfo = `(() => { const a = document.activeElement; if (!a || a === document.body) return null; const s = getComputedStyle(a);
  const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none');
  return { vid: a.dataset.vid ?? null, desc: a.tagName.toLowerCase() + '.' + String(a.className).split(' ')[0], ring, fv: a.matches(':focus-visible'), outline: s.outlineStyle + ' ' + s.outlineWidth + ' ' + s.outlineColor }; })()`;
for (; tabs < 400; tabs++) {
  await key('Tab');
  const f = await ev(focusInfo);
  if (f?.vid != null && !reached.has(f.vid)) reached.set(f.vid, f);
  if (reached.size >= KB.controls) break;
}
KB.tabs_pressed = tabs + 1; KB.reached = reached.size;
KB.unreached = await ev(`[...document.querySelectorAll('[data-vid]')].filter((e) => !${JSON.stringify([...reached.keys()])}.includes(e.dataset.vid)).map((e) => e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0])`);
KB.no_ring = [...reached.values()].filter((f) => !f.ring || !f.fv).map((f) => ({ el: f.desc, outline: f.outline, focus_visible: f.fv }));
check(reached.size === KB.controls, `Tab reaches every Mission Control control (${reached.size}/${KB.controls} in ${KB.tabs_pressed} presses)`);
check(KB.no_ring.length === 0, `every focused control shows a visible focus ring (${reached.size - KB.no_ring.length}/${reached.size})`);
await key('Escape'); await sleep(300);
// activate a card by keyboard
await ev(`document.querySelector('.mc-card').focus()`); await key('Enter'); await sleep(400);
check(await ev(`!!document.querySelector('.mc-chamber')`), 'Enter on a focused production card opens its chamber');
await key('Escape'); await sleep(300);
check(await ev(`!document.querySelector('.mc-chamber')`), 'Esc closes the chamber');
await ev(`document.activeElement?.blur()`);
const nCards = await ev(`document.querySelectorAll('.mc-card').length`);
for (let n = 1; n <= Math.min(4, nCards); n++) {
  await key(String(n)); await sleep(350);
  const open = await ev(`document.querySelector('.mc-card[aria-expanded="true"]') === document.querySelectorAll('.mc-card')[${n - 1}] && !!document.querySelector('.mc-chamber')`);
  check(open, `key ${n} opens production ${n}`);
  await key('Escape'); await sleep(250);
}
await key('p'); const pOn = await waitFor(`document.querySelector('.mc')?.dataset.present === '1'`, 3000);
await key('p'); const pOff = await waitFor(`document.querySelector('.mc')?.dataset.present === '0'`, 3000);
check(pOn && pOff, 'key P toggles presentation mode on and off');
// focus after closing: where does focus go when the chamber closes from its own Close button?
await ev(`document.querySelector('.mc-card').click()`); await sleep(300);
await ev(`[...document.querySelectorAll('.mc-chamber button')].find((b) => /Close/.test(b.textContent))?.focus()`); await key('Enter'); await sleep(300);
KB.focus_after_close = await ev(`document.activeElement === document.body ? 'body (focus lost)' : document.activeElement.tagName.toLowerCase() + '.' + String(document.activeElement.className).split(' ')[0]`);
await ev(`localStorage.setItem('mc.present','0')`);

// ---- reduced motion ----
const anims = `(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.mc')).map((a) => (a.animationName || a.transitionProperty || a.constructor.name) + ' @' + a.effect.target.tagName.toLowerCase() + '.' + String(a.effect.target.parentElement?.className || '').split(' ')[0]))()`;
await go(MC); await waitFor(`document.querySelectorAll('.mc-card').length > 0`); await sleep(1500);
await ev(`document.querySelector('.mc-card').click()`); await sleep(500);
R.motion = { default_running: await ev(anims) };
await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await go(MC); await waitFor(`document.querySelectorAll('.mc-card').length > 0`); await sleep(1500);
await ev(`document.querySelector('.mc-card').click()`); await sleep(500);
await ev(`[...document.querySelectorAll('.mc-chamber button')].find((b) => /Replay/.test(b.textContent))?.click()`); await sleep(300);
R.motion.reduced_running = await ev(anims);
R.motion.note = 'getAnimations() sees CSS animations/transitions only; the history replay is a JS setTimeout loop that under reduce is slowed (25 events / 400 ms), not stopped';
R.motion.reduced_matches = await ev(`matchMedia('(prefers-reduced-motion: reduce)').matches`);
check(R.motion.reduced_matches && R.motion.reduced_running.length === 0, `reduced motion: no running animations under .mc (${R.motion.reduced_running.length} running; ${R.motion.default_running.length} without the preference)`);
await cdp('Emulation.setEmulatedMedia', { features: [] });

// ---- accessibility: axe-core is not a dependency, so a manual pass (names, roles, landmarks, contrast) ----
let axe = null; try { axe = (await import('axe-core')).default; } catch {}
R.a11y = { method: axe ? 'axe-core' : 'manual (axe-core not installed; no packages added)' };
await go(MC); await waitFor(`document.querySelectorAll('.mc-card').length > 0`); await sleep(1200);
await ev(`document.querySelector('.mc-card').click()`); await sleep(400);
R.a11y.manual = await ev(`(() => {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const blend = (fg, bg) => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
  const bgOf = (e) => { let note = null; const layers = []; for (let n = e; n; n = n.parentElement) { const s = getComputedStyle(n); if (s.backgroundImage !== 'none' && !note) note = 'gradient/image behind (solid fallback used)'; const c = rgba(s.backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break; } } let bg = [255, 255, 255]; for (const l of layers.reverse()) bg = blend(l, bg); return { bg, note }; };
  const SEL = ['.mc-title p', '.mc-live', '.mc-tile b', '.mc-tile span', '.mc-capnote', '.mc-worker .soft', '.mc-card b', '.mc-card .soft', '.mc-stage', '.mc-card dt', '.mc-card dd', '.mc-chamber .soft', '.mc-plan em', '.mc-orders .soft', '.mc-orders em', '.mc-feed .mc-when', '.mc-feed .mc-proj', '.mc-feed .mc-kind', '.mc-feed .mc-text', '.mc-feed .mc-lvl', '.mc-filter button', '.mc-filter button.on', '.mc-foot span', '.mc-head .btn'];
  const contrast = SEL.map((sel) => { const e = document.querySelector(sel); if (!e) return { sel, missing: true }; const s = getComputedStyle(e); const fg = rgba(s.color); const { bg, note } = bgOf(e); const c = blend(fg, bg); const L1 = lum(c), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const px = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700, large = px >= 24 || (bold && px >= 18.66); const need = large ? 3 : 4.5; return { sel, ratio: +ratio.toFixed(2), need, font_px: px, ok: ratio >= need, note }; });
  const btns = [...document.querySelectorAll('.mc button')];
  const unnamed = btns.filter((b) => !(b.getAttribute('aria-label') || b.innerText).trim()).length;
  const small = btns.filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.width < 24 || r.height < 24); }).map((b) => b.className.split(' ')[0] + ' ' + Math.round(b.getBoundingClientRect().width) + 'x' + Math.round(b.getBoundingClientRect().height));
  const filter = document.querySelector('.mc-filter');
  return { lang: document.documentElement.lang || null, h1: document.querySelectorAll('h1').length, main: !!document.querySelector('main'),
    buttons: btns.length, unnamed_buttons: unnamed, small_targets_lt_24px: small,
    sections_labelled: [...document.querySelectorAll('.mc section')].every((s) => s.getAttribute('aria-label')),
    live_region: document.querySelector('.mc-live')?.getAttribute('aria-live') ?? null,
    card_aria_expanded: [...document.querySelectorAll('.mc-card')].every((c) => c.hasAttribute('aria-expanded')),
    filter_buttons_aria_pressed: filter ? [...filter.querySelectorAll('button')].every((b) => b.hasAttribute('aria-pressed')) : null,
    milestone_track_text_alternative: [...document.querySelectorAll('.mc-track li')].every((l) => l.getAttribute('aria-label') || l.innerText.trim()) ? 'aria-label/text' : 'title attribute only',
    timeline_marks_text_alternative: document.querySelectorAll('.mc-timeline i[aria-label], .mc-timeline i[title]').length + '/' + document.querySelectorAll('.mc-timeline i').length,
    chamber_is_dialog: document.querySelector('.mc-chamber')?.getAttribute('role') ?? null,
    contrast };
})()`);
const bad = R.a11y.manual.contrast.filter((c) => !c.missing && !c.ok);
check(bad.length === 0, `text contrast meets WCAG AA on ${R.a11y.manual.contrast.filter((c) => !c.missing).length} sampled Mission Control elements (${bad.length} below)`);
check(R.a11y.manual.unnamed_buttons === 0, `every button has an accessible name (${R.a11y.manual.buttons} buttons)`);
check(R.a11y.manual.filter_buttons_aria_pressed === true, 'evidence filter buttons expose their pressed state (aria-pressed)');
await shot('a11y-chamber');

// ---- states: 503, offline, 401 mid-session, empty, via Fetch interception of the snapshot route ----
let mode = 'pass', stash = null;
listen('Fetch.requestPaused', async (p) => {
  const reqId = p.requestId;
  if (mode === 'pass') return cdp('Fetch.continueRequest', { requestId: reqId });
  if (mode === 'offline') return cdp('Fetch.failRequest', { requestId: reqId, errorReason: 'InternetDisconnected' });
  if (mode === '503' || mode === '401') return cdp('Fetch.fulfillRequest', { requestId: reqId, responseCode: Number(mode), responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ error: mode === '503' ? 'no snapshot yet' : 'staff only' })).toString('base64') });
  if (mode === 'old') { const d = JSON.parse(stash); d.generated_at = new Date(Date.now() - 2 * 3600e3).toISOString(); return cdp('Fetch.fulfillRequest', { requestId: reqId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify(d)).toString('base64') }); }
  if (mode.startsWith('empty')) { const d = JSON.parse(stash); d.orders = []; d.feed = []; if (mode === 'empty-all') d.projects = []; return cdp('Fetch.fulfillRequest', { requestId: reqId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify(d)).toString('base64') }); }
});
await cdp('Fetch.enable', { patterns: [{ urlPattern: '*/api/console/mission*', requestStage: 'Request' }] });
const ST = (R.states = {});
await go(MC, 0, 'states (injected failures, not counted as regressions)'); await waitFor(`document.querySelectorAll('.mc-card').length > 0`); await sleep(500);
stash = await ev(`fetch('/api/console/mission').then((r) => r.text())`);
const before = await ev(`document.querySelectorAll('.mc-card').length`);
const liveText = () => ev(`document.querySelector('.mc-live')?.innerText || ''`);
const pollWait = 4000 + 1200;
for (const m of ['503', 'offline', '401']) {
  mode = m; await sleep(pollWait);
  const s = { live: await liveText(), cards: await ev(`document.querySelectorAll('.mc-card').length`), live_on: await ev(`document.querySelector('.mc-live')?.classList.contains('on')`) };
  ST[m] = s;
  check(!s.live_on && s.cards === before && s.live.length > 0 && !/^Live/.test(s.live), `${m}: page shows the problem ("${s.live.split('·')[0].trim()}") and keeps the last good data (${s.cards}/${before} cards)`);
  if (m === '503') await shot('state-503');
  if (m === 'offline') await shot('state-offline');
}
mode = 'offline'; await sleep(13000);
ST.stale_after_13s = { live: await liveText(), snapshot_age_visible: /snapshot/.test(await liveText()) };
check(/snapshot/.test(ST.stale_after_13s.live), `stale: after 13 s of failed polls the snapshot age stays on screen ("${ST.stale_after_13s.live.replace(/^[^·]*·\s*/, '')}")`);
mode = 'pass'; await sleep(pollWait);
check(/^Live/.test(await liveText()), 'recovery: Live returns on the next good poll');
mode = 'old'; await sleep(pollWait);
ST.old_snapshot_2h = { live: await liveText(), live_on: await ev(`document.querySelector('.mc-live')?.classList.contains('on')`) };
check(!ST.old_snapshot_2h.live_on || !/^Live/.test(ST.old_snapshot_2h.live), `stale snapshot: a 200 whose snapshot is 2 h old is not presented as plain Live ("${ST.old_snapshot_2h.live}")`);
await shot('state-old-snapshot');
mode = 'pass'; await sleep(pollWait);
mode = '503'; await go(MC, 0, 'states (injected failures, not counted as regressions)'); await sleep(2500);
ST.cold_503 = { empty_text: await ev(`document.querySelector('.mc-empty')?.innerText || null`) };
check(/snapshot/i.test(ST.cold_503.empty_text ?? ''), `empty (no snapshot, first load): explains it ("${ST.cold_503.empty_text}")`);
await shot('state-cold-503');
mode = 'empty'; await go(MC, 0, 'states (injected failures, not counted as regressions)'); await sleep(2500);
ST.no_orders = { text: await ev(`/No orders yet/.test(document.querySelector('.mc-orders')?.innerText || '')`), feed_rows: await ev(`document.querySelectorAll('.mc-feed li').length`), feed_has_empty_text: await ev(`(document.querySelector('.mc-feed')?.innerText || '').split('\\n').length > 3 || /No (activity|events)/i.test(document.querySelector('.mc-feed')?.innerText || '')`) };
check(ST.no_orders.text, 'empty orders: the queue says "No orders yet"');
check(ST.no_orders.feed_rows === 0 && /No (activity|events)/i.test(await ev(`document.querySelector('.mc-feed')?.innerText || ''`)), 'empty feed: the activity panel explains it is empty');
mode = 'empty-all'; await go(MC, 0, 'states (injected failures, not counted as regressions)'); await sleep(2500);
ST.no_projects = { cards: await ev(`document.querySelectorAll('.mc-card').length`), grid_text: await ev(`(document.querySelector('.mc-grid')?.innerText || '').trim().length`) };
check(ST.no_projects.grid_text > 0, 'empty productions: the grid explains there are none');
await shot('state-empty-all');
mode = 'pass'; await cdp('Fetch.disable');

// ---- 390 px: no sideways scroll on every route ----
await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
R.mobile = {};
for (const u of ROUTES) {
  await go(u, 2500);
  const w = await ev('document.documentElement.scrollWidth');
  R.mobile[u] = w;
  check(w <= 390, `no sideways scroll at 390 px on ${u} (scrollWidth ${w})`);
  if (u === MC) { await shot('phone-mission'); await ev(`document.querySelector('.mc-card')?.click()`); await sleep(400); const w2 = await ev('document.documentElement.scrollWidth'); R.mobile[`${u} (chamber open)`] = w2; check(w2 <= 390, `no sideways scroll at 390 px with the chamber open (scrollWidth ${w2})`); await shot('phone-mission-chamber'); }
}
await desktop();

// ---- regression: console errors per route (from every load above) ----
for (const u of ROUTES) { await go(u, 3000); if (u === MC) await waitFor(`document.querySelectorAll('.mc-card').length > 0`); await shot(`desktop-${u.replace(/\//g, '_').replace(/^_/, '')}`); }
R.errors = errors;
for (const u of ROUTES) check(!(errors[u] ?? []).length, `${u}: no uncaught exceptions or console errors across all loads (${(errors[u] ?? []).length})`);

R.hardware.cpu_load_pct_after = cpuLoad();
finish();
console.log(`\n${R.summary.pass} pass, ${R.summary.fail} fail -> ${path.join(OUT, 'perf-mission.json')}`);
} catch (e) { console.error(e); finish(e); process.exitCode = 2; }
finally { cleanup(); }
setTimeout(() => process.exit(process.exitCode ?? (R.summary.fail ? 1 : 0)), 500);
