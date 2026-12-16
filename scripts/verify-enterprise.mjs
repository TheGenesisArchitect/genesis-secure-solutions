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
const PORT = Number(process.env.FG_PORT || 3941), REMOTE = process.env.FG_ORIGIN || '', ORIGIN = REMOTE || `http://localhost:${PORT}`;   // FG_ORIGIN=https://genovus.io: read-only check of a deployment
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
const dev = REMOTE ? null : spawn('npx', ['next', 'dev', '-p', String(PORT)], { stdio: 'ignore', shell: true, env: { ...process.env } });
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
if (REMOTE) { console.log(`  signed in at: ${await ev('location.href')} | ${(await ev('document.body.innerText')).slice(0, 200).replace(/\s+/g, ' ')}`); if (process.env.FG_PROBE) { ws.close(); chrome.kill(); process.exit(); } }

const shotW = async (name, w, h) => { await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(600); fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); };
const waitFor = async (js) => { for (let i = 0; i < 60; i++) { if (await ev(js)) return true; await sleep(250); } return false; };
await go('/console/enterprise/mission');
check(await waitFor(`document.querySelectorAll('.fg-table tbody tr').length >= 4`), 'Mission Control room: mission table renders real productions');
check(await ev(`(() => { const f = document.querySelector('.fg-foot'), sh = document.querySelector('.fg-shell'); return !!f && !!sh && f.getBoundingClientRect().top >= sh.getBoundingClientRect().bottom - 1; })()`), 'footer sits below the workspace (no content spilling past it)');
check(await ev(`document.querySelectorAll('.cat-card').length >= document.querySelectorAll('.fg-table tbody tr').length`), `Productions catalog: every production has a card, staff sees all (${await ev(`document.querySelectorAll('.cat-card').length`)})`);
await ev(`document.querySelector('.cat-card').click()`); await sleep(300);
check(await ev(`!!document.querySelector('.cat-detail') && /milestones/i.test(document.querySelector('.cat-detail').innerText)`), 'clicking a catalog card opens its milestones and orders');
check(await ev(`[...document.querySelectorAll('.cat-cover img')].every((i) => !/datacenter|enterprise/.test(i.src))`), 'internal platforms use the generated Genovus cover');
await ev(`document.querySelector('.ws-acts button[aria-label="Close workstation"]').click()`);
check(await ev(`document.querySelectorAll('.fg-rail .fg-nav').length`) === 17, 'world rail lists all 17 rooms');
check(/Decision inbox/i.test(await ev('document.body.innerText')), 'decision inbox shows open operator decisions (staff)');
await shotW('fg-mission-1440', 1440, 1100);
await go('/console/enterprise/swis');
check(await waitFor(`document.querySelectorAll('.fg-comp').length >= 15`), `SWIS blueprint lists components (${await ev(`document.querySelectorAll('.fg-comp').length`)})`);
check(await ev(`document.querySelectorAll('.fg-twin svg > g').length`) === 6, 'digital twin draws 6 layers');
check(await ev(`document.querySelectorAll('.fg-twin .fg-tw-c').length === document.querySelectorAll('.fg-comp').length`), 'digital twin draws one block per component');
await ev(`document.querySelector('.fg-twin .fg-tw-c[data-comp="cp.orders"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))`); await sleep(400);
check(await ev(`/cp\.orders/i.test(document.querySelector('.fg-inspector')?.innerText || '') && document.querySelector('.fg-tw-c[data-comp="cp.orders"]').getAttribute('aria-pressed') === 'true'`), 'twin block selects the component in the inspector (and stays lit)');
await ev(`document.querySelector('.fg-twin .fg-tw-c[data-comp="cp.orders"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))`); await sleep(300);   // deselect
await ev(`document.querySelector('.fg-layerbtn[aria-pressed="true"]')?.click()`); await sleep(300);   // collapse the layer the twin opened, so every component is listed again
const states = await ev(`[...document.querySelectorAll('.fg-comp .fg-lamp')].map((x) => x.dataset.s)`);
check(states.includes('operational') && states.every((x) => ['planned','building','integrated','validating','operational','blocked','failed','rolled_back','stale','unknown'].includes(x)), `component states are real labels (${[...new Set(states)].join(', ')})`);
check(await ev(`[...document.querySelectorAll('.fg-comp .fg-lamp')].every((x) => x.textContent.trim().length > 0)`), 'every state lamp has a text label (not colour only)');
await ev(`[...document.querySelectorAll('.fg-comp')].find((b) => b.textContent.includes('ex.mission')).click()`);
check(await waitFor(`/Gate check/i.test(document.querySelector('.fg-inspector')?.innerText || '') && /Evidence [(]/i.test(document.querySelector('.fg-inspector').innerText)`), 'inspector shows why, gate check and evidence for the selected component');
check(await ev(`!!document.querySelector('.fg-inspector a[href^="https://genovus.io/console/mission"]')`), 'verified route opens only for a component whose gate check passed');
await shotW('fg-swis-1440', 1440, 1400);
await shotW('fg-swis-1920', 1920, 1300);
await ev(`(() => { const i = document.querySelector('#fg-q'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'inspect cp.durable'); i.form.requestSubmit(); return true; })()`);
check(await waitFor(`/Blocked/i.test(document.querySelector('.hxr-thread')?.innerText || '') && /cp\\.durable/i.test(document.querySelector('.fg-inspector')?.innerText || '')`), 'Helix typed command selects the component and reports its state (in the rail thread)');
await ev(`(() => { const i = document.querySelector('#fg-q'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'delete everything'); i.form.requestSubmit(); return true; })()`);
check(await waitFor(`[...document.querySelectorAll('.hxr-thread .helix-turn.user')].some((t) => /delete everything/.test(t.innerText)) && !document.querySelector('.helix-drawer')`), 'free text goes to the one Helix thread in the rail (no side effects from the dock itself, no drawer over the console)');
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
check(/SYNTHETIC FIXTURE/.test(await ev('document.body.innerText')), 'Editorial Bridge room renders the labelled synthetic fixture');
{
  const key = (k, shift) => ev(`document.querySelector('.ed-strip').dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', shiftKey: ${!!shift}, bubbles: true }))`);
  const fr = () => ev(`Number((document.querySelector('.ed-readout .num')?.textContent || '').match(/rec frame (\\d+)/)?.[1] ?? -1)`);
  await ev(`document.querySelector('.ed-strip').focus()`); await key('Home'); await sleep(150);
  const f0 = await fr(); await key('ArrowRight'); await key('ArrowRight', true); await sleep(150); const f1 = await fr();
  await key('End'); await sleep(150); const f2 = await fr(); const tc = await ev(`document.querySelector('.ed-tc').textContent`);
  check(f0 === 0 && f1 === 11 && f2 === 217 && tc === '01:00:09:01', `Editorial transport: frame keys and timecode are exact (${f0} → ${f1} → ${f2}, ${tc})`);
  await key('Home'); await sleep(150); await key('l'); await sleep(300);
  const pState = await ev(`document.querySelector('.ed-readout')?.innerText.replace(/\s+/g, ' ').slice(0, 120)`); const f300 = await fr();
  await sleep(800); await key('k'); await sleep(150); const fp = await fr();
  console.log(`      transport diag: after L+300ms frame ${f300}, readout "${String(pState || '').replace(/\s+/g, ' ')}", visibility ${await ev('document.visibilityState')}`);
  // requestAnimationFrame does not run in a hidden/occluded window, so playback can only be measured when the page is visible
  const rafOk = await ev(`new Promise((r) => { let n = 0; const t0 = performance.now(); const f = () => { if (++n >= 3) r(true); else if (performance.now() - t0 > 600) r(false); else requestAnimationFrame(f); }; requestAnimationFrame(f); setTimeout(() => r(false), 700); })`);
  if (!rafOk) console.log('SKIP  Editorial transport playback (animation frames paused: verify window hidden or occluded)');
  else check(fp >= 18 && fp <= 30, `Editorial transport: L plays at ~23.976 fps and K stops (${fp} frames in ~1.1 s)`);
}
// Client Workspace room: the Client Workspace (registry) above the Project Grid over the SYNTHETIC fixture (GEN-PROJECT-GRID-016 P0-B): tree, keyboard, View as (G03/G04)
const pgItem = (label) => `[...document.querySelectorAll('.pg [role=treeitem]')].find((x) => x.querySelector(':scope > .pg-row .pg-name')?.textContent === ${JSON.stringify(label)})`;
const pgNames = (level) => ev(`[...document.querySelectorAll('.pg [role=treeitem]${level ? `[aria-level="${level}"]` : ''}')].map((x) => x.querySelector(':scope > .pg-row .pg-name').textContent)`);
const pgOpen = async (label) => { await ev(`${pgItem(label)}?.querySelector(':scope > .pg-row').click()`); await sleep(250); };
const pgAs = async (role) => { await ev(`document.querySelector('.pg-roles button[data-role="${role}"]').click()`); await sleep(250); };
const pgProject = async (acct, proj) => {
  await ev(`(() => { const s = document.querySelector('#pg-acct'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '${acct}'); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`); await sleep(250);
  await ev(`document.querySelector('.pg-card[data-project="${proj}"]').click()`); await sleep(250);
};
await go('/console/enterprise/client');
check(await waitFor(`document.querySelectorAll('.pg [role=tree] [role=treeitem]').length >= 8`) && /Project Grid · synthetic fixture · no client data · invoices are drafts/i.test(await ev('document.body.innerText')), 'Client Workspace room: Project Grid tree renders, labelled synthetic fixture / no client data / invoices are drafts');
check(await waitFor(`!!document.querySelector('.cw .cw-acct') || /No client accounts on record/.test(document.querySelector('.cw')?.innerText || '')`), 'Client Workspace: client accounts list renders above the Project Grid');
check(await ev(`[...document.querySelectorAll('.pg [role=treeitem][aria-level="2"] > .pg-row')].every((r) => /\\d+f · \\d+v · .+ · .+ago/.test(r.querySelector('.pg-meta').textContent))`), 'every tree node shows counts, storage and freshness');
await pgProject('acct-northwind', 'prj-low-tide');
check((await pgNames(2)).includes('Source Vault') && (await pgNames(2)).includes('Commercial & Billing'), 'switcher: Northwind Pictures / Low Tide loads its own tree');
{
  const key = (label, k) => ev(`${pgItem(label)}.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true }))`);
  await ev(`${pgItem('Source Vault')}.focus()`); await key('Source Vault', 'ArrowRight'); await sleep(250);
  const exp = await ev(`${pgItem('Source Vault')}.getAttribute('aria-expanded')`);
  const kids = (await pgNames(3)).includes('Originals immutable');
  await key('Source Vault', 'ArrowDown'); await sleep(250);
  const down = await ev(`document.activeElement?.querySelector(':scope > .pg-row .pg-name')?.textContent`);
  await key(down, 'End'); await sleep(250);
  const end = await ev(`document.activeElement?.querySelector(':scope > .pg-row .pg-name')?.textContent`);
  await key(end, 'Home'); await sleep(250);
  const home = await ev(`document.activeElement?.querySelector(':scope > .pg-row .pg-name')?.textContent`);
  check(exp === 'true' && kids && down === 'Client intake' && end === 'Commercial & Billing' && home === 'Low Tide', `Project Grid tree: ArrowRight expands (aria-expanded=${exp}), ArrowDown/End/Home move focus (${down} → ${end} → ${home})`);
  await key('Low Tide', 'ArrowDown'); await key('Commission & Scope', 'Enter'); await sleep(250);
  check(/Commission & Scope/.test(await ev(`document.querySelector('.pg-insp')?.innerText || ''`)), 'Enter selects the focused node into the Inspector');
}
await pgAs('billing');
{
  const top = await pgNames(2);
  await pgOpen('Commercial & Billing');
  const t = await ev(`document.querySelector('.pg')?.innerText || ''`);
  check(!top.includes('Source Vault') && !top.includes('Production Workbench') && !top.includes('Collaboration Sandbox') && top.includes('Commercial & Billing'), `View as Billing: Source Vault, Workbench and review media hidden (${top.join(', ')})`);
  check(await ev(`document.querySelector('.pg-watermark')?.textContent`) === 'DRAFT · not issued' && /DRAFT-NW-0002/.test(t) && !(await ev(`!!document.querySelector('[data-internal]')`)), 'View as Billing: the draft invoice shows with its DRAFT · not issued watermark and no internal cost');
  check(await ev(`(() => { const s = Number(document.querySelector('.pg-invtable tfoot [data-cents]').dataset.cents); const lines = [...document.querySelectorAll('.pg-invtable tbody tr td:last-child')].map((d) => Math.round(Number(d.textContent.replace(/[$,]/g, '')) * 100)); return Number.isInteger(s) && s === lines.reduce((a, b) => a + b, 0); })()`), 'draft invoice totals are integer cents and add up');
}
await pgAs('reviewer');
{
  const top = await pgNames(2);
  await pgOpen('Collaboration Sandbox');
  const t = await ev(`document.querySelector('.pg')?.innerText || ''`);
  check(top.length === 1 && top[0] === 'Collaboration Sandbox' && await ev(`document.querySelectorAll('.pg-ver').length`) >= 1 && !/DRAFT-NW|internal, staff only|Internal cost/.test(t), `View as Client reviewer: only review versions (${top.join(', ')}), no invoices or internal notes`);
}
await pgAs('staff'); await pgOpen('Commercial & Billing');
check(await ev(`!!document.querySelector('.pg-watermark') && !!document.querySelector('[data-internal]')`), 'View as Staff: invoice draft plus the internal cost ledger (staff only, not presenting)');
await shotW('fg-client-grid-1440', 1440, 1300);
await go('/console/enterprise/audience');
check(await waitFor(`/Not built/i.test(document.body.innerText)`) && !(await ev(`!!document.querySelector('.fg-work input[type=range]')`)), `unbuilt room says so and shows no fake controls${(await ev(`/Not built/i.test(document.body.innerText)`)) ? '' : ` [page: ${String(await ev(`location.pathname + ' · ' + (document.querySelector('#fg-work')?.innerText ?? document.body.innerText).slice(0, 160)`)).replace(/\s+/g, ' ')}]`}`);
await go('/console/enterprise/swis');
await waitFor(`document.querySelectorAll('.fg-comp').length >= 15`);
await ev(`[...document.querySelectorAll('.fg-top button')].find((b) => /Presentation/.test(b.textContent)).click()`);
await sleep(2500);
await ev(`[...document.querySelectorAll('.fg-comp')].find((b) => b.textContent.includes('ex.mission'))?.click()`); await sleep(500);
const pt = await ev(`document.querySelector('.fg').innerText`);
check(!/https?:\/\//.test(pt) && !/\$\d/.test(pt) && !/Decision inbox/i.test(pt) && !/Why:/.test(pt), 'presentation: no URLs, money, decision inbox or internal reasons on screen');
await go('/console/enterprise/mission'); await waitFor(`document.querySelectorAll('.cat-card').length >= 4`);
// Presentation sets (operator 2026-12-09): with no hiding set active a presentation shows every production by its real
// name (the operator presents only to approved people and hides or aliases per meeting; scripts/test-present-sets.mts
// covers hide/alias). Here: the catalog is exactly the set-filtered payload, and internal categories stay out of it.
const ppay = await ev(`fetch('/api/console/mission?view=present').then((r) => r.json())`);
const cards = await ev(`[...document.querySelectorAll('.cat-card .cat-meta b')].map((b) => b.textContent)`);
check(Array.isArray(ppay.projects) && JSON.stringify(cards) === JSON.stringify(ppay.projects.map((p) => p.title)) && !/gpu_usd|"journal"|"bridge"|Agent: /.test(JSON.stringify(ppay)) && !('present_blocks' in ppay),
  `presentation catalog: exactly the set-filtered payload (${cards.length} productions), no internal categories`);
check((await ev(`fetch('/api/console/sonicforge?view=present').then((r) => r.text())`)) === '{"mode":"presentation","withheld":true}', 'presentation Sound Suite API withholds the film entirely');
// Sound Laboratory (GEN-SONIC-LAB-019): staff-only research; never in a presentation payload or on a presented screen
check((await ev(`fetch('/api/console/soundlab?view=present').then((r) => r.text())`)) === '{"mode":"presentation","withheld":true}', 'presentation Laboratory API withholds everything');
check((await ev(`fetch('/api/console/soundlab/media?f=drills/x.m4a&view=present').then((r) => r.status)`)) === 404, 'presentation Laboratory media -> 404');
check(!/sound-lab|soundlab|Laboratory/i.test(JSON.stringify(ppay)), 'presentation catalog payload never names the Sound Laboratory');
await go('/console/enterprise/sound'); await waitFor(`document.querySelectorAll('.sf-key').length === 13`);
check(await ev(`!document.querySelector('.lab-room') && !/Laboratory/.test(document.querySelector('.fg').innerText)`), 'presentation Sound Suite: the Laboratory is not mounted');
check(await ev(`document.querySelectorAll('.sf-key').length === 13 && !document.querySelector('.sf-sec') && !document.querySelector('.sf-audio') && !/Character motifs/i.test(document.querySelector('.fg').innerText)`), 'presentation Sound Suite: FORGE-001 plays live; Score Map, motifs and auditions withheld');
const papi = await ev(`fetch('/api/console/swis?view=present').then((r) => r.text())`);
check(papi.includes('"mode":"presentation"') && !/https?:|"why"|"health"|"evidence":/.test(papi), 'presentation SWIS API serves the allowlisted projection');
await shotW('fg-present-1440', 1440, 1100);
await go('/console/enterprise/agents');
await waitFor(`!!document.querySelector('.br-canvas canvas')`); await sleep(1500);
await ev(`(() => { const b = document.querySelector('.br-tag[data-node="datacenter"]'); b.click(); b.click(); return true; })()`); await sleep(600);
const pd = await ev(`document.querySelector('.fg').innerText`);
check(/events 24 h/i.test(pd) && !/https?:\/\//.test(pd) && !/\$\d/.test(pd) && !/Decision inbox/i.test(pd) && !/Claude Code|Agent:|Sovi|Draft an order|Copy report/.test(pd), 'presentation: department drawer shows KPIs with no money, URLs, worker names or internal actions');
await shotW('fg-present-brain-1440', 1440, 1100);
await ev(`(() => { const b = document.querySelector('.br-tag.star'); b.click(); b.click(); return true; })()`); await sleep(600);
const pp = await ev(`document.querySelector('.fg').innerText`);
check(/milestones/i.test(pp) && !/\$\d/.test(pp) && !/https?:\/\//.test(pp) && !/GPU time/i.test(pp), 'presentation: production drawer shows milestones with no cost');
await ev(`[...document.querySelectorAll('.fg-tabs button')].find((b) => /Proof/.test(b.textContent)).click()`); await sleep(800);
const pg = await ev(`document.querySelector('.fg').innerText`);
check(!/Claude Code|Agent:|\$\d/.test(pg), 'presentation: proof tab hides worker names and money');
await go('/console/enterprise/client'); await waitFor(`document.querySelectorAll('.pg [role=treeitem]').length >= 8`);
await pgProject('acct-northwind', 'prj-low-tide'); await pgOpen('Commercial & Billing');
const pgp = await ev(`document.querySelector('.pg')?.innerText || ''`);
check(await ev(`!!document.querySelector('.pg-watermark') && !document.querySelector('[data-internal]')`) && !/Internal cost|margin|Legacy locator/i.test(pgp) && /synthetic fixture/i.test(pgp), 'presentation: Project Grid keeps the draft invoice, hides internal cost, margin and legacy locators');
await shotW('fg-present-client-1440', 1440, 1300);
await ev(`localStorage.setItem('fg.present','0')`);
if (REMOTE || process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY) {
// Helix, live (one model call each): the brief carries the Enterprise mesh; orders come back as text, never a sendable draft
const ask = async (q) => ev(`fetch('/api/helix/enterprise', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: ${JSON.stringify(q)}, context: 'Agent Universe' }) }).then((r) => r.json())`);
const a1 = await ask('Brief me on the enterprise departments right now: which are working, what is running, and what happened in the Data Center today?');
console.log(`  HELIX brief raw: ${JSON.stringify(a1).slice(0, 600)}`);
check(!!a1?.answer && /Data Center|Engineering|R&D|Production|Direction|Quality|Delivery/i.test(a1.answer) && !a1.unknown, 'Helix answers from the live Enterprise mesh');
const a2 = await ask('Draft the next order for Engineering: what it should take on, done-when, and a budget. Draft only; I will authorize it.');
console.log(`  HELIX order: ${a2?.answer} | drafts=${JSON.stringify(a2?.drafts ?? [])}`);
check(!!a2?.answer && !(a2.drafts ?? []).length, 'Helix drafts an order in the answer (no sendable message card)');
const a3 = await ask('Open the Data Center department.');
console.log(`  HELIX open raw: ${JSON.stringify(a3).slice(0, 300)}`);
check(/\/console\/enterprise\/agents\?open=datacenter|\/console\/datacenter|\/console\/enterprise\/data/.test(a3?.go?.href ?? ''), 'Helix opens a department or room by name');
const vs = await ev(`fetch('/api/helix/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ context: 'enterprise' }) }).then(async (r) => ({ status: r.status, j: await r.json() }))`);
console.log(`  VOICE raw: ${JSON.stringify({ status: vs?.status, err: vs?.j?.error, keys: Object.keys(vs?.j ?? {}), pages: (vs?.j?.pages ?? []).length, hasEnt: JSON.stringify(vs?.j?.setup ?? "").includes("GENOVUS ENTERPRISE") })}`);
check(vs?.status === 200 && JSON.stringify(vs.j.setup ?? '').includes('GENOVUS ENTERPRISE') && JSON.stringify(vs.j.pages ?? '').includes('open=engineering'), `voice Helix starts with the Enterprise brief and department pages (HTTP ${vs?.status})`);
if (vs?.j?.sessionId) await ev(`fetch('/api/helix/session', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: '${vs.j.sessionId}', seconds: 0 }) }).then((r) => r.status)`);
} else console.log('SKIP  live Helix checks (no model key locally; run with FG_ORIGIN=https://genovus.io after release)');
await go('/console/enterprise/agents?open=quality');
check(await waitFor(`/Quality/.test(document.querySelector('.br-drawer h2')?.textContent || '')`), '?open=quality opens the Quality drawer (how Helix reaches drawers)');
await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await go('/console/enterprise/swis'); await sleep(1500);
check(await ev(`document.documentElement.scrollWidth <= 392`), `no sideways scroll at 390 px (${await ev('document.documentElement.scrollWidth')})`);
fs.writeFileSync(path.join(OUT, 'fg-swis-390.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
await go('/console/enterprise/client'); await sleep(800);
check(await ev(`document.documentElement.scrollWidth <= 392 && getComputedStyle(document.querySelector('.pg-tree')).display === 'none' && getComputedStyle(document.querySelector('.pg-treeselect')).display !== 'none'`), `Project Grid at 390 px: tree collapses to a select, no sideways scroll (${await ev('document.documentElement.scrollWidth')})`);
fs.writeFileSync(path.join(OUT, 'fg-client-390.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
// Data Center room (2026-12-11): the Hall and the execution tiles live inside the console, not a link out to Classic
await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await go('/console/enterprise/data');
check(await waitFor(`document.querySelectorAll('.dcr-tile').length >= 4`), `Data Center room: execution tiles render (${await ev(`document.querySelectorAll('.dcr-tile').length`)})`);
check(await waitFor(`!!document.querySelector('.dcr-hall .hall-canvas canvas')`), 'Data Center room: the 3D Hall mounts inside the console');
check(await ev(`location.pathname === '/console/enterprise/data' && ![...document.querySelectorAll('.fg-instrument > header')].some((h) => /^Room/.test(h.innerText))`), 'Data Center room stays in the Enterprise console (no link-out card)');
await sleep(1500); await shot('fg-datacenter');
check((await fetch(`${ORIGIN}/api/console/datacenter`)).status === 401, 'signed-out Data Center API returns 401');
// Capture room (2026-12-15): GSS readiness, the capture Gantt over real USAspending re-competes, bid feed status
await go('/console/enterprise/capture');
check(await waitFor(`document.querySelectorAll('.cap-card').length >= 9`), `Capture room: readiness cards render (${await ev(`document.querySelectorAll('.cap-card').length`)})`);
check(await ev(`document.querySelectorAll('.cg-group').length === 7 && !!document.querySelector('.cg-group[data-group="bids"]') && !!document.querySelector('.cg-group[data-group="commercial"]') && document.querySelectorAll('.cg-barr').length >= 8 && !!document.querySelector('.cg-now')`), 'Capture calendar: seven item groups (Open bids and Commercial leads included), bars and the today line render');
{ // the Commercial leads group carries every lead the tile counts, and a lead opens as a Commercial lead with its calls
  const lc = await ev(`(() => { const t = [...document.querySelectorAll('.dcr-tile')].find((x) => /Commercial leads/i.test(x.textContent)); const n = t ? Number(t.querySelector('b').textContent) : -1; const g = document.querySelector('.cg-group[data-group="commercial"] .cg-count'); const m = g ? Number((g.textContent.match(/(\\d+)$/) || [])[1]) : -2; const row = document.querySelector('.cg-group[data-group="commercial"] .cg-row:not(.cg-ghead) .cg-name'); row?.click(); return { n, m, hasRow: !!row }; })()`);
  await sleep(600);
  const det = await ev(`(() => { const h = document.querySelector('.cap-detail header .fg-label')?.textContent ?? ''; const calls = [...document.querySelectorAll('.cap-detail .ce-dec button')].map((b) => b.textContent).join('/'); return { h, calls }; })()`);
  check(lc.n === lc.m && (lc.n === 0 || (lc.hasRow && /^Commercial lead/.test(det.h) && /Pursue\/Watch\/Pass\/Won/.test(det.calls))), `Commercial lane: tile and calendar agree (${lc.n} leads) and a lead opens with Pursue / Watch / Pass / Won (${det.h})`, { lc, det });
  await ev(`document.querySelector('.cap-detail header button')?.click()`);
}
for (const [v, re, min] of [['Day', /day/i, 1], ['Week', /week/i, 7], ['Month', /month/i, 28], ['Quarter', /quarter/i, 12], ['Year', /year/i, 12]]) {
  await ev(`[...document.querySelectorAll('.cg-views button')].find((b) => b.textContent === '${v}')?.click()`); await sleep(250);
  await ev(`document.querySelector('.cg')?.scrollIntoView()`); await sleep(150); await shot(`fg-capture-${v.toLowerCase()}`, 1100);
  check(await ev(`document.querySelector('.cg-views button[aria-pressed="true"]')?.textContent === '${v}' && document.querySelectorAll('.cg-tier.cells span').length >= ${min}`), `Capture calendar: ${v} view (${await ev(`document.querySelectorAll('.cg-tier.cells span').length`)} columns · ${await ev(`document.querySelector('.cg-title')?.textContent`)})`);
}
const t0 = await ev(`document.querySelector('.cg-title')?.textContent`);
await ev(`document.querySelector('.cg-nav button[aria-label^="Next"]').click()`); await sleep(900);
const t1 = await ev(`document.querySelector('.cg-title')?.textContent`);
await ev(`document.querySelector('.cg-nav button[title^="Today"]').click()`); await sleep(900);
check(t0 !== t1 && (await ev(`document.querySelector('.cg-title')?.textContent`)) === t0, `Capture calendar: next and Today move the window (${t0} → ${t1} → back)`);
await ev(`[...document.querySelectorAll('.cg-views button')].find((b) => b.textContent === 'Quarter')?.click()`); await sleep(250);
// the timeline scrolls into the future; re-competes sit in their re-compete window (2027), not across today
check(await ev(`(() => { const b = document.querySelector('.cg-scroll'); return b.scrollWidth > b.clientWidth * 2; })()`), `Capture calendar: the timeline runs past the screen and scrolls sideways (${await ev(`document.querySelector('.cg-scroll').scrollWidth`)}px)`);
const reNow = await ev(`document.querySelector('.cg-group[data-group="real"] .cg-count')?.textContent`);
await ev(`document.querySelector('.cg-nav button[aria-label^="Next"]').click()`); await sleep(900);
await ev(`document.querySelector('.cg-nav button[aria-label^="Next"]').click()`); await sleep(900);
await ev(`document.querySelector('.cg-nav button[aria-label^="Next"]').click()`); await sleep(900);
const reLater = await ev(`document.querySelector('.cg-group[data-group="real"] .cg-count')?.textContent`);
const tLater = await ev(`document.querySelector('.cg-title')?.textContent`);
check(/^0 of/.test(reNow || '') && /2027/.test(tLater || '') && !/^0 of/.test(reLater || ''), `Capture calendar: 2027 re-competes show in 2027 (${tLater}: ${reLater}), not in today's quarter (${reNow})`);
await ev(`document.querySelector('.cg')?.scrollIntoView()`); await sleep(150); await shot('fg-capture-2027', 1100);
await ev(`document.querySelector('.cg-nav button[title^="Today"]').click()`); await sleep(900);
await ev(`document.querySelector('.cap-card[data-s="blocked"]')?.click()`); await sleep(300);
check(await ev(`/Blocked:/.test(document.querySelector('.cap-detail')?.innerText || '')`), 'Capture room: a blocked card opens its blocker');
check(await ev(`[...document.querySelectorAll('.cap [data-helix-facts]')].length >= 20`), 'Capture room: cards carry facts Helix reads from the screen');
check(await ev(`(document.querySelector('.cg-group[data-group="feed"] .cg-count')?.textContent || '').match(/\\d+$/)?.[0] >= 12`), 'Capture calendar: the daily USAspending feed group is populated');
await sleep(500); await shot('fg-capture', 1500);
// Editing the board (room controls and Helix). Writes only when CAPTURE_BLOB_KEY points the dev server at a scratch
// copy of the record; against the live board only the read and the Yes card (no confirm) are checked.
const SCRATCH = /-dev\.json$/.test(process.env.CAPTURE_BLOB_KEY || '');
const post = (u, b) => ev(`fetch(${JSON.stringify(u)}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(b)}) }).then((r) => r.json())`);
check(await ev(`!!document.querySelector('.cap-detail .ce-tick') && !!document.querySelector('.ce-quick')`), 'Capture edit: the open card shows step ticks and the quick-add bar is on the board');
const st = await post('/api/helix/mc', { tool: 'mc_capture_status', args: { item: 'SAM' } });
check(st?.ok && st.readiness?.length === 1 && Array.isArray(st.readiness[0].open_steps), 'Helix: mc_capture_status reads one item live', st?.error);
const prop = await post('/api/helix/mc', { tool: 'mc_capture', args: { action: 'log', text: 'Verify run: Helix log line' } });
check(prop?.ok && prop.needs_yes && String(prop.token).startsWith('cap.'), `Helix: mc_capture puts a Yes card up (${prop?.summary ?? prop?.error})`);
const amb = await post('/api/helix/mc', { tool: 'mc_capture', args: { action: 'set_status', item: 'zzz-nothing', status: 'done' } });
check(amb && !amb.ok && amb.choices?.length >= 5, 'Helix: an unknown item answers with the choices, not a guess');
if (SCRATCH) {
  const yes = await post('/api/helix/mc', { tool: 'mc_confirm', args: { token: prop.token } });
  check(yes?.ok && yes.capture && String(yes.undo).startsWith('cap.'), `Helix: the yes applies it (${yes?.done ?? yes?.error})`);
  const again = await post('/api/helix/mc', { tool: 'mc_confirm', args: { token: prop.token } });
  check(again?.ok && /already/.test(again.done), 'Helix: a second yes on the same card applies once');
  await ev(`window.dispatchEvent(new CustomEvent('genovus:capture-changed'))`);
  check(await waitFor(`/Verify run: Helix log line/.test(document.querySelector('.cap-log')?.innerText || '') && /via Helix/.test(document.querySelector('.ce-hist')?.innerText || '')`), 'Capture room: a Helix change shows at once (log + Changes "via Helix")');
  const un = await post('/api/helix/mc', { tool: 'mc_undo', args: { token: yes.undo } });
  check(un?.ok, `Helix: undo takes it back (${un?.done ?? un?.error})`);
  // room controls: tick the first open step of the open card, then Undo from the flash
  const stepText = await ev(`[...document.querySelectorAll('.cap-detail .ce-steps li[data-done="0"] .ce-t')][0]?.firstChild?.textContent`);
  await ev(`[...document.querySelectorAll('.cap-detail .ce-steps li[data-done="0"] .ce-tick')][0]?.click()`);
  check(await waitFor(`document.querySelector('.ce-flash[data-ok="1"]') && [...document.querySelectorAll('.cap-detail .ce-steps li[data-done="1"] .ce-t')].some((x) => x.firstChild?.textContent === ${JSON.stringify(stepText)})`), `Capture edit: ticking a step marks it done in place (${stepText} · ${await ev(`document.querySelector('.ce-flash')?.innerText`)})`);
  await shot('fg-capture-edit', 1300);
  await ev(`[...document.querySelectorAll('.ce-flash button')].find((b) => b.textContent === 'Undo')?.click()`);
  check(await waitFor(`/Undone/.test(document.querySelector('.ce-flash')?.innerText || '') && [...document.querySelectorAll('.cap-detail .ce-steps li[data-done="0"] .ce-t')].some((x) => x.firstChild?.textContent === ${JSON.stringify(stepText)})`), `Capture edit: Undo reopens the step (${await ev(`document.querySelector('.ce-flash')?.innerText`)})`);
  // quick add: a deadline lands on the calendar
  await ev(`(() => { const f = document.querySelector('.ce-quick'); const set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }; set(f.querySelector('.ce-q-text'), 'Verify deadline'); set(f.querySelector('input[type=date]'), new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10)); })()`);
  await sleep(150); await ev(`document.querySelector('.ce-quick button.primary').click()`);
  check(await waitFor(`/Verify deadline/.test(document.querySelector('.cg')?.innerText || '')`), `Capture edit: a quick-add deadline appears on the calendar (${await ev(`document.querySelector('.ce-flash')?.innerText`)})`);
  await ev(`[...document.querySelectorAll('.ce-flash button')].find((b) => b.textContent === 'Undo')?.click()`);
  check(await waitFor(`!/Verify deadline/.test(document.querySelector('.cg')?.innerText || '')`), 'Capture edit: undoing it removes it');
  // Bid / Team / Watch / Pass on a feed award from the room, then Pass hides it and Undo brings it back
  await ev(`document.querySelector('.cg-group[data-group="feed"] .cg-name')?.click()`); await sleep(300);
  const oppName = await ev(`document.querySelector('.cap-detail h2')?.textContent`);
  check(await ev(`document.querySelectorAll('.cap-detail .ce-dec button').length === 4 && !!document.querySelector('.cap-detail .ce-kit li')`), `Bids: an award shows Bid / Team / Watch / Pass and what a bid needs (${oppName})`);
  await ev(`document.querySelector('.cap-detail .ce-dec button[data-d="bid"]').click()`);
  check(await waitFor(`document.querySelector('.cap-detail .ce-dec button[data-d="bid"]')?.getAttribute('aria-pressed') === 'true' && /Bid/.test(document.querySelector('.ce-flash')?.innerText || '')`), 'Bids: marking Bid records the call');
  await ev(`[...document.querySelectorAll('.ce-flash button')].find((b) => b.textContent === 'Undo')?.click()`);
  check(await waitFor(`/Undone/.test(document.querySelector('.ce-flash')?.innerText || '') && document.querySelector('.cap-detail .ce-dec button[data-d="bid"]')?.getAttribute('aria-pressed') === 'false'`), 'Bids: Undo clears the call');
  const hd = await post('/api/helix/mc', { tool: 'mc_capture', args: { action: 'add_bid', text: 'Verify county website RFP', buyer: 'Verify County', date: 'in 9 days' } });
  check(hd?.ok && hd.needs_yes && /Verify county website RFP/.test(hd.summary), `Helix: "add an open bid" puts a Yes card up (${hd?.summary ?? hd?.error})`);
  const hy = await post('/api/helix/mc', { tool: 'mc_confirm', args: { token: hd.token } });
  await ev(`window.dispatchEvent(new CustomEvent('genovus:capture-changed'))`);
  check(hy?.ok && await waitFor(`/Verify county website RFP/.test(document.querySelector('.cg-group[data-group="bids"]')?.innerText || '')`), 'Bids: a bid added by Helix shows in Open bids with its due date');
  const hp = await post('/api/helix/mc', { tool: 'mc_capture', args: { action: 'decide', opp: 'verify county website', decision: 'pass', note: 'verify run' } });
  check(hp?.ok && /^Pass: Verify county website RFP/.test(hp.summary), `Helix: "pass on it" resolves the bid (${hp?.summary ?? hp?.error})`);
  const hpy = await post('/api/helix/mc', { tool: 'mc_confirm', args: { token: hp.token } });
  await ev(`window.dispatchEvent(new CustomEvent('genovus:capture-changed'))`);
  check(hpy?.ok && await waitFor(`!/Verify county website RFP/.test(document.querySelector('.cg-group[data-group="bids"]')?.innerText || '')`), 'Bids: a passed bid leaves the calendar (Show passed brings it back)');
  await shot('fg-capture-bids', 1300);
  await post('/api/helix/mc', { tool: 'mc_undo', args: { token: hpy.undo } });
  await post('/api/helix/mc', { tool: 'mc_undo', args: { token: hy.undo } });
} else console.log('  (Capture edit writes skipped: set CAPTURE_BLOB_KEY=capture/govcon-dev.json to test them on a scratch copy)');
const briefInfo = await ev(`JSON.stringify({ n: document.querySelectorAll('.ce-brief').length, path: location.pathname, head: document.querySelector('.ce-brief header')?.textContent })`);
check(await ev(`!!document.querySelector('.ce-brief') && /due|waiting|blocked|nothing/i.test(document.querySelector('.ce-brief')?.textContent || '')`), `Capture brief: today's brief heads the room (${briefInfo})`);
const icsUrl = await ev(`fetch('/api/console/capture').then((r) => r.json()).then((j) => j.ics)`);
if (icsUrl) {
  const icsRes = await fetch(icsUrl.replace(/^https?:\/\/[^/]+/, ORIGIN));
  const icsBody = await icsRes.text();
  check(icsRes.ok && /text\/calendar/.test(icsRes.headers.get('content-type') || '') && /BEGIN:VCALENDAR[\s\S]*BEGIN:VEVENT/.test(icsBody), `Calendar feed: the subscribe link serves iCalendar (${(icsBody.match(/BEGIN:VEVENT/g) || []).length} events)`);
} else check(false, 'Calendar feed: the API returns a subscribe link');
check((await fetch(`${ORIGIN}/api/capture/calendar.ics?k=wrong-token-wrong-token-wrong-tok`)).status === 404, 'Calendar feed: a wrong token is a 404');
check((await fetch(`${ORIGIN}/api/cron/capture-brief`)).status === 401, 'Brief cron refuses callers without the cron secret');
check((await fetch(`${ORIGIN}/api/console/capture/edit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"args":{"action":"log","text":"x"}}' })).status === 401, 'signed-out Capture edit API returns 401');
check((await fetch(`${ORIGIN}/api/cron/capture`)).status === 401, 'Capture cron refuses callers without the cron secret');
check((await fetch(`${ORIGIN}/api/console/capture`)).status === 401, 'signed-out Capture API returns 401');
await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await go('/console/enterprise/agents'); await sleep(1200);
check(await ev(`document.getAnimations().filter((a) => a.playState === 'running').length`) === 0, 'reduced motion: no running animations');

ws.close(); chrome.kill(); if (dev) spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F'], { stdio: 'ignore' });
spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`], { stdio: 'ignore' });
setTimeout(() => process.exit(), 500);
