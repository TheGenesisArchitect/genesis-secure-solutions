// The Character Bible's Claude calls (server only), the same way the Director calls Claude: the official SDK,
// streaming, adaptive thinking, json_schema output, server-side fallbacks, ANTHROPIC_API_KEY on Vercel only. Each call
// has its own timeout and a hard deadline so a whole build stays inside the route's 800 s. Nothing is logged.
import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { DIRECT_MODEL, usdEst } from '@/lib/writers-direction';
import type { BibleCall } from '@/lib/writers-bible-handlers';

export const bibleClaude: BibleCall = async (x) => {
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  const left = x.deadlineMs - Date.now();
  if (left < 45_000) throw new Error('no time left in the build budget');
  const t0 = Date.now();
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: Math.min(x.timeoutMs, left) });
  const stream = client.beta.messages.stream({
    model: DIRECT_MODEL,
    max_tokens: x.maxTokens,
    system: x.system,
    messages: [{ role: 'user', content: x.user }],
    thinking: { type: 'adaptive' },
    output_config: { effort: x.pass === 'spine' ? 'high' : 'medium', format: { type: 'json_schema', schema: x.schema } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  }, { signal: AbortSignal.timeout(left) });
  const msg = await stream.finalMessage();
  const u = msg.usage;
  const usage = {
    pass: x.pass, model: DIRECT_MODEL, served_by: msg.model, fallback: (u.iterations ?? []).some((it) => it.type === 'fallback_message'),
    input_tokens: u.input_tokens, output_tokens: u.output_tokens, usd_est: usdEst(u.input_tokens, u.output_tokens), seconds: Math.round((Date.now() - t0) / 1000),
  };
  if (msg.stop_reason === 'refusal') return { raw: null, usage };
  if (msg.stop_reason === 'max_tokens') throw new Error(`${x.pass} output truncated at max_tokens`);
  const text = msg.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') throw new Error(`${x.pass} returned no text block`);
  return { raw: JSON.parse(text.text), usage };
};
