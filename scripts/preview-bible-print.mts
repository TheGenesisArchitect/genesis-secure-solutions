// Render the Character Bible print edition to a static HTML file (no Next server needed), with the SAME renderer and
// CSS the /writers/<room>/bible page uses. Open the file in Chrome and Print -> Save as PDF to review.
//
//   node --experimental-strip-types scripts/preview-bible-print.mts --bible bible.json --manifest manifest.json \
//        [--cover covers/A.jpg] [--out out.html]
//
// bible.json: a genovus.character_bible/1 document (e.g. scripts/seed-bible.mts --json). Its answeredBy fields are
// dropped here exactly as the room view drops them.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { printModel, renderBiblePrint, type PrintBible } from '../lib/writers-bible-print.ts';

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const die = (m: string): never => { console.error(m); process.exit(1); };

const bible = JSON.parse(readFileSync(opt('--bible') ?? die('--bible <file> is required'), 'utf8')) as PrintBible & { checks?: unknown };
const m = JSON.parse(readFileSync(opt('--manifest') ?? die('--manifest <file> is required'), 'utf8'));
const out = opt('--out') ?? 'bible-print-preview.html';
const cover = opt('--cover');

// the writer's view: no validator notes, no answeredBy
delete bible.checks;
const strip = (qs: { answeredBy?: string }[]) => qs.forEach((q) => { delete q.answeredBy; });
strip(bible.open_questions ?? []);
for (const c of Object.values(bible.characters ?? {})) strip(c.questions ?? []);

const pub = fileURLToPath(new URL('../public', import.meta.url)).replace(/\\/g, '/');
const base = pathToFileURL(pub).href;
const model = printModel(bible, m, { coverUrl: cover ? pathToFileURL(cover).href : null, coverLabel: m.covers?.[0]?.label, assetBase: base, nowMs: Date.now() });
const { html, css } = renderBiblePrint(model);
// the route's real cascade: the root layout's globals.css and helix.css, then the edition's shared and print-only CSS
const sheet = ['../app/globals.css', '../app/helix.css', '../app/writers/bible-edition.css', '../app/writers/[room]/bible/print.css']
  .map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n').replace(/url\(\//g, `url(${base}/`);
writeFileSync(out, `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${model.title.replace(/[<&]/g, '')} — Character Bible v${model.version}</title>
<style>body{margin:0}${sheet}</style><style>${css}</style></head><body>${html}</body></html>`);
console.log(`wrote ${out} (${model.chars.length} characters, ${model.pages.length} chapter pages)`);
