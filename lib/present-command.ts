// Presentation visibility commands: one resolver for Helix (voice tool + typed dock) and the on-screen eye controls.
// Pure: (sets document, the productions a presentation can show, a command) -> the new document + one short reply.
// Replies are written for a room that is watching: they never name a production (the operator may be hiding it), and
// surprise deliverables are acknowledged only as "Hidden." / "Shown.". Showing an INTERNAL category needs confirm:true
// (the operator's spoken yes) because it puts costs, plumbing, the journal or Sovi notes on the shared screen.
import { ASSET_LABEL, FIELD_LABEL, INTERNAL_LABEL, WINDOW_LABEL, cleanName, newSet, type FieldGroup, type Internal, type PresentSet, type PresentSetsDoc, type WindowKey } from './present-sets.ts';

/** Who may run visibility commands (route, Helix tool, eye controls): staff admins, on their own sets only. */
export const canCommand = (v: { staff?: { role?: string } | null } | null | undefined) => v?.staff?.role === 'admin';

export type VisAction = 'hide' | 'show' | 'alias' | 'unalias' | 'switch_set' | 'reset';
export const VIS_ACTIONS: VisAction[] = ['hide', 'show', 'alias', 'unalias', 'switch_set', 'reset'];
export type VisCmd = { action: VisAction; target?: string; production?: string; set?: string; confirm?: boolean };
export type VisProd = { real: string; title: string; alias: string | null; assets: string[]; surprise: string[] };
export type VisResult = { ok: boolean; reply: string; doc?: PresentSetsDoc; needsConfirm?: boolean };

const norm = (s: string) => s.toLowerCase().replace(/[’']s\b/g, '').replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['the', 'a', 'an', 'of', 'for', 'show', 'hide', 'please', 'all', 'its', 'their', 'and', 'on', 'in', 'screen', 'production', 'project', 'set']);

const FIELD_RX: [FieldGroup, RegExp][] = [
  ['versions', /\bversions?\b( counts?)?|\bversion counts?\b/], ['next_gate', /\bnext gates?\b|\bgates?\b/],
  ['handoffs', /\bhand ?offs?\b|\bdepartment( stats?)?\b|\bdepartments\b/], ['milestones', /\bmilestones?\b/],
];
const INTERNAL_RX: [Internal | 'margins', RegExp][] = [
  ['margins', /\bmargins?\b/], ['costs', /\bcosts?\b|\bgpu (dollars|spend|minutes)\b|\bspend\b|\bdollars\b/],
  ['plumbing', /\border ids?\b|\bworkers?\b|\bplumbing\b/], ['journal', /\bjournal\b|\bdecisions\b|\basks\b/], ['bridge', /\bsovi\b|\bbridge\b/],
];
const WINDOW_RX: [WindowKey, RegExp][] = [['engineering', /\bengineering window\b/], ['sound', /\bsound window\b/], ['agents', /\bagents? window\b/], ['client', /\bclient window\b/]];
const ASSET_RX: [string, RegExp][] = [
  ['character-trailers', /\bcharacter (trailers?|cuts?)\b/], ['teaser', /\bteasers?\b/], ['socials', /\bsocials?( cuts?)?\b/],
  ['magazine', /\bmagazines?\b/], ['soundtrack', /\bsoundtracks?\b|\balbum\b|\bauditions?\b/], ['review-room', /\breview rooms?\b/],
  ['evidence', /\bevidence( package)?\b/], ['direction', /\bdirection\b/], ['trailer', /\btrailers?\b|\bcuts?\b/], ['other', /\bother work\b/],
];

/** Productions named in the words (title words, slug, alias). */
export function findProductions(prods: VisProd[], words: string): VisProd[] {
  const w = norm(words);
  if (!w) return [];
  const exact = prods.filter((p) => [p.title, p.real, p.alias ?? ''].some((x) => x && (norm(x) === w || w.includes(norm(x)))));
  if (exact.length) return exact;
  const toks = w.split(' ').filter((t) => t.length > 2 && !STOP.has(t) && !ASSET_RX.some(([, rx]) => rx.test(t)));
  if (!toks.length) return [];
  return prods.filter((p) => { const hay = norm(`${p.title} ${p.real} ${p.alias ?? ''}`).split(' '); return toks.some((t) => hay.includes(t)); });
}

function activeOrLive(doc: PresentSetsDoc): { doc: PresentSetsDoc; set: PresentSet } {
  const cur = doc.active ? doc.sets.find((s) => s.id === doc.active) : null;
  if (cur) return { doc, set: cur };
  let id = 'live', n = 1;
  while (doc.sets.some((s) => s.id === id)) id = `live-${++n}`;
  const set = newSet(id, n > 1 ? `Live ${n}` : 'Live');
  return { doc: { ...doc, active: id, sets: [...doc.sets, set] }, set };
}
const put = (doc: PresentSetsDoc, set: PresentSet, now: string): PresentSetsDoc => ({ ...doc, sets: doc.sets.map((s) => (s.id === set.id ? { ...set, updated_at: now } : s)) });
const toggle = <T>(xs: T[], x: T, on: boolean) => (on ? (xs.includes(x) ? xs : [...xs, x]) : xs.filter((y) => y !== x));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function runVisibility(doc0: PresentSetsDoc, prods: VisProd[], cmd: VisCmd, now = new Date().toISOString()): VisResult {
  const action = cmd.action;
  if (!VIS_ACTIONS.includes(action)) return { ok: false, reply: 'I can hide, show, alias, unalias, switch sets or reset.' };
  if (action === 'switch_set') {
    const w = norm(cmd.set ?? cmd.target ?? '');
    const hits = doc0.sets.filter((s) => norm(s.name) === w || s.id === w);
    const loose = hits.length ? hits : doc0.sets.filter((s) => w && (norm(s.name).includes(w) || w.split(' ').filter((t) => t.length > 2).every((t) => norm(s.name).includes(t))));
    if (loose.length !== 1) return { ok: false, reply: loose.length ? 'More than one set matches; say its full name.' : 'No saved set by that name.' };
    return { ok: true, reply: 'Set switched.', doc: { ...doc0, active: loose[0].id } };
  }
  const { doc, set } = activeOrLive(doc0);
  if (action === 'reset') return { ok: true, reply: 'Everything is shown again; internal details stay hidden.', doc: put(doc, { ...set, hide: { productions: [], assets: {}, fields: [], windows: [] }, internal: [] }, now) };

  const text = norm(`${cmd.target ?? ''}`);
  const prodWords = cmd.production ? findProductions(prods, cmd.production) : [];
  if (cmd.production && prodWords.length !== 1) return { ok: false, reply: prodWords.length ? 'More than one production matches; say its full name.' : 'I don’t see that production.' };
  const on = action === 'show';

  if (action === 'alias' || action === 'unalias') {
    const ps = prodWords.length ? prodWords : findProductions(prods, text);
    if (ps.length !== 1) return { ok: false, reply: ps.length ? 'More than one production matches; say its full name.' : 'Which production?' };
    if (!ps[0].alias) return { ok: false, reply: 'That production has no alias; it is a Genovus original.' };
    return { ok: true, reply: action === 'alias' ? 'Now shown under its alias.' : 'Now shown under its real name.', doc: put(doc, { ...set, alias: toggle(set.alias, ps[0].real, action === 'alias') }, now) };
  }
  if (!text && !prodWords.length) return { ok: false, reply: 'What should I hide or show?' };

  const internalKey = /^internal ?/.test(text) ? (text.replace(/^internal ?/, '') as Internal) : INTERNAL_RX.find(([, rx]) => rx.test(text))?.[0];
  if (internalKey) {
    if (internalKey === 'margins') return { ok: false, reply: 'There is no margin record to show or hide.' };
    const k = internalKey as Internal;
    if (!INTERNAL_LABEL[k]) return { ok: false, reply: 'I don’t know that internal category.' };
    if (on && !cmd.confirm) return { ok: false, needsConfirm: true, reply: `That puts ${INTERNAL_LABEL[k].toLowerCase()} on the shared screen. Say yes to confirm.` };
    return { ok: true, reply: `${INTERNAL_LABEL[k].replace(/ \(.*\)$/, '')} ${on ? 'shown' : 'hidden'}.`, doc: put(doc, { ...set, internal: toggle(set.internal, k, on) }, now) };
  }
  const field = FIELD_RX.find(([, rx]) => rx.test(text))?.[0];
  const asset = ASSET_RX.find(([, rx]) => rx.test(text))?.[0];
  const win = WINDOW_RX.find(([, rx]) => rx.test(text))?.[0];
  if (win) return { ok: true, reply: `${WINDOW_LABEL[win]} ${on ? 'shown' : 'hidden'}.`, doc: put(doc, { ...set, hide: { ...set.hide, windows: toggle(set.hide.windows, win, !on) } }, now) };
  if (field && !asset) return { ok: true, reply: `${FIELD_LABEL[field]} ${on ? 'shown' : 'hidden'}.`, doc: put(doc, { ...set, hide: { ...set.hide, fields: toggle(set.hide.fields, field, !on) } }, now) };
  if (asset) {
    const named = prodWords.length ? prodWords : findProductions(prods, text);
    const targets = (named.length ? named : prods).filter((p) => p.assets.includes(asset));
    if (!targets.length) return { ok: false, reply: named.length ? 'That production has no such asset.' : 'No production has that asset.' };
    const assets = { ...set.hide.assets };
    for (const p of targets) { const next = toggle(assets[p.real] ?? [], asset, !on); if (next.length) assets[p.real] = next; else delete assets[p.real]; }
    const surprise = targets.some((p) => p.surprise.includes(asset));
    return { ok: true, reply: surprise ? (on ? 'Shown.' : 'Hidden.') : `${cap(ASSET_LABEL[asset] ?? asset)} ${on ? 'shown' : 'hidden'}.`, doc: put(doc, { ...set, hide: { ...set.hide, assets } }, now) };
  }
  const ps = prodWords.length ? prodWords : findProductions(prods, text);
  if (ps.length !== 1) return { ok: false, reply: ps.length ? 'More than one production matches; say its full name.' : 'I couldn’t tell what to change; name a production, an asset, a field like version counts, or a window.' };
  return { ok: true, reply: on ? 'Production shown.' : 'Production hidden.', doc: put(doc, { ...set, hide: { ...set.hide, productions: toggle(set.hide.productions, ps[0].real, !on) } }, now) };
}

/** Typed dock grammar: "hide the magazine", "show version counts", "alias <production>", "switch to <set> set", "reset presentation". */
export function parseVisibility(raw: string): VisCmd | null {
  const s = raw.trim();
  let m = /^(hide|show|unhide)\s+(.+)$/i.exec(s);
  if (m) return { action: m[1].toLowerCase() === 'hide' ? 'hide' : 'show', target: m[2] };
  m = /^(alias|unalias)\s+(.+)$/i.exec(s);
  if (m) return { action: m[1].toLowerCase() as VisAction, production: m[2] };
  m = /^(?:switch|change)\s+(?:to\s+)?(?:the\s+)?(.+?)(?:\s+set)?$/i.exec(s);
  if (m) return { action: 'switch_set', set: cleanName(m[1]) };
  if (/^reset (the )?presentation( set)?$/i.test(s)) return { action: 'reset' };
  return null;
}
