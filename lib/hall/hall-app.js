// Genovus Data Center Hall: the interactive layer for the staff Data Center's Hall tab. Map + Walk views of one 3D
// room, a project lens, rack / project / scope cards, and "Ask the Data Center" answering from the published summary
// merged with the live project registry. mountHallApp(root, data, { project, mode, onProject }) -> { setLens, setMode, dispose }
import { createHall } from './hall3.js';

export function mountHallApp(root, D, opts = {}) {
const $ = (s) => root.querySelector(s);
const usd = (n, dp = 2) => (n == null ? '–' : `$${Number(n).toFixed(dp)}`);
const pct = (r) => (r == null ? '–' : `${Math.round(r * 100)}%`);
const sec = (s) => (!s ? '–' : s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s)} s`);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const STATUS = { active: 'live', intake: 'intake', paused: 'paused' };

const cat = D.catalog, gpuSpec = Object.fromEntries(cat.gpus.map((g) => [g.class, g]));
let NODES = opts.nodes ?? null, cardNode = null;
const hall = createHall($('.hall-canvas'), { nodes: NODES, onPick: (m) => (m ? showRack(m.id) : closeCard()) });
const RACKS = hall.racks(), rackById = Object.fromEntries(RACKS.map((r) => [r.id, r]));

// LED activity follows real usage: classes used in the last two days run hot, the rest idle on call
const latest = D.sessions[0]?.date ?? '';
const recent = new Set(D.sessions.filter((s) => s.date >= latest.slice(0, 8) + String(Math.max(1, +latest.slice(8) - 1)).padStart(2, '0')).map((s) => s.gpu));
hall.setBusy((r) => (r.expansion ? 0 : r.role === 'vault' ? 0.7 : r.gpu && recent.has(r.gpu) ? 0.85 : r.role === 'network' ? 0.6 : 0.25));

// ---------- which racks a project or scope touches
function racksForProject(p) {
  // measured classes first; a project with no sessions yet lights where its starter recipes will run
  const classes = p.gpu_classes.length ? p.gpu_classes : [...new Set(D.recipes.filter((r) => p.recipes.includes(r.id) && r.gpu).map((r) => r.gpu))];
  const ids = RACKS.filter((r) => r.gpu && classes.includes(r.gpu) && r.role !== 'legacy').map((r) => r.id);
  if (p.gpu_classes.includes('H100')) ids.push('B03');
  if (p.sessions) ids.push('A09', 'A10', 'A11', 'A12');
  if (p.slug === 'digital-actor') ids.push('B09');
  if (p.recipes.includes('R-GATE-CONT') || p.slug === 'mesiah-zion') ids.push('B04');
  if ((p.deliveries || []).length) ids.push('B05', 'B06', 'B07');
  return [...new Set(ids)];
}
function racksForScope(sc) {
  const ids = RACKS.filter((r) => r.gpu && sc.equipment.some((e) => e.gpu === r.gpu) && r.role === 'gpu').map((r) => r.id);
  ids.push('A09', 'A10', 'A11', 'A12');
  if (sc.expansions.length) ids.push('B10', 'B11', 'B12');
  return [...new Set(ids)];
}

// ---------- header: KPIs, view toggle, project lens
const g = D.global;
if ($('#kpis')) $('#kpis').innerHTML = [
  ['CACS', g.cacs == null ? 'n/a' : `${usd(g.cacs)}/s`, 'all-in ÷ approved s'],
  ['GPU spend', usd(g.gpu_usd, 0), `${g.sessions} sessions`],
  ['Keep rate', pct(g.keep_rate), `${g.judged} judged takes`],
  ['Recipes', `${g.recipes.production ?? 0}+${g.recipes.candidate ?? 0}`, 'production + candidate'],
  ['Standing', `${usd(g.standing_usd_month, 0)}/mo`, 'vault only; GPUs bill per second'],
].map(([k, v, h]) => `<div class="kpi"><small>${k}</small><b>${v}</b><i>${h}</i></div>`).join('');
if ($('#stamp')) $('#stamp').textContent = `data ${D.generated_at} · ${D.projects.length} projects · ${D.recipes.length} recipes · ${D.scopes.length} scopes`;

const lens = $('#lens');
const order = { active: 0, intake: 1, paused: 2, done: 3, archived: 4 };
if (lens) lens.innerHTML = `<button class="lens on" data-p=""><i class="dot active"></i>All projects<small>${D.projects.length} · whole floor</small></button>` + [...D.projects].sort((a, b) => (order[a.status] ?? 5) - (order[b.status] ?? 5)).map((p) => {
  const used = p.budget_cap_usd ? Math.min(1, (p.budget_used || 0)) : null;
  return `<button class="lens" data-p="${p.slug}"><i class="dot ${p.status}"></i>${esc(p.title.replace(/ \(title TBD\)/, ''))}<small>${STATUS[p.status] ?? p.status} · ${usd(p.total_usd, 0)}${p.cacs != null ? ` · ${usd(p.cacs)}/s` : ''}</small>${used != null ? `<span class="bar"><i style="width:${Math.round(used * 100)}%"></i></span>` : ''}</button>`;
}).join('');
lens?.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; setLens(b.dataset.p, true); });
function setLens(slug, fromUser = false) {
  lens?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.p === slug));
  if (fromUser) opts.onProject?.(slug || null);
  if (!slug) { hall.highlight([]); closeCard(); return; }
  const p = D.projects.find((x) => x.slug === slug); if (!p) { hall.highlight([]); return; }
  hall.highlight(racksForProject(p), 0xffa31a); showProject(p);
}
root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
function setMode(m) { hall.setMode(m); root.classList.toggle('walk', m === 'walk'); root.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m)); }
$('#exp').addEventListener('click', (e) => { const on = e.target.dataset.on !== '1'; e.target.dataset.on = on ? '1' : '0'; hall.setExpansion(on); e.target.textContent = `Expansion bay: ${on ? 'on' : 'off'}`; });

// ---------- cards
const card = $('#card');
function open(html) { card.innerHTML = `<button class="x" aria-label="Close" id="cardx">×</button>` + html; card.hidden = false; $('#cardx').onclick = closeCard; wire(); }
function closeCard() { card.hidden = true; cardNode = null; }
function wire() {
  card.querySelectorAll('[data-rack]').forEach((a) => (a.onclick = () => showRack(a.dataset.rack)));
  card.querySelectorAll('[data-project]').forEach((a) => (a.onclick = () => setLens(a.dataset.project, true)));
  card.querySelectorAll('[data-scope]').forEach((a) => (a.onclick = () => showScope(+a.dataset.scope)));
}
const kv = (rows) => `<dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
const projLink = (slug) => { const p = D.projects.find((x) => x.slug === slug); return `<a data-project="${slug}">${esc(p ? p.title : slug)}</a>`; };

// ---------- Studio Edge: the two real machines (same facts and states as the Console's Machines panel)
const NODE_ID = { N01: 'node:lenovo-genesisarch', N02: 'node:desktop-sovi' };
const NODE_JOBS = { console: 'echo, diag.cpu · publishes the Console every 10 min', compute: 'echo, diag.cpu, diag.gpu · claims GPU work from the shared task list' };
const ago = (iso) => { if (!iso) return '–'; const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`; };
function showNode(id) {
  const r = rackById[id], n = (NODES?.nodes ?? []).find((x) => x.id === NODE_ID[id]), s = n?.status || {};
  hall.select(id);
  const state = !n ? 'not joined yet' : n.health === 'late' ? 'late · a heartbeat was missed' : n.online ? (s.busyTask ? `online · running ${esc(s.busyKind ?? 'a task')}` : 'online · idle') : 'offline';
  let body = `<p class="verdict ${n?.online ? 'fit' : 'grow'}">${state}</p>`;
  if (n) {
    body += kv([['Heartbeat', `last ${ago(n.lastBeat)} (${n.beatS ? `every ${n.beatS} s: late after ${Math.round(n.beatS * 1.5)} s, offline after ${n.beatS * 3} s` : 'old client: online = within 12 min'})`], ['GPU', n.gpu ? `${esc(n.gpu.name)} · ${Math.round(n.gpu.vramMb / 1024)} GB` : 'none'],
      ['GPU load', s.gpuUtilPct != null ? `${s.gpuUtilPct}%${s.vramUsedMb != null ? ` · ${(s.vramUsedMb / 1024).toFixed(1)} GB VRAM in use` : ''}` : '–'], ['GPU temp', s.gpuTempC != null ? `${s.gpuTempC} °C` : '–'],
      ['Disk free', s.diskFreeGb != null ? `${s.diskFreeGb} GB${s.diskFreeGb < 25 ? ' · low' : ''}` : '–'], ['RAM free', s.ramFreeMb != null ? `${(s.ramFreeMb / 1024).toFixed(1)} GB` : '–'], ['Uptime', s.uptimeH != null ? `${Math.round(s.uptimeH)} h` : '–'],
      ['Role', `${esc(n.role)} · ${NODE_JOBS[n.role] ?? ''}`]]);
  } else body += `<p class="soft">This machine has not sent a heartbeat yet. It lights up here and in the Console's Machines panel when it joins the shared task list.</p>`;
  body += `<p class="soft">${NODES ? `${NODES.open ? `${NODES.open} machine task${NODES.open === 1 ? '' : 's'} open` : 'No machine tasks open'} · ${NODES.source === 'live' ? 'live, read' : 'snapshot'} ${ago(NODES.observedAt)}${NODES.stale ? ' (the last read failed; showing the last good one)' : ''}` : 'Live status is hidden in this view.'}</p>`;
  body += `<p class="soft">Cabled to <a data-rack="A09">A09 · core network</a>; the pulse on the uplink runs while its heartbeat is current.</p>`;
  open(`<span class="eyebrow">Studio Edge · ${id}</span><h3>${esc(r.label)}</h3>${body}`); cardNode = id;
}
function setNodes(n) { NODES = n ?? null; hall.setNodes(NODES); if (cardNode && !card.hidden) showNode(cardNode); }

function showRack(id) {
  const r = rackById[id]; if (r.role === 'node') return showNode(id);
  hall.select(id); cardNode = null; let body = '';
  if (r.role === 'gpu' || r.role === 'legacy' || ((r.role === 'qc' || r.role === 'review' || r.role === 'rnd') && r.gpu)) {
    const s = gpuSpec[r.gpu] || {}, u = D.gpu_usage[r.gpu] || { sessions: 0, hours: 0, usd: 0, projects: {} };
    const rec = D.recipes.filter((x) => x.gpu === r.gpu);
    body += kv([['GPU', `${esc(r.gpu)} · ${s.vram_gb ?? '–'} GB`], ['Rate', `${usd(s.usd_hr)}/hr, billed per second while a pod runs`],
      ['Class', s.high_perf ? `high-performance · ${cat.limits.concurrent_high_perf_gpus} at once on our plan` : `standard · up to ${cat.limits.concurrent_other_gpus_assumed} at once`],
      ['Speed', `${s.speed_vs_h100 ?? '–'}× H100${s.measured ? '' : ' (assumed until benchmarked)'}`], ['Role', esc(s.role ?? r.label)]]);
    body += `<h4>Usage to date</h4>` + kv([['Sessions', u.sessions], ['GPU-hours', u.hours], ['Spend', usd(u.usd)]]);
    body += Object.keys(u.projects).length ? `<ul class="list">${Object.entries(u.projects).map(([k, v]) => `<li>${projLink(k)} <span>${v.sessions} sessions · ${usd(v.usd)}</span></li>`).join('')}</ul>` : `<p class="soft">No sessions on this class yet.</p>`;
    if (rec.length) body += `<h4>Recipes that run here</h4><ul class="list">${rec.map((x) => `<li><code>${x.id}</code> ${esc(x.name)} <span>${x.status}${x.stats.keep_rate != null ? ` · keep ${pct(x.stats.keep_rate)}` : ''}</span></li>`).join('')}</ul>`;
    if (r.role === 'legacy') body += `<p class="note">Lesson behind this rack: a pod sat idle about 7 hours here on 2026-11-26 ($36.69). The watchdog now stops idle pods after 10 minutes.</p>`;
  } else if (r.role === 'vault' || r.role === 'archive') {
    const v = cat.storage.vault, stacks = Object.entries(cat.model_stacks_gb);
    body += kv([['Volume', `${v.id} · ${v.dc}`], ['Size', `${v.size_gb} GB · ~${v.used_gb_est} GB used`], ['Ceiling', `${Math.round(v.ceiling_pct * 100)}% (resize quoted before passing it)`], ['Standing', `${usd(g.standing_usd_month, 0)}/mo`]]);
    body += `<div class="meter"><i style="width:${Math.round((100 * v.used_gb_est) / v.size_gb)}%"></i><b style="left:${v.ceiling_pct * 100}%"></b></div>`;
    body += r.role === 'vault' ? `<h4>Model stacks</h4><ul class="list">${stacks.map(([k, gb]) => `<li><code>${k}</code> <span>${gb} GB</span></li>`).join('')}</ul>` : `<p class="soft">Approved finals live here; the local PC keeps finals only. Deliveries: ${D.projects.flatMap((p) => (p.deliveries || []).map((d) => `${esc(p.title)} ${esc(d.piece)} ${esc(d.version)}`)).join(', ') || 'none yet'}.</p>`;
  } else if (r.role === 'network') {
    body += `<p>The GPU bridge lives here: it boots pods on the vault, arms the 10-minute idle watchdog, and writes every session to the ledger tagged with its project.</p>` +
      `<h4>Latest sessions</h4><ul class="list">${D.sessions.slice(0, 6).map((s) => `<li>${s.date} · ${esc(s.gpu)} <span>${projLink(s.project)} · ${s.hours} h · ${usd(s.usd)}</span></li>`).join('')}</ul>`;
  } else if (r.role === 'qc') {
    const q = D.recipes.find((x) => x.id === 'R-GATE-CONT'); body += `<p>${esc(q?.name)} v${q?.version}: ${esc(q?.settings)}. No delivery reaches Sovi or a client without it.</p>`;
  } else if (r.role === 'rnd') {
    body += `<p>The 30-day Digital Actor Engine build. Candidates under benchmark:</p><ul class="list">${D.recipes.filter((x) => x.status === 'candidate').map((x) => `<li><code>${x.id}</code> ${esc(x.name)}</li>`).join('')}</ul><p>${projLink('digital-actor')}</p>`;
  } else if (r.expansion) {
    const trig = D.scopes.map((s, i) => [s, i]).filter(([s]) => s.expansions.length);
    body += `<p>Reserved positions, powered and cabled, waiting for the first scope that outgrows the room.</p><h4>Growth path</h4><ul class="list">${cat.expansion.map((x) => `<li><b>${x.id}</b> ${esc(x.what)} <span>when ${esc(x.trigger)}${x.standing_usd_month != null ? ` · ${usd(x.standing_usd_month, 0)}/mo` : x.standing_usd_month_per_100gb ? ` · ${usd(x.standing_usd_month_per_100gb, 0)}/mo per 100 GB` : ''}</span></li>`).join('')}</ul>`;
    body += trig.length ? `<h4>Scopes that trigger growth</h4><ul class="list">${trig.map(([s, i]) => `<li><a data-scope="${i}">${esc(s.title)}</a> <span>${s.expansions.map((x) => x.id).join(', ')}</span></li>`).join('')}</ul>` : '';
  }
  open(`<span class="eyebrow">Rack ${r.id}</span><h3>${esc(r.label)}</h3>${body}`);
}

function showProject(p) {
  const tiles = [['CACS', p.cacs == null ? 'n/a' : `${usd(p.cacs)}/s`], ['All-in spend', usd(p.total_usd)], ['Approved', sec(p.approved_s)], ['Keep · 1st pass', `${pct(p.keep_rate)} · ${pct(p.first_pass_yield)}`]];
  let body = `<div class="tiles">${tiles.map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>`;
  if (p.budget_cap_usd) body += `<p class="soft">Budget ${pct(p.budget_used)} of ${usd(p.budget_cap_usd, 0)} used.</p><div class="meter"><i style="width:${Math.min(100, Math.round((p.budget_used || 0) * 100))}%"></i></div>`;
  body += kv([['Status', `${STATUS[p.status] ?? p.status} · started ${p.started ?? 'not yet'}`], ['GPU', `${p.sessions} sessions · ${p.gpu_hours} h · ${usd(p.gpu_usd)}`], ['Paid APIs', usd(p.other_usd)], ['Classes', p.gpu_classes.join(', ') || '–']]);
  if ((p.deliveries || []).length) body += `<h4>Approved pieces</h4><ul class="list">${p.deliveries.map((d) => `<li>${esc(d.piece)} ${esc(d.version)} <span>${sec(d.approved_s)} · ${d.date}</span></li>`).join('')}</ul>`;
  if (p.scorecards.length) body += `<h4>Director Mastery</h4><ul class="list">${p.scorecards.map((c) => `<li>${esc(c.piece)} ${esc(c.version)} <span>${c.score == null ? 'hold · not scored' : `DMI ${Math.round(c.score)}`} · ${c.verified_weight ?? 0}% verified</span></li>`).join('')}</ul>`;
  if (p.recipes.length) body += `<h4>Recipes used</h4><p>${p.recipes.map((r) => `<code>${r}</code>`).join(' ')}</p>`;
  if (p.scopes.length) body += `<h4>Scopes</h4><ul class="list">${p.scopes.map((i) => `<li><a data-scope="${i}">${esc(D.scopes[i].title)}</a> <span>${esc(D.scopes[i].verdict)}</span></li>`).join('')}</ul>`;
  if (!p.sessions && !p.scopes.length) body += `<p class="note">No builds yet. Write its scope to see the equipment, price and any expansion it needs.</p>`;
  body += `<p class="soft">Lit racks: ${racksForProject(p).map((id) => `<a data-rack="${id}">${id}</a>`).join(' ') || 'none yet'}</p>`;
  open(`<span class="eyebrow">Project · ${esc(p.kind)}</span><h3>${esc(p.title)}</h3>${body}`);
}

function showScope(i) {
  const s = D.scopes[i]; hall.highlight(racksForScope(s), s.expansions.length ? 0xff5a20 : 0x3dd691);
  let body = `<p class="verdict ${s.expansions.length ? 'grow' : 'fit'}">${esc(s.verdict)}</p>`;
  body += `<div class="tiles"><div><small>GPU cost</small><b>${usd(s.cost.gpu_usd, 0)}–${usd(s.cost.gpu_usd_high, 0)}</b></div><div><small>Price × 1.5</small><b>${usd(s.cost.price_usd, 0)}–${usd(s.cost.price_usd_high, 0)}</b></div><div><small>CACS forecast</small><b>${usd(s.cost.cacs_forecast, 3)}/s</b></div><div><small>Vault after</small><b>${Math.round(s.storage.vault_after_gb)} / ${s.storage.vault_size_gb} GB</b></div></div>`;
  body += `<h4>Equipment</h4><ul class="list">${s.equipment.map((e) => `<li><b>${esc(e.gpu)}</b> ${e.gpu_hours.toFixed(1)} GPU-h <span>${usd(e.usd)} · ${e.concurrent_needed} of ${e.concurrent_available} at once · ~${e.work_days_on_one} work-days</span></li>`).join('')}</ul>`;
  body += `<h4>Work</h4><ul class="list">${s.work.slice(0, 6).map((w) => `<li><code>${w.recipe}</code> ${w.units} ${w.unit} <span>${w.gpu_hours.toFixed(2)} h · ${usd(w.usd)}</span></li>`).join('')}</ul>`;
  if (s.expansions.length) body += `<h4>Expansion it triggers</h4><ul class="list">${s.expansions.map((x) => `<li><b>${x.id}</b> ${esc(x.what)} <span>${x.standing_usd_month != null ? `${usd(x.standing_usd_month, 0)}/mo` : 'price on request'}</span></li>`).join('')}</ul>`;
  body += `<p class="note">${s.assumptions.length} assumptions still to benchmark before this is a firm quote.</p>`;
  open(`<span class="eyebrow">Scope · ${esc(s.pipeline)} · ${sec(s.runtime_s)} · ${s.deadline_days} days</span><h3>${esc(s.title)}</h3>${body}`);
}

// ---------- Ask the Data Center (rules over the published data; no model call)
const findProject = (q) => D.projects.find((p) => q.includes(p.slug.replace('-', ' ')) || q.includes(p.slug) || p.title.toLowerCase().split(/[^a-z0-9&]+/).filter((w) => w.length > 3 && !['title', 'normal', 'people', 'last'].includes(w)).some((w) => q.includes(w)) || (p.slug === 'clutch-doodle' && /clutch|doodle|normal people|trailer60/.test(q)));
const findGpu = (q) => cat.gpus.find((x) => q.includes(x.class.toLowerCase()) || q.includes(x.class.toLowerCase().replace('rtx ', '')));
function ask(raw) {
  const q = raw.toLowerCase().trim(); const p = findProject(q), gp = findGpu(q);
  if (/scope|quote|price|need|equipment|capacity/.test(q)) {
    const i = p ? D.scopes.findIndex((s) => s.project === p.slug) : D.scopes.findIndex((s) => /music|broadway/.test(q) ? s.project === 'broadway-musical' : /sundance|short|festival/.test(q) ? s.project === 'sundance-short' : true);
    if (i >= 0) { showScope(i); const s = D.scopes[i]; return `${s.title}: ${s.verdict.toLowerCase()}. GPU ${usd(s.cost.gpu_usd, 0)}–${usd(s.cost.gpu_usd_high, 0)}, price ${usd(s.cost.price_usd, 0)}–${usd(s.cost.price_usd_high, 0)}${s.expansions.length ? `; needs ${s.expansions.map((x) => x.id).join(', ')}` : ''}.`; }
    return p ? `${p.title} has no scope yet. Write one and run scope.py; it lands here with equipment, price and expansion.` : 'Name a project and I will show its scope.';
  }
  if (p) { setLens(p.slug, true); return `${p.title}: ${usd(p.total_usd)} all-in over ${p.sessions} GPU sessions${p.cacs != null ? `, CACS ${usd(p.cacs)}/s on ${sec(p.approved_s)} approved` : ', no approved seconds yet'}. Its racks are lit.`; }
  if (gp) { const r = RACKS.find((x) => x.gpu === gp.class && x.role !== 'legacy') || RACKS.find((x) => x.gpu === gp.class); if (r) { hall.highlight(RACKS.filter((x) => x.gpu === gp.class).map((x) => x.id), 0x6aa8ff); showRack(r.id); }
    const u = D.gpu_usage[gp.class]; return `${gp.class}: ${gp.vram_gb} GB at ${usd(gp.usd_hr)}/hr${u ? `; ${u.sessions} sessions, ${usd(u.usd)} so far` : '; not used yet'}.`; }
  if (/vault|storage|disk/.test(q)) { hall.highlight(['A10', 'A11', 'A12'], 0x6aa8ff); showRack('A10'); const v = cat.storage.vault; return `Vault ${v.id}: ~${v.used_gb_est} of ${v.size_gb} GB used; resize is quoted before it passes ${Math.round(v.ceiling_pct * 100)}%.`; }
  if (/expan|grow|scale/.test(q)) { hall.highlight(['B10', 'B11', 'B12'], 0xff5a20); showRack('B10'); return `Five growth steps are designed in, from a vault resize (+$7/mo per 100 GB) to a serverless farm. The bay shows which scopes trigger them.`; }
  if (/cacs|cost per|efficien/.test(q)) return `Studio CACS ${usd(g.cacs)}/s: ${usd(g.total_usd)} all-in over ${sec(g.approved_s)} approved. It improves every time a piece is approved and every time a recipe's keep rate rises.`;
  if (/recipe|best|which engine/.test(q)) { const best = D.recipes.filter((r) => r.stats.judged).sort((a, b) => (b.stats.keep_rate ?? 0) - (a.stats.keep_rate ?? 0))[0]; return `${D.recipes.filter((r) => r.status === 'production').length} production recipes. Best measured keep rate: ${best.id} (${best.name}) at ${pct(best.stats.keep_rate)} over ${best.stats.judged} judged takes.`; }
  if (/lesson|learn/.test(q)) return `${g.lessons} lessons. Latest: ${D.lessons[0].id}: ${D.lessons[0].rule}`;
  if (/machine|desktop|laptop|sovi|lenovo|5070|node|edge/.test(q)) { hall.highlight(['N01', 'N02'], 0xe8ecf2); showNode(/desktop|sovi|5070/.test(q) ? 'N02' : 'N01');
    const on = (NODES?.nodes ?? []).filter((x) => x.online).length; return NODES ? `Studio Edge: ${on} of 2 machines online.${(NODES.nodes ?? []).some((x) => x.id === NODE_ID.N02) ? '' : ' The desktop has not joined yet.'}` : 'Live machine status is hidden in this view.'; }
  if (/running|live|busy|now/.test(q)) return `No pods are running in this snapshot; GPUs bill only while working. Last session: ${D.sessions[0].date} on ${D.sessions[0].gpu} (${usd(D.sessions[0].usd)}).`;
  return 'Ask about a project (Mesiah & Zion, Clutch & Doodle, the Broadway musical), a GPU (H200, PRO 6000), the vault, expansion, recipes, CACS or a scope.';
}
const form = $('#ask');
form.addEventListener('submit', (e) => { e.preventDefault(); const v = $('#q').value; if (!v.trim()) return; $('#answer').textContent = ask(v); $('#answer').hidden = false; });
root.querySelectorAll('.suggest button').forEach((b) => b.addEventListener('click', () => { $('#q').value = b.textContent; form.requestSubmit(); }));

// start in the map so the whole floor reads at once, then apply the page's selection
setMode(opts.mode === 'walk' ? 'walk' : 'map');
if (opts.rack && rackById[opts.rack]) showRack(opts.rack);
else if (opts.scope != null && D.scopes[opts.scope]) showScope(opts.scope);
else if (opts.project) setLens(opts.project);
return { setLens: (slug) => setLens(slug, false), setMode, showRack, setNodes, dispose: () => hall.dispose() };
}
