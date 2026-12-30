// The real I/O behind Helix in the Writer's Room (server only): session and room access, private Blob, and the Claude
// call (same model, SDK and fallbacks as the Director and the Character Bible). The script sits in a cached system
// block, so a second question within the hour re-reads it at the cache price. Nothing is logged.
import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { isAnyWriter } from '@/lib/writers';
import { bibleDeps } from '@/lib/writers-bible-deps';
import { realDeps } from '@/lib/writers-deps';
import { emailHash, writerView } from '@/lib/writers-accounts';
import { accountOf, jobStatus, readJson, writeJson } from '@/lib/writers-accounts-deps';
import { DIRECT_MODEL, PRICE_IN, PRICE_OUT } from '@/lib/writers-direction';
import { HELIX_RULES, HELIX_SCHEMA, threadKey, type ShelfFact } from '@/lib/writers-helix';
import type { HelixCall, HelixDeps } from '@/lib/writers-helix-handlers';
import type { Viewer } from '@/lib/session';

const CACHE_READ = 0.05 * PRICE_IN, CACHE_WRITE_1H = 2 * PRICE_IN;   // USD per million tokens

export const helixClaude: HelixCall = async (x) => {
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  const t0 = Date.now();
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 50_000 });
  const msg = await client.beta.messages.stream({
    model: DIRECT_MODEL,
    max_tokens: 8000,
    system: [{ type: 'text', text: HELIX_RULES }, ...(x.context ? [{ type: 'text' as const, text: x.context, cache_control: { type: 'ephemeral' as const, ttl: '1h' as const } }] : [])],
    messages: [
      ...x.history.flatMap((h) => [{ role: 'user' as const, content: h.q }, { role: 'assistant' as const, content: h.a }]),
      { role: 'user', content: `<facts>\n${x.facts}\n</facts>\n\n${x.question}` },
    ],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: HELIX_SCHEMA as unknown as { [k: string]: unknown } } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  }, { signal: AbortSignal.timeout(100_000) }).finalMessage();
  if (msg.stop_reason !== 'end_turn') throw new Error(`stopped: ${msg.stop_reason}`);
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const u = msg.usage, read = u.cache_read_input_tokens ?? 0, write = u.cache_creation_input_tokens ?? 0;
  const usd = (u.input_tokens * PRICE_IN + read * CACHE_READ + write * CACHE_WRITE_1H + u.output_tokens * PRICE_OUT) / 1e6;
  return { raw: JSON.parse(text), usage: { model: msg.model, input_tokens: u.input_tokens, output_tokens: u.output_tokens, cache_read: read, cache_write: write, usd_est: Math.round(usd * 10000) / 10000, seconds: Math.round((Date.now() - t0) / 1000) } };
};

/** The person's own projects as plain facts (title, open or not, step), for the shelf and for Helix. */
export async function shelfFacts(v: Viewer): Promise<ShelfFact[]> {
  const account = await accountOf(v.email);
  if (!account) return [];
  return Promise.all(writerView(account, Date.now()).projects.map(async (p) => {
    const jobId = p.released ? null : account.projects.find((q) => q.projectId === p.projectId)?.jobId ?? null;
    return { title: p.title, released: p.released, step: p.steps.find((s) => s.state === 'current')?.label ?? null, job: jobId ? await jobStatus(jobId).catch(() => null) : null };
  }));
}

export const helixDeps: HelixDeps = {
  viewer: realDeps.viewer, canOpen: realDeps.canOpen, canEdit: realDeps.canEdit!, manifest: realDeps.manifest, labels: realDeps.labels!,
  isWriter: isAnyWriter,
  script: bibleDeps.script,
  notes: (roomId) => realDeps.readState<unknown>(roomId, 'notes'),
  shelf: shelfFacts,
  readThread: async (email) => { const r = await readJson(threadKey(await emailHash(email))); return r ? { value: r.json, etag: r.etag } : null; },
  writeThread: async (email, t, etag) => writeJson(threadKey(await emailHash(email)), t, etag),
  call: helixClaude,
};
