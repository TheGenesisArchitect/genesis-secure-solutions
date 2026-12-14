// The Character Bible, PRINT EDITION (operator 2026-12-13: "the formatting for the Character Bible is like our gift to
// the writer"). The PURE half: a print model built from the writer's view of the bible (no usage, no emails, no internal
// ids, no answeredBy) and a string renderer that produces the editorial document (cover, contents, the story, one
// chapter per character, a closing page). The same renderer feeds /writers/<room>/bible and the static preview script,
// so the page and the preview never drift. Typography lives in app/writers/bible-edition.css (shared with the room).
// Every piece of bible text goes through esc(): writer edits and answers are free text.
// No server imports: scripts/test-writers.mts runs these rules on synthetic data.
import { BIBLE_Q_PER_CHARACTER, BIBLE_Q_SCRIPT, visibleQuestions, type Bible, type BibleCharacter, type Claim, type Evidence, type Measured } from './writers-bible.ts';

export type Tier = 'lead' | 'supporting' | 'featured';
export const TIER_LABEL: Record<Tier, string> = { lead: 'Leading role', supporting: 'Supporting role', featured: 'Featured' };
export const TIER_GROUP: Record<Tier, string> = { lead: 'Leading roles', supporting: 'Supporting roles', featured: 'Featured' };
/** featured characters share a page, up to this many */
export const FEATURED_PER_PAGE = 3;
export const PROMISE = 'Every line drawn from your pages.';

// ---------------------------------------------------------------- small pure helpers

/** HTML text and attribute escaping (every bible string passes through this). */
export function esc(v: unknown): string {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** A CSS string literal (for @page margin boxes): quotes, backslashes, newlines and "<" escaped. */
export function cssString(v: string): string {
  return '"' + v.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\r\n\f]+/g, ' ').replace(/</g, '\\3C ').replace(/[\u0000-\u001f\u007f]/g, '') + '"';
}

/** Scene numbers as a reader writes them: [3] "Sc 3"; [6,7] "Sc 6–7"; [1,3,4,5,9] "Sc 1, 3–5, 9". */
export function sceneRef(scenes: number[]): string {
  const ns = [...new Set(scenes.filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  if (!ns.length) return '';
  const parts: string[] = [];
  for (let k = 0; k < ns.length; k++) {
    let j = k;
    while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
    parts.push(j > k ? `${ns[k]}–${ns[j]}` : String(ns[k]));
    k = j;
  }
  return `Sc ${parts.join(', ')}`;
}

/** Scene references inside free text, tidied: "sc 6-sc 7" / "sc6 - 7" -> "Sc 6–7", "sc 12" -> "Sc 12". */
export function tidySceneRefs(t: string): string {
  return t.replace(/\bsc\s?(\d+)(?:\s*[-–]\s*(?:sc\s?)?(\d+))?/gi, (_a, x: string, y?: string) => (y ? `Sc ${x}–${y}` : `Sc ${x}`));
}

/** Leading / supporting / featured. The bible's own role wins; a character without one is placed by how much they
 *  speak against the biggest part (>= half: lead, >= a fifth: supporting, else featured). */
export function tierOf(list: { id: string; role?: string; lines: number }[]): Map<string, Tier> {
  const max = Math.max(1, ...list.map((c) => c.lines || 0));
  const out = new Map<string, Tier>();
  for (const c of list) {
    const t: Tier = c.role === 'main' ? 'lead' : c.role === 'supporting' ? 'supporting' : c.role === 'minor' ? 'featured'
      : c.lines >= max * 0.5 ? 'lead' : c.lines >= max * 0.2 ? 'supporting' : 'featured';
    out.set(c.id, t);
  }
  return out;
}

/** Pages: leads and supporting characters get a page each (in cast order); featured characters share pages, up to 3. */
export function pagesOf<T extends { tier: Tier }>(chars: T[], per = FEATURED_PER_PAGE): T[][] {
  const pages: T[][] = [];
  for (const t of ['lead', 'supporting'] as const) for (const c of chars) if (c.tier === t) pages.push([c]);
  const feat = chars.filter((c) => c.tier === 'featured');
  for (let k = 0; k < feat.length; k += per) pages.push(feat.slice(k, k + per));
  return pages;
}

const words = (q: string) => (q.match(/[A-Za-z0-9']+/g) ?? []).length;
const STAGE = /^(?:enter|exit|exeunt|lights|beat|pause|she |he |they )/i;
/** The pull quote: their most quotable line. Prefer an on-page line of four words or more that reads as a whole
 *  sentence (capital first) and is not a stage direction (no "Enter ...", never their own name); relax step by step. */
export function pullQuote(ev: Evidence[], name = ''): { scene: number; quote: string } | null {
  const own = name.trim() ? new RegExp(`\\b${name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i') : null;
  const okLine = (x: Evidence) => words(x.quote) >= 4 && !STAGE.test(x.quote.trim()) && !(own && own.test(x.quote));
  const tiers: ((x: Evidence) => boolean)[] = [
    (x) => x.kind === 'on_page' && okLine(x) && /^[‘'"“]?[A-Z]/.test(x.quote.trim()),
    (x) => x.kind === 'on_page' && okLine(x),
    (x) => okLine(x),
    (x) => words(x.quote) >= 4,
    () => true,
  ];
  for (const t of tiers) { const e = ev.find(t); if (e) return { scene: e.scene, quote: e.quote }; }
  return null;
}

export type PCite = { scene: number; quote: string };
export type PNote = { n: number; cites: PCite[] };
/** Footnotes for one chapter: a claim's citations get one number; the same citations again reuse it. */
export function footnoter() {
  const notes: PNote[] = [];
  const keys = new Map<string, number>();
  return {
    notes,
    add(cites: PCite[]): number | undefined {
      const list = cites.filter((c) => c && c.quote);
      if (!list.length) return undefined;
      const key = list.map((c) => `${c.scene}|${c.quote}`).sort().join('\n');
      const had = keys.get(key);
      if (had) return had;
      const n = notes.length + 1;
      notes.push({ n, cites: list.map((c) => ({ scene: c.scene, quote: c.quote })) });
      keys.set(key, n);
      return n;
    },
  };
}

/** The measured facts in plain words: "About 12 words a line", "1 in 3 lines is a question". */
export function speechFacts(x: Measured | undefined): string[] {
  if (!x || !x.stats.lines) return [];
  const rate = (r: number, what: string) => {
    if (r < 0.12) return null;
    if (r >= 0.45) return `About half their lines ${what}`;
    return `1 in ${Math.max(2, Math.round(1 / r))} lines ${what}`;
  };
  return [
    `${x.stats.lines} ${x.stats.lines === 1 ? 'line' : 'lines'} on the page`,
    x.stats.avg_words ? `About ${Math.round(x.stats.avg_words)} words a line` : null,
    rate(x.stats.question_rate, 'a question'),
    rate(x.stats.exclamation_rate, 'an exclamation'),
    rate(x.stats.trail_rate, 'cut off or trailing'),
  ].filter((s): s is string => !!s);
}

export function dateET(ms: number): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(ms));
}

// ---------------------------------------------------------------- the print model

export type PRun = { text: string; reading: boolean; yours: boolean; note?: number };
export type PQ = { text: string; answer?: string };
export type PChar = {
  no: number; anchor: string; name: string; tier: Tier;
  pull: PCite | null;
  who: PRun[];
  words: string[]; phrases: string[]; facts: string[]; address: { to: string; term: string }[];
  palette: string[];
  speech: { label: string; runs: PRun[] }[];
  turning: { scene: number; want: string; obstacle: string; choice: string; consequence: string; quote: string }[];
  arc: { scenes: string; runs: PRun[] }[];
  toward: { name: string; runs: PRun[]; turnsAt?: number }[];
  knows: { label: string; text: string; when: string; yours: boolean; note?: number }[];
  questions: PQ[];
  deepen: { text: string; scene?: number }[];
  notes: PNote[];
};
export type PrintModel = {
  title: string; kind: string; version: string; edition: string; preparedFor: string;
  cover: { url: string; label: string } | null;
  assetBase: string;
  story: { text: string; reading: boolean; scenes: number[] }[];
  storyFromSummary: boolean;
  brief: string;
  scriptQuestions: PQ[];
  scenes: { n: number; title: string }[];
  chars: PChar[];
  pages: PChar[][];
  hasReading: boolean;
  /** "Your answer" for the writer; "The writer's answer" for a reviewer reading their copy */
  answerLabel: string;
};

/** The slice of the room manifest the edition reads (titles and display names only). */
export type PrintManifest = {
  title: string; kind: string; summary?: string;
  characters: { id: string; name: string; lines: number }[];
  scenes?: { n: number; title: string }[];
};
/** The bible as the room may see it (writerBibleView: no checks, no answeredBy). */
export type PrintBible = Omit<Bible, 'checks'>;

const KIND: Record<string, string> = { film: 'Feature film', tv: 'TV pilot', 'stage play': 'Stage play', musical: 'Musical', other: 'Script' };
const KNOW_LABEL: Record<string, string> = { hides: 'Keeps hidden', knows: 'Knows', false_belief: 'Believes, wrongly' };

export function printModel(b: PrintBible, m: PrintManifest, o: { coverUrl?: string | null; coverLabel?: string; assetBase?: string; nowMs: number; preparedFor?: string | null; reviewer?: boolean }): PrintModel {
  const order = m.characters.filter((c) => b.characters[c.id]);
  const extra = Object.values(b.characters).filter((c) => !m.characters.some((x) => x.id === c.id)).map((c) => ({ id: c.id, name: c.name, lines: c.speech.measured?.stats.lines ?? 0 }));
  const cast = [...order, ...extra];
  const tiers = tierOf(cast.map((c) => ({ id: c.id, role: b.characters[c.id]?.role, lines: b.characters[c.id]?.speech.measured?.stats.lines ?? c.lines })));
  const chars: PChar[] = [];
  cast.forEach((mc) => {
    const c = b.characters[mc.id];
    if (!c) return;
    chars.push(chapter(c, chars.length + 1, tiers.get(mc.id) ?? 'featured'));
  });
  // contents order: leads, supporting, featured (cast order inside each), numbered in that order
  const ordered = (['lead', 'supporting', 'featured'] as const).flatMap((t) => chars.filter((c) => c.tier === t));
  ordered.forEach((c, k) => { c.no = k + 1; c.anchor = `c${k + 1}`; });
  const story = b.story.map((c) => ({ text: tidySceneRefs(c.text), reading: c.kind === 'our_reading', scenes: [...new Set(c.ev.map((e) => e.scene))].sort((x, y) => x - y) }));
  const summary = (m.summary ?? '').trim();
  const fromSummary = !story.length && !!summary;
  const brief = story.length ? story.slice(0, 2).map((s) => s.text).join(' ') : summary;
  const hasReading = story.some((s) => s.reading) || ordered.some((c) => [c.who, ...c.speech.map((s) => s.runs), ...c.arc.map((a) => a.runs), ...c.toward.map((t) => t.runs)].some((rs) => rs.some((r) => r.reading)));
  const title = m.title.trim() || 'Your script';
  return {
    title, kind: KIND[m.kind] ?? 'Script', version: b.version, edition: dateET(o.nowMs),
    preparedFor: o.preparedFor?.trim() ? o.preparedFor.trim() : `the writer of ${title}`,
    cover: o.coverUrl ? { url: o.coverUrl, label: o.coverLabel ?? '' } : null,
    assetBase: (o.assetBase ?? '').replace(/\/$/, ''),
    story: fromSummary ? [{ text: summary, reading: false, scenes: [] }] : story,
    storyFromSummary: fromSummary,
    brief: brief.length > 420 ? brief.slice(0, brief.lastIndexOf(' ', 410)) + '…' : brief,
    scriptQuestions: visibleQuestions(b.open_questions ?? [], BIBLE_Q_SCRIPT).map(q),
    scenes: (m.scenes ?? []).map((s) => ({ n: s.n, title: s.title })),
    chars: ordered, pages: pagesOf(ordered), hasReading,
    answerLabel: o.reviewer ? "The writer's answer" : 'Your answer',
  };
}

const q = (x: { text: string; answer?: string }): PQ => ({ text: tidySceneRefs(x.text), ...(x.answer ? { answer: x.answer } : {}) });

function chapter(c: BibleCharacter, no: number, tier: Tier): PChar {
  const fn = footnoter();
  const runs = (list: Claim[] | undefined): PRun[] => (list ?? []).map((x) => ({
    text: tidySceneRefs(x.text), reading: x.kind === 'our_reading', yours: x.kind === 'writer',
    ...(x.kind === 'writer' ? {} : { note: fn.add(x.ev) }),
  }));
  // no summary yet: no portrait (the arc already tells where we meet them; never repeat it)
  const who = runs(c.summary);
  const ms = c.speech.measured;
  const speech = [
    { label: 'Register', runs: runs(c.speech.register) },
    { label: 'Rhythm', runs: runs(c.speech.rhythm) },
    { label: 'Tells', runs: runs(c.speech.tells) },
  ].filter((s) => s.runs.length);
  const arc = (c.arc ?? []).map((a) => ({ scenes: a.from === a.to ? `Sc ${a.from}` : `Sc ${a.from}–${a.to}`, runs: runs(a.state) }));
  const toward = Object.entries(c.relationships ?? {}).map(([name, r]) => ({ name, runs: runs(r.text), ...(r.turns_at ? { turnsAt: r.turns_at } : {}) }));
  const knows = (c.knows_hides ?? []).map((k) => ({
    label: KNOW_LABEL[k.kind] ?? 'Keeps hidden', text: tidySceneRefs(k.text), yours: !!k.by_writer,
    when: [k.from_scene ? `from Sc ${k.from_scene}` : '', k.revealed_scene ? `revealed Sc ${k.revealed_scene}` : ''].filter(Boolean).join(', '),
    ...(k.by_writer ? {} : { note: fn.add(k.ev) }),
  }));
  const turning = (c.turning_points ?? []).map((t) => ({ scene: t.scene, want: t.want, obstacle: t.obstacle, choice: t.choice, consequence: t.consequence, quote: t.quote }));
  return {
    no, anchor: `c${no}`, name: c.name, tier,
    pull: pullQuote(c.evidence ?? [], c.name),
    who,
    words: ms?.signature_words.slice(0, 6) ?? [], phrases: ms?.phrases.slice(0, 3) ?? [], facts: speechFacts(ms),
    address: Object.entries(ms?.how_they_address ?? {}).slice(0, 4).map(([to, term]) => ({ to, term })),
    palette: (c.palette ?? []).map(tidySceneRefs),
    speech, turning, arc, toward, knows,
    questions: visibleQuestions(c.questions ?? [], BIBLE_Q_PER_CHARACTER).map(q),
    deepen: (c.suggestions ?? []).map((s) => ({ text: tidySceneRefs(s.text), ...(s.scene !== undefined ? { scene: s.scene } : {}) })),
    notes: fn.notes,
  };
}

// ---------------------------------------------------------------- the renderer

const DAG = '<span class="bp-dag" title="Our reading">†</span>';
const fnMark = (r: PRun, anchor: string) => (r.note ? `<sup class="bp-fn"><a href="#${anchor}-n${r.note}">${r.note}</a></sup>` : '');
function prose(rs: PRun[], anchor: string): string {
  return rs.map((r) => `<span class="bp-claim${r.yours ? ' bp-yours' : ''}">${esc(r.text)}${r.reading ? DAG : ''}${fnMark(r, anchor)}</span>`).join(' ');
}
const quoteMarks = (t: string) => `‘${esc(t.replace(/^['"‘’“”]+|['"‘’“”]+$/g, ''))}’`;
const yoursTag = (rs: PRun[]) => (rs.some((r) => r.yours) ? ' <span class="bp-tag">in your words</span>' : '');

export function wordmark(assetBase: string, cls = ''): string {
  return `<span class="bp-wm${cls ? ` ${cls}` : ''}" role="img" aria-label="Genovus"><span aria-hidden="true">GEN</span><img src="${esc(assetBase)}/brand/genovus/genovus-egg.svg" alt="" aria-hidden="true"><span aria-hidden="true">VUS</span></span>`;
}

function questionsBlock(qs: PQ[], label: string, cls = ''): string {
  return `<ol class="bp-qs${cls ? ` ${cls}` : ''}">${qs.map((x) => `<li><p class="bp-q">${esc(x.text)}</p>${x.answer
    ? `<p class="bp-ans"><span class="bp-ans-l">${esc(label)}</span> ${esc(x.answer)}</p>`
    : '<div class="bp-rule-lines" aria-hidden="true"><span></span><span></span><span></span></div>'}</li>`).join('')}</ol>`;
}

function sideColumn(c: PChar): string {
  const parts: string[] = [];
  if (c.words.length || c.phrases.length) parts.push(`<div class="bp-side-sec"><h4 class="bp-eyebrow">Their words</h4><p class="bp-words">${c.words.map((w) => `<span>${esc(w)}</span>`).join(' ')}</p>${c.phrases.length ? `<p class="bp-phrases">${c.phrases.map((p) => `“${esc(p)}”`).join('<br>')}</p>` : ''}</div>`);
  if (c.facts.length) parts.push(`<div class="bp-side-sec"><h4 class="bp-eyebrow">By the numbers</h4><ul class="bp-facts">${c.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>`);
  if (c.address.length) parts.push(`<div class="bp-side-sec"><h4 class="bp-eyebrow">What they call people</h4><ul class="bp-facts">${c.address.map((a) => `<li>${esc(a.to)}: <i>${esc(a.term)}</i></li>`).join('')}</ul></div>`);
  if (c.palette.length) parts.push(`<div class="bp-side-sec"><h4 class="bp-eyebrow">Palette</h4><p class="bp-palette">${c.palette.map((p) => `<span>${esc(p)}</span>`).join('<i aria-hidden="true"> · </i>')}</p></div>`);
  return parts.join('');
}

function section(title: string, body: string, extra = ''): string {
  return body ? `<section class="bp-sec"><h3 class="bp-h3">${esc(title)}${extra}</h3>${body}</section>` : '';
}

function chapterHtml(c: PChar, compact: boolean, answerLabel: string): string {
  const a = c.anchor;
  const speech = c.speech.map((s) => `<div class="bp-pair"><h4 class="bp-eyebrow">${esc(s.label)}${yoursTag(s.runs)}</h4><p>${prose(s.runs, a)}</p></div>`).join('');
  const turning = c.turning.length ? `<ol class="bp-turns">${c.turning.map((t) => `<li><span class="bp-when">Sc ${t.scene}</span><div><dl class="bp-wacs"><dt>Wants</dt><dd>${esc(t.want)}</dd><dt>Against</dt><dd>${esc(t.obstacle)}</dd><dt>Chooses</dt><dd>${esc(t.choice)}</dd><dt>So</dt><dd>${esc(t.consequence)}</dd></dl>${t.quote ? `<p class="bp-tq">${quoteMarks(t.quote)}</p>` : ''}</div></li>`).join('')}</ol>` : '';
  const arc = c.arc.length ? `<ol class="bp-timeline">${c.arc.map((p) => `<li><span class="bp-when">${esc(p.scenes)}</span><p>${prose(p.runs, a)}${yoursTag(p.runs)}</p></li>`).join('')}</ol>` : '';
  const toward = c.toward.length ? `<dl class="bp-rel">${c.toward.map((r) => `<div class="bp-rel-row"><dt>${esc(r.name)}</dt><dd>${prose(r.runs, a)}${r.turnsAt ? ` <span class="bp-turnsat">Turns at Sc ${r.turnsAt}.</span>` : ''}${yoursTag(r.runs)}</dd></div>`).join('')}</dl>` : '';
  const knows = c.knows.length ? `<ul class="bp-knows">${c.knows.map((k) => `<li><span class="bp-eyebrow">${esc(k.label)}${k.when ? ` · ${esc(k.when)}` : ''}</span> <span class="bp-claim${k.yours ? ' bp-yours' : ''}">${esc(k.text)}${k.note ? `<sup class="bp-fn"><a href="#${a}-n${k.note}">${k.note}</a></sup>` : ''}</span></li>`).join('')}</ul>` : '';
  const deepen = c.deepen.length ? `<ol class="bp-deepen">${c.deepen.map((d) => `<li>${esc(d.text)}${d.scene !== undefined ? ` <span class="bp-sc">Sc ${d.scene}</span>` : ''}</li>`).join('')}</ol>` : '';
  const notes = c.notes.length ? `<footer class="bp-notes"><h4 class="bp-eyebrow">From the page</h4><ol>${c.notes.map((n) => `<li id="${a}-n${n.n}"><span class="bp-nn">${n.n}</span> ${n.cites.map((x) => `<span class="bp-cite"><b>Sc ${x.scene}</b> — ${quoteMarks(x.quote)}</span>`).join('<span class="bp-sep"> · </span>')}</li>`).join('')}</ol></footer>` : '';
  const pull = c.pull ? `<blockquote class="bp-pull"><p>${quoteMarks(c.pull.quote)}</p><cite>${esc(c.name)}, Sc ${c.pull.scene}</cite></blockquote>` : '';
  const head = `<header class="bp-ch-head"><p class="bp-eyebrow bp-accent">No. ${String(c.no).padStart(2, '0')} · ${esc(TIER_LABEL[c.tier])}</p><h2 class="bp-name">${esc(c.name)}</h2></header>`;
  const who = c.who.length ? `<section class="bp-sec bp-who"><h3 class="bp-h3">Who they are${yoursTag(c.who)}</h3><p class="bp-lede">${prose(c.who, a)}</p></section>` : '';
  const side = sideColumn(c);
  const top = compact || !who
    ? `${who}${side ? `<div class="bp-side bp-side-inline">${side}</div>` : ''}`
    : `<div class="bp-ch-top"><div class="bp-ch-main">${who}</div>${side ? `<aside class="bp-side">${side}</aside>` : ''}</div>`;
  return `<article class="bp-chapter${compact ? ' bp-compact' : ''}" id="${a}" aria-labelledby="${a}-h">${head.replace('<h2 class="bp-name">', `<h2 class="bp-name" id="${a}-h">`)}${pull}${top}`
    + section('How they speak', speech)
    + section(c.turning.length ? 'Arc & turning points' : 'Arc', turning + arc)
    + section('Toward the others', toward)
    + section('What they know and hide', knows)
    + section('Questions only you can answer', c.questions.length ? questionsBlock(c.questions, answerLabel) : '')
    + section('Ways to deepen', deepen)
    + notes + '</article>';
}

/** The @page rules that carry this edition's running footer (title and version are data, so they are escaped). */
export function pageCss(model: Pick<PrintModel, 'title' | 'version'>): string {
  return `@page{@bottom-left{content:${cssString(`${model.title} · Character Bible · v${model.version}`)}}}@page cover{@bottom-left{content:none}}@page closing{@bottom-left{content:none}}`;
}

const LEGEND = `<p class="bp-legend"><span class="bp-dag">†</span> Our reading of the page, yours to overrule. Superscript numbers lead to the lines each sentence stands on.</p>`;

export function renderBiblePrint(model: PrintModel): { html: string; css: string } {
  const A = model.assetBase;
  const cover = `<section class="bp-sheet bp-cover${model.cover ? '' : ' bp-cover-type'}" aria-label="Cover">
${model.cover ? `<figure class="bp-art"><img src="${esc(model.cover.url)}" alt="${esc(`Cover art for ${model.title}${model.cover.label ? `: ${model.cover.label}` : ''}`)}"></figure>` : '<div class="bp-art bp-art-none" aria-hidden="true"></div>'}
<div class="bp-cover-text">
<p class="bp-eyebrow bp-accent">${esc(model.kind)} · Character Bible</p>
<h1 class="bp-title">${esc(model.title)}</h1>
<p class="bp-sub">Character Bible</p>
<hr class="bp-hair">
<p class="bp-for">Prepared for ${esc(model.preparedFor)}</p>
<p class="bp-meta">Version ${esc(model.version)} · ${esc(model.edition)}</p>
<p class="bp-promise">${esc(PROMISE)}</p>
</div>
<footer class="bp-cover-foot">${wordmark(A)}<span class="bp-just">Genovus Just Knows</span></footer>
</section>`;

  const groups = (['lead', 'supporting', 'featured'] as const).map((t) => ({ t, list: model.chars.filter((c) => c.tier === t) })).filter((g) => g.list.length);
  const contents = `<section class="bp-sheet bp-contents" aria-labelledby="bp-contents-h">
<p class="bp-eyebrow bp-accent">${esc(model.title)}</p>
<h2 class="bp-h2" id="bp-contents-h">Contents</h2>
${model.brief ? `<div class="bp-brief"><h3 class="bp-eyebrow">The story in brief</h3><p>${esc(model.brief)}</p></div>` : ''}
<ol class="bp-toc">
<li class="bp-toc-row"><a href="#bp-story"><span class="bp-toc-no" aria-hidden="true"></span><span class="bp-toc-name">The Story</span></a></li>
</ol>
${groups.map((g) => `<h3 class="bp-eyebrow bp-toc-group">${esc(TIER_GROUP[g.t])}</h3><ol class="bp-toc">${g.list.map((c) => `<li class="bp-toc-row"><a href="#${c.anchor}"><span class="bp-toc-no">${String(c.no).padStart(2, '0')}</span><span class="bp-toc-name">${esc(c.name)}</span>${c.pull ? `<span class="bp-toc-quote">${quoteMarks(c.pull.quote)}</span>` : ''}</a></li>`).join('')}</ol>`).join('\n')}
${model.hasReading ? LEGEND : ''}
</section>`;

  const storyBody = model.story.length
    ? `<div class="bp-essay">${model.story.map((s, k) => `<p${k === 0 ? ' class="bp-first"' : ''}>${esc(s.text)}${s.reading ? DAG : ''}${s.scenes.length ? `<sup class="bp-scref">${esc(sceneRef(s.scenes))}</sup>` : ''}</p>`).join('')}</div>`
    : '<p class="bp-muted">The story spine appears here after your next build.</p>';
  const story = `<section class="bp-sheet bp-story" id="bp-story" aria-labelledby="bp-story-h">
<p class="bp-eyebrow bp-accent">${esc(model.title)}</p>
<h2 class="bp-h2" id="bp-story-h">The Story</h2>
${storyBody}
${model.scriptQuestions.length ? `<aside class="bp-box"><h3 class="bp-eyebrow bp-accent">Questions for the whole script</h3>${questionsBlock(model.scriptQuestions, model.answerLabel)}</aside>` : ''}
${model.scenes.length ? `<div class="bp-scenes"><h3 class="bp-eyebrow">The scenes</h3><ol>${model.scenes.map((s) => `<li><span class="bp-sc">Sc ${s.n}</span> ${esc(s.title)}</li>`).join('')}</ol></div>` : ''}
</section>`;

  const chapters = model.pages.map((page) => `<section class="bp-sheet bp-chapters${page.length > 1 || page[0]?.tier === 'featured' ? ' bp-shared' : ''}">${page.map((c) => chapterHtml(c, c.tier === 'featured', model.answerLabel)).join('')}</section>`).join('\n');

  const closing = `<section class="bp-sheet bp-closing" aria-labelledby="bp-close-h">
<div class="bp-close-inner">
<h2 class="bp-h2 bp-close-h" id="bp-close-h">From your pages to the people in them.</h2>
<p>Everything in this bible was read from your script and checked against it: every sentence stands on lines your characters actually say. Where we interpret, we say so, and the call is yours.</p>
<h3 class="bp-eyebrow bp-accent">Keeping it current</h3>
<p>Open your Writer's Room and choose <i>Script &amp; Character Bible</i>. Edit any section in your own words, answer the questions above, or rebuild it after a new draft: everything you have written or answered is kept. Then download a fresh edition.</p>
${model.hasReading ? LEGEND : ''}
<p class="bp-colophon">${esc(model.title)} · Character Bible · Version ${esc(model.version)} · ${esc(model.edition)}</p>
</div>
<footer class="bp-close-foot">${wordmark(A, 'bp-wm-lg')}<span class="bp-just">Genovus Just Knows</span></footer>
</section>`;

  return { html: `<div class="bp-doc">${cover}${contents}${story}${chapters}${closing}</div>`, css: pageCss(model) };
}

/** The edition when there is nothing to print yet. */
export function renderEmptyEdition(title: string, assetBase = ''): string {
  return `<div class="bp-doc"><section class="bp-sheet bp-closing"><div class="bp-close-inner"><p class="bp-eyebrow bp-accent">${esc(title)}</p><h2 class="bp-h2">Your Character Bible is not built yet.</h2><p>Build it in your Writer's Room, under <i>Script &amp; Character Bible</i>. This printed edition appears here as soon as it is ready.</p></div><footer class="bp-close-foot">${wordmark(assetBase)}<span class="bp-just">Genovus Just Knows</span></footer></section></div>`;
}
