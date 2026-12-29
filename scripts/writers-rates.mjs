// Publish the Writer's Room rate card (private Blob writers/config/rates.json). The card itself is PRIVATE and never
// enters this public repository: it lives with the pilot's pricing files and is passed in by path.
//   node --env-file=.env.local scripts/writers-rates.mjs <path/to/rates.json>          validate + publish
//   node --env-file=.env.local scripts/writers-rates.mjs --check                        read back the published version
import { readFileSync } from 'node:fs';
import { get, put } from '@vercel/blob';

const KEY = 'writers/config/rates.json';
const arg = process.argv[2];
if (arg === '--check') {
  const r = await get(KEY, { access: 'private', useCache: false }).catch(() => null);
  if (!r || r.statusCode !== 200) { console.log('no rate card published'); process.exit(1); }
  const card = JSON.parse(await new Response(r.stream).text());
  console.log(`published: ${card.version} (${card.stages?.length} stages, plans: ${Object.keys(card.plans ?? {}).join(', ')})`);
  process.exit(0);
}
if (!arg) { console.error('usage: writers-rates.mjs <rates.json> | --check'); process.exit(2); }
const card = JSON.parse(readFileSync(arg, 'utf8'));
const nums = ['credit_usd', 'credits_per_page', 'dialogue_only_factor', 'design_credits_per_role', 'margin', 'step_cents', 'priority_cents', 'queue_min'];
const bad = [card.schema !== 'writers.rates/1' && 'schema', typeof card.version !== 'string' && 'version', !Array.isArray(card.stages) && 'stages', !card.plans?.entry && 'plans.entry', ...nums.filter((k) => !(typeof card[k] === 'number' && card[k] >= 0)), card.margin < 1 && 'margin < 1'].filter(Boolean);
if (bad.length) { console.error(`refused: ${bad.join(', ')}`); process.exit(1); }
await put(KEY, JSON.stringify(card, null, 2), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });
console.log(`published ${card.version} to ${KEY}`);
