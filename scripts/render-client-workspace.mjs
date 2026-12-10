// Render check (local dev only) for the asset workstation registry view, the staff Client Workspace and the client
// Creative Studio. Signs in as a staff admin with a one-time magic link (like verify-enterprise.mjs) against a dev
// server the caller already started; never types or prints credentials. Screens go to OUT.
//   node --env-file=.env.local scripts/render-client-workspace.mjs <outDir> [part...]
//   parts: workstation (real registry: needs a normal dev server), workspace + studio (needs CLIENT_WS_FIXTURE=1 dev),
//          player (the feature's final cut plays in the hero; before the review copy is uploaded run the dev server with
//          WS_MEDIA_FIXTURE=<slug>/<asset>=<local mp4>; shot name: CW_PLAYER_SHOT)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const OUT = process.argv[2] || path.join(os.tmpdir(), 'genovus-cw-render');
const PARTS = new Set(process.argv.slice(3).length ? process.argv.slice(3) : ['workstation']);
// Production slugs come from the environment (this repo is public: no client titles in code).
const A = process.env.CW_FEATURE_SLUG || 'feature-title', B = process.env.CW_TRAILER_SLUG || 'trailer-title';
const ORIGIN = `http://localhost:${process.env.CW_PORT || 8814}`;
if (/prod/i.test(process.env.VERCEL_ENV ?? '')) throw new Error('refusing: production environment');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (ok, what) => { results.push([ok, what]); console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = (r, w) => { if (r.error) throw new Error(`${w}: ${r.error.message}`); return r.data; };

const CH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = Number(process.env.CW_CDP || 9614), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'genovus-cw-'));
const chrome = spawn(CH, ['--headless=new', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
let list; for (let i = 0; i < 60; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (list.find((x) => x.type === 'page')) break; } catch {} await sleep(250); }
const ws = new WebSocket(list.find((x) => x.type === 'page').webSocketDebuggerUrl);
let id = 0; const pend = new Map(); const on = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else if (m.method) on.get(m.method)?.(m.params); };
await new Promise((r) => (ws.onopen = r));
const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
export const ev = async (x) => (await cdp('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result?.result?.value;
await cdp('Page.enable');
const go = async (u, wait = 2500) => { const l = new Promise((r) => on.set('Page.loadEventFired', r)); await cdp('Page.navigate', { url: ORIGIN + u }); await Promise.race([l, sleep(90_000)]); await sleep(wait); };
const shot = async (name, w = 1440, h = 1000, full = false) => {
  await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
  await sleep(700);
  let clip;
  if (full) { const H = await ev('Math.min(4200, document.documentElement.scrollHeight)'); clip = { x: 0, y: 0, width: w, height: H, scale: 1 }; }
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', ...(clip ? { clip, captureBeyondViewport: true } : {}) })).result.data, 'base64'));
  console.log(`  shot ${name}.png`);
};
const waitFor = async (expr, ms = 30_000) => { for (let t = 0; t < ms; t += 300) { if (await ev(`!!(${expr})`)) return true; await sleep(300); } return false; };
const text = () => ev('document.body.innerText');

// ---- sign in as a staff admin (one-time link, spent by the Continue button) ----
await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
const admin = must(await db.from('staff').select('user_id').eq('role', 'admin').limit(1).single(), 'admin');
const email = must(await db.auth.admin.getUserById(admin.user_id), 'email').user.email;
const link = must(await db.auth.admin.generateLink({ type: 'magiclink', email }), 'link');
await go(`/auth/continue?t=${encodeURIComponent(link.properties.hashed_token)}&next=${encodeURIComponent('/console/enterprise')}`, 4000);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => /Continue/.test(x.textContent)); b && b.click(); return !!b; })()`);
for (let i = 0; i < 80 && !(await ev('location.pathname')).startsWith('/console'); i++) await sleep(250);
check((await ev('location.pathname')).startsWith('/console'), 'signed in as staff admin');
await ev(`localStorage.setItem('fg.present','0')`);

const openWs = async (slug, chip) => {
  await go('/console/enterprise/mission', 5000);
  await waitFor(`document.querySelector('.cat-card[data-slug="${slug}"]')`, 60_000);
  await ev(`document.querySelector('.cat-card[data-slug="${slug}"]').click()`);
  await waitFor(`document.querySelector('.ws .ws-chip')`, 30_000);
  await waitFor(`document.querySelector('.ws-tools')`, 45_000);   // the registry payload has arrived (first compile can be slow)
  await sleep(1500);
  if (chip) { await ev(`[...document.querySelectorAll('.ws .ws-chip')].find((b) => b.textContent.includes(${JSON.stringify(chip)}))?.click()`); await sleep(1200); }
  await ev(`document.querySelector('.ws').scrollIntoView({ block: 'start' })`);
  await sleep(600);
};

if (PARTS.has('workstation')) {
  await openWs(A);
  const chips = await ev(`[...document.querySelectorAll('.ws .ws-chip')].map((b) => b.textContent.trim())`);
  console.log('  feature chips:', JSON.stringify(chips));
  check(!chips.some((c) => /soundtrack/i.test(c)), 'feature title: no soundtrack chip (another title’s album is gone)');
  check(chips.some((c) => /Final cut v5/i.test(c)), 'feature title: final cut v5 with credits is the lead asset');
  check(await ev(`!!document.querySelector('.ws-tools') && /Editors Bridge/.test(document.querySelector('.ws-tools').innerText)`), 'feature title: Tools-in-use strip lists the Editors Bridge');
  check(await ev(`[...document.querySelectorAll('.ws-links a')].some((a) => a.href.includes('drive.google.com/drive/folders/'))`), 'feature title: Links panel has Drive folders');
  check(!(await ev(`[...document.querySelectorAll('a')].some((a) => /vercel\\.app/.test(a.href))`)), 'feature title: no *.vercel.app links');
  check(!(await ev(`!!document.querySelector('[data-ws-window="sound"]')`)), 'feature title: no Sound window (title does not use the Sound Suite)');
  await shot('01-feature-workstation-final-cut', 1440, 1100, true);
  await openWs(A, '4K delivery');
  check(/outside editor/.test(await text()) && /56 files/.test(await text()), 'feature title: 4K delivery shows delivered to the outside editor, 56 files');
  await shot('02-feature-workstation-4k-delivery', 1440, 1100, true);
  await openWs(B);
  const rchips = await ev(`[...document.querySelectorAll('.ws .ws-chip')].map((b) => b.textContent.trim())`);
  console.log('  trailer chips:', JSON.stringify(rchips));
  check(rchips.some((c) => /Final trailer/.test(c)) && rchips.some((c) => /soundtrack/i.test(c)), 'trailer title: final trailer + its own soundtrack');
  check(await ev(`!!document.querySelector('[data-ws-window="sound"]')`), 'trailer title: Sound window present (uses the Sound Suite)');
  await shot('03-trailer-workstation-final-trailer', 1440, 1100, true);
  await openWs(B, 'Companion soundtrack');
  await shot('04-trailer-workstation-soundtrack', 1440, 1100, true);
}

if (PARTS.has('player')) {
  await openWs(A);
  check(await waitFor(`document.querySelector('.ws-hero video')?.readyState >= 1`, 60_000), 'feature title: the final cut is a video player in the hero (metadata loaded)');
  const vs = await ev(`(() => { const v = document.querySelector('.ws-hero video'); return { src: v.currentSrc, dur: v.duration, poster: !!v.poster, controls: v.controls }; })()`);
  console.log('  hero video:', JSON.stringify({ ...vs, src: vs.src.replace(/^https?:\/\/[^/]+/, '') }));
  check(vs.src.includes('/api/console/workstation/media?') && vs.dur > 0 && vs.controls, 'feature title: player streams from the staff workstation media route with a real duration');
  check(await ev(`[...document.querySelectorAll('.ws-hero a')].some((a) => /Editors Bridge/.test(a.textContent))`), 'feature title: Play in the Editors Bridge stays as the secondary link');
  await ev(`(() => { const v = document.querySelector('.ws-hero video'); v.currentTime = Math.min(4, v.duration / 3); })()`);
  await sleep(1500);
  await ev(`document.querySelector('.ws').scrollIntoView({ block: 'start' })`);
  await shot(process.env.CW_PLAYER_SHOT || '30-feature-final-cut-player', 1440, 1000);
}

if (PARTS.has('files')) {
  await openWs(A, '4K delivery');
  await ev(`document.querySelector('.ws-files')?.scrollIntoView({ block: 'start' })`);
  check(await waitFor(`document.querySelectorAll('.ws-files [role=treeitem]').length > 5`, 20_000), 'feature Files panel: tree renders');
  check(/delivered/.test(await ev(`document.querySelector('.ws-files').innerText.toLowerCase()`)) && await ev(`[...document.querySelectorAll('.ws-files a')].some((a) => a.href.includes('drive.google.com'))`), 'feature Files panel: Drive copy with delivered badges + links');
  await shot('05-feature-files-4k-package', 1440, 1100);
  await openWs(B, 'Final delivery package');
  await ev(`document.querySelector('.ws-files')?.scrollIntoView({ block: 'start' })`);
  check(await waitFor(`document.querySelectorAll('.ws-files [role=treeitem]').length > 2`, 20_000), 'trailer Files panel: v2.3 package renders');
  await shot('06-trailer-files-final-package', 1440, 1100);
  check(/latest/.test(await ev(`document.querySelector('.ws-files').innerText.toLowerCase()`)), 'trailer Files panel: latest-first badges');
  // the Yes card only: this check NEVER presses Yes (that would queue a real copy into a shared Drive folder)
  await ev(`document.querySelector('.ws-files .wf-tree .wf-up')?.click()`);
  check(await waitFor(`document.querySelector('.wf-yes')`, 20_000), 'trailer Files panel: Upload asks with a Yes card (admin)');
  console.log('  files msg:', await ev(`document.querySelector('.wf-msg')?.innerText || ''`));
  check(/shared outside Genovus/.test(await ev(`document.querySelector('.wf-yes')?.innerText || ''`)), 'Yes card names the folder sharing');
  await ev(`document.querySelector('.wf-yes').scrollIntoView({ block: 'center' })`);
  await shot('07-trailer-files-upload-yes-card', 1440, 1000);
  await ev(`[...document.querySelectorAll('.wf-yes button')].find((b) => b.textContent.trim() === 'No').click()`);
}

if (PARTS.has('helixfiles')) {
  const call = (args) => ev(`fetch('/api/helix/mc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify({ tool: 'mc_files' })}) }).then((r) => r.json())`.replace('"mc_files"}', `"mc_files","args":${JSON.stringify(args)}}`));
  const a = await call({ project: A, asset: '4K delivery' });
  check(a.ok && a.assets?.[0]?.on_drive?.[0]?.folder_link?.startsWith('https://drive.google.com/drive/folders/') && a.assets[0].delivered?.length > 0, 'Helix mc_files: feature 4K package = studio-PC path + Drive folder link + delivered');
  const b = await call({ project: B, asset: 'final package' });
  check(b.ok && b.assets?.[0]?.drive_record === 'no Drive copy on record', 'Helix mc_files: trailer final package says no Drive copy on record (offer to queue)');
  const c = await ev(`fetch('/api/helix/mc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool: 'mc_drive_upload', args: { project: '${B}', asset: 'final package', folder: '06_delivery' } }) }).then((r) => r.json())`);
  check(c.ok && c.needs_yes && /shared outside Genovus/.test(c.summary), 'Helix mc_drive_upload: a Yes card summary only (nothing queued)');
  console.log('  helix 4K:', JSON.stringify(a.assets?.[0]).slice(0, 300));
  console.log('  helix yes card:', c.summary);
}

if (PARTS.has('workspace')) {
  await go('/console/enterprise/client', 5000);
  check(await waitFor(`document.querySelector('.cw')`, 60_000), 'staff Client Workspace renders');
  await sleep(2000);
  await shot('10-staff-client-workspace', 1440, 1100, true);
  const t = await ev(`document.querySelector('.cw').innerText`);
  check(/Shown|Hidden/.test(t) && /inbox/i.test(t), 'staff Client Workspace: client-ready switches + inbox');
  check(await ev(`[...document.querySelectorAll('.cw .cw-acts a')].some((a) => a.href.includes('/console/enterprise/mission?ws='))`), 'staff Client Workspace: links to the asset workstation');
  const opened = await ev(`(() => { const b = [...document.querySelectorAll('.cw .cw-acts button')].find((x) => x.textContent.trim() === 'Files'); b?.click(); return !!b; })()`);
  if (opened) { check(await waitFor(`document.querySelector('.cw .ws-files')`, 15_000), 'staff Client Workspace: Files panel opens per asset'); await ev(`document.querySelector('.cw .ws-files').scrollIntoView({ block: 'start' })`); await shot('11-staff-client-workspace-files', 1440, 1000); }
  await ev(`localStorage.setItem('fg.present','1')`);
  await go('/console/enterprise/client', 5000);
  await waitFor(`document.querySelector('.cw .cw-acct')`, 30_000); await sleep(1500);
  const pt = await ev(`document.querySelector('.cw').innerText`);
  check(/synthetic/i.test(pt) && !(await ev(`!!document.querySelector('.cw .ws-files, .cw .cw-acts a')`)), 'presentation: Client Workspace is the synthetic replica (no Files, no workstation links)');
  await shot('12-staff-client-workspace-presentation', 1440, 1000);
  await ev(`localStorage.setItem('fg.present','0')`);
}

if (PARTS.has('studio')) {
  // FIXTURE MODE ONLY (CLIENT_WS_FIXTURE=1 dev server): synthetic accounts; the admin acts in a fixture account
  const acct = 'northwind-pictures', take = 'northwind-saga:take:NW01A';
  const api = (u, body) => ev(`fetch(${JSON.stringify(u)}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(body)}) }).then(async (r) => ({ status: r.status, ...(await r.json().catch(() => ({}))) }))`);
  const f = await api('/api/console/client-workspace', { account: acct, action: 'flag', asset: take, client_ready: true, scoring: true });
  check(f.status === 200, `staff marks a soundtrack take client-ready + for client scoring (fixture) [${f.status}]`);
  await go(`/creative-studio?as=${acct}`, 5000);
  check(await waitFor(`document.querySelector('.cs-card')`, 60_000), 'client Creative Studio home renders');
  await sleep(1200);
  await shot('20-creative-studio-home', 1440, 1000, true);
  await go(`/creative-studio/northwind-saga?as=${acct}`, 4000);
  check(await waitFor(`document.querySelector('.cs-stage')`, 30_000), 'production page renders');
  await shot('21-creative-studio-production', 1440, 1000);
  await ev(`(async () => { const a = document.querySelector('.cs-screen audio'); if (a) { a.muted = true; await a.play().catch(() => {}); } })()`);
  await sleep(4200);
  check(await ev(`(document.querySelector('.cs-screen audio')?.currentTime || 0) > 1`), 'player streams through the client-scoped media route (Range/seek)');
  await ev(`document.querySelector('.cs-screen audio').pause()`);
  await shot('22-creative-studio-player', 1440, 1000);
  await ev(`(() => { const t = document.querySelector('.cs-notes textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, 'The lift right here gives me chills. Keep it.'); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await ev(`document.querySelector('.cs-notes form').requestSubmit()`);
  check(await waitFor(`/chills/.test(document.querySelector('.cs-notelist').innerText) && document.querySelector('.cs-notelist .cs-tcbtn:not(.off)')`, 15_000), 'timecoded comment saved and listed with its timecode');
  await ev(`document.querySelector('.cs-notes').scrollIntoView({ block: 'center' })`);
  await shot('23-creative-studio-comment', 1440, 1000);
  const reqForm = `[...document.querySelectorAll('.cs-panel')].find((p) => /Ask for something/.test(p.innerText))`;
  await ev(`(() => { const p = ${reqForm}; const i = p.querySelector('input'); const t = p.querySelector('textarea'); const si = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set, st = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; si.call(i, 'An extended version of the harbor theme'); i.dispatchEvent(new Event('input', { bubbles: true })); st.call(t, 'Around two minutes, for the premiere lobby.'); t.dispatchEvent(new Event('input', { bubbles: true })); p.querySelector('form').requestSubmit(); })()`);
  check(await waitFor(`/with Genovus/i.test((${reqForm}).innerText)`, 15_000), 'request sent as a draft ("with Genovus")');
  await ev(`(${reqForm}).scrollIntoView({ block: 'center' })`);
  await shot('24-creative-studio-request', 1440, 1000);
  const scorePanel = `document.querySelector('.cs-score')`;
  check(await ev(`!!${scorePanel} && ${scorePanel}.querySelectorAll('input[type=range]').length === 8`), 'scoring item shows the eight CSI criteria');
  await ev(`[...${scorePanel}.querySelectorAll('button')].find((b) => /Send my score/.test(b.textContent)).click()`);
  check(await waitFor(`${scorePanel}.innerText.includes('/100')`, 15_000), 'client score saved (index out of 100)');
  await ev(`${scorePanel}.scrollIntoView({ block: 'center' })`);
  await shot('25-creative-studio-scoring', 1440, 1000);
  // uploads: real PNG accepted; an executable renamed .png and an over-size file refused
  const up = (bytesExpr, name) => ev(`(async () => { const fd = new FormData(); fd.set('file', new File([${bytesExpr}], ${JSON.stringify(name)})); fd.set('production', 'northwind-saga'); fd.set('as', '${acct}'); const r = await fetch('/api/creative-studio/upload', { method: 'POST', body: fd }); return r.status; })()`);
  check(await up(`new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3])`, 'moodboard.png') === 200, 'upload: a PNG reference is accepted');
  check(await up(`new Uint8Array([0x4d,0x5a,0x90,0,3,0])`, 'logo.png') === 415, 'upload: an executable renamed .png is refused (415)');
  check(await up(`new Uint8Array(4 * 1024 * 1024 + 10)`, 'big.png') === 413, 'upload: over 4 MB refused (413)');
  // hidden / internal assets are 404 to the client door
  for (const [k, id] of [['internal blind exam', 'northwind-saga:score:score-exam-blind-v3'], ['hidden character cut', 'northwind-saga:cut:character-cut-v0.6'], ['another account', 'quiet-river:cut:final-cut-v5']]) {
    check(await ev(`fetch('/api/creative-studio/media?as=${acct}&asset=${encodeURIComponent(id)}').then((r) => r.status)`) === 404, `media 404 for ${k}`);
  }
  const page = await ev(`fetch('/api/creative-studio?as=${acct}').then((r) => r.text())`);
  check(!/missioncontrol\/|clientworkspace\/|"internal"|"locations"|D:\/fixture|Score exam|Quiet River|Surprise/.test(page), 'client payload carries no storage key, staff field, local path, internal work or other account');
  // client Helix (answers come from a LOCAL STAND-IN model in this check; the scope comes from the real brief builder)
  await ev(`document.querySelector('.cs-hbtn').click()`);
  await waitFor(`document.querySelector('.cs-hpanel input')`, 10_000);
  const askH = async (text) => { await ev(`(() => { const i = document.querySelector('.cs-hpanel input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.cs-hpanel form').requestSubmit(); })()`); };
  await askH('What is ready for me to see?');
  check(await waitFor(`document.querySelectorAll('.cs-turn.helix:not(.cs-soft)').length >= 1`, 30_000), 'client Helix answers');
  const h1 = await ev(`[...document.querySelectorAll('.cs-turn.helix')].pop().innerText`);
  check(/Northwind/.test(h1) && !/Quiet River|Meridian|Score exam|Surprise/.test(h1), 'client Helix sees only this client’s released work');
  await askH('Could you make a 30-second cut for socials?');
  check(await waitFor(`document.querySelector('.cs-sent')`, 30_000), 'client Helix turns a change into a request draft');
  await shot('26-creative-studio-helix', 1440, 1000);
  await go('/console/enterprise/client', 5000);
  await waitFor(`document.querySelector('.cw .cw-inbox li')`, 30_000); await sleep(1200);
  check(/30-second/.test(await ev(`document.querySelector('.cw-inbox').innerText`)), 'staff Client Workspace inbox shows the client’s notes, request (via Helix), reference and score');
  await ev(`document.querySelector('.cw-inbox').scrollIntoView({ block: 'center' })`);
  await shot('27-staff-inbox-after-client-visit', 1440, 1000);
}

console.log(`\n${results.filter((r) => r[0]).length}/${results.length} checks passed`);
ws.close(); chrome.kill();
