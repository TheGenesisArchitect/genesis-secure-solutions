// Verify the Genovus Motion project registry on the PREVIEW database, end to end through the real forms:
// create from the Data Center (framed, in the drawer, not yet in Genovus Motion), progress-check a stage and a gate,
// launch it (now in Genovus Motion with a framed workspace), create from Genovus Motion (launched at once), reorder,
// archive. The rows it creates are prefixed 'verify-' and deleted at the end.
//   node --env-file=.env.local scripts/verify-projects.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const OUT = process.argv[2] || path.join(os.tmpdir(), 'genovus-verify');
const PORT = 3914, ORIGIN = `http://localhost:${PORT}`;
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
process.on('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {} });   // the headless Chrome profile is throwaway (58 piled up in Temp)
const chrome = spawn(CH, ['--headless=new', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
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
await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const link = must(await db.auth.admin.generateLink({ type: 'magiclink', email }), 'link');
await go(`/auth/continue?t=${encodeURIComponent(link.properties.hashed_token)}&next=${encodeURIComponent('/console/studio')}`);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Continue/.test(x.textContent)); b && b.click(); return !!b; })()`);
for (let i = 0; i < 40 && !(await ev('location.pathname')).startsWith('/console'); i++) await sleep(250);


const reg = async (slug) => (await db.from('motion_projects').select('*').eq('slug', slug).maybeSingle()).data;
const cleanup = async () => { await db.from('motion_projects').delete().like('slug', 'verify-%'); };
await cleanup();
const submitIn = (sel, fields, button) => ev(`(() => { const f = document.querySelector(${JSON.stringify(sel)}); if (!f) return 'no form';
  const set = (n, v) => { const el = f.querySelector('[name=' + n + ']'); const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  ${JSON.stringify(fields)}.forEach(([n, v]) => set(n, v)); f.requestSubmit(${button ? `f.querySelector(${JSON.stringify(button)})` : ''}); return 'ok'; })()`);
const waitFor = async (fn, ms = 15000) => { for (let i = 0; i < ms / 250; i++) { const v = await fn(); if (v) return v; await sleep(250); } return null; };
const clickForm = (text, scope = 'body') => ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)} + ' form button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.closest('form').requestSubmit(); return true; })()`);

// 1) Data Center: drawer is there and knows the studio-brain projects
await go('/console/datacenter');
let t = await ev('document.body.innerText');
check(await ev(`!!document.querySelector('.mp-drawer')`) && /Projects/.test(t) && /Known to the studio brain/i.test(t), 'Data Center shows the project drawer with the studio-brain projects');
await shot('pr-drawer', 1400);

// 2) create from the Data Center
await ev(`document.querySelector('.mp-drawer details.mp-new').open = true`);
await submitIn('.mp-drawer .mp-form', [['title', 'Verify Sundance Short'], ['kind', 'short'], ['client', 'Verify client'], ['runtime_min', '12'], ['budget', '150'], ['logline', 'A test project made by the verify script.']]);
const created = await waitFor(() => reg('verify-sundance-short'));
check(created && created.status === 'intake' && created.created_from === 'datacenter' && created.frame.services.length === 7 && created.frame.stages.length === 9 && created.runtime_s === 720, `created from the Data Center: intake, framed with ${created?.frame?.services?.length} services and ${created?.frame?.stages?.length} stages`);
check(created?.frame?.ledger_tag === 'BRIDGE_PROJECT=verify-sundance-short' && created?.frame?.recipes?.includes('R-ANIMATE-TRANSFER'), 'frame carries the ledger tag and starter recipes for a short');
await go('/console/studio');
check(!/Verify Sundance Short/.test(await ev('document.body.innerText')), 'not in Genovus Motion before launch');

// 3) progress check + gate on its Data Center page
await go('/console/datacenter?tab=projects&project=verify-sundance-short');
t = await ev('document.body.innerText');
check(/Where the project is/.test(t) && /Release gates/.test(t) && /Framed across the ecosystem/.test(t) && /No builds measured yet/.test(t), 'project page shows stage track, gates, services and an honest empty state');
await clickForm('Mark done');
check(await waitFor(async () => { const r = await reg('verify-sundance-short'); return r?.progress?.story === 'done' && r?.progress?.look === 'in_progress'; }), 'progress check: Story done and Art & look dev started automatically');
await go('/console/datacenter?tab=projects&project=verify-sundance-short');
await clickForm('Approve');
check(await waitFor(async () => (await reg('verify-sundance-short'))?.progress?.G0 === 'approved'), 'gate G0 approved');
await go('/console/datacenter?tab=projects&project=verify-sundance-short');
await shot('pr-project-dc', 2600);

// 4) advance to scoping, then launch
await clickForm('Move to Scoping');
await waitFor(async () => (await reg('verify-sundance-short'))?.status === 'scoping');
await go('/console/datacenter?tab=projects&project=verify-sundance-short');
await clickForm('Launch to Genovus Motion');
const launched = await waitFor(async () => { const r = await reg('verify-sundance-short'); return r?.status === 'launched' ? r : null; });
check(launched && launched.launched_at, 'launched from the Data Center');
await go('/console/studio');
t = await ev('document.body.innerText');
check(/Verify Sundance Short/.test(t) && /Genovus Motion projects/.test(t), 'launched project now listed in Genovus Motion');
await go('/console/studio/projects/verify-sundance-short');
t = await ev('document.body.innerText');
check(/Verify Sundance Short/.test(t) && /Where the project is/.test(t) && /1 of 9 stages done/.test(t), 'Genovus Motion workspace opens with the same frame and progress');
await shot('pr-project-motion', 2400);

// 5) create from Genovus Motion: launched at once, and in the Data Center drawer
await go('/console/studio');
await ev(`[...document.querySelectorAll('details.mp-new')].forEach((d) => (d.open = true))`);
await submitIn('.panel .mp-form', [['title', 'Verify Motion Musical'], ['kind', 'musical']]);
const fromMotion = await waitFor(async () => { const r = await reg('verify-motion-musical'); return r?.status === 'launched' ? r : null; });
check(fromMotion && fromMotion.created_from === 'motion' && fromMotion.frame.stages.some((s) => s.key === 'music'), 'created from Genovus Motion: launched immediately, framed as a musical (music & choreography stage)');
await go('/console/datacenter');
t = await ev('document.body.innerText');
check(/Verify Motion Musical/.test(t) && /Verify Sundance Short/.test(t), 'both projects appear in the Data Center drawer');

// 6) organize: move the second project up
const before = (await db.from('motion_projects').select('slug').neq('status', 'archived').order('sort').order('created_at')).data.map((r) => r.slug);
const target = before[1];
await ev(`(() => { const f = [...document.querySelectorAll('.mp-drawer form')].find((x) => x.querySelector('[name=slug]')?.value === ${JSON.stringify(target)} && x.querySelector('[name=dir]')?.value === 'up'); f.requestSubmit(); return true; })()`);
const moved = await waitFor(async () => { const a = (await db.from('motion_projects').select('slug').neq('status', 'archived').order('sort').order('created_at')).data.map((r) => r.slug); return a[0] === target ? a : null; });
check(moved, `organize: ${target} moved to the top of the drawer`);

// 7) archive
await go('/console/datacenter?tab=projects&project=verify-motion-musical');
await clickForm('Archive');
check(await waitFor(async () => (await reg('verify-motion-musical'))?.status === 'archived'), 'archived');
await go('/console/datacenter');
check(/Archived · 1/.test(await ev('document.body.innerText')), 'archived project sits in the Archived group');
await go('/console/studio');
check(!/Verify Motion Musical/.test(await ev('document.body.innerText')), 'archived project leaves Genovus Motion');

await cleanup();
check(!(await reg('verify-sundance-short')) && !(await reg('verify-motion-musical')), 'test projects removed');

ws.close(); chrome.kill(); spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F'], { stdio: 'ignore' });
spawn('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' });
setTimeout(() => process.exit(), 1500);
