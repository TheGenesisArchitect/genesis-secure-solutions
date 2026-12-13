// The Writer's Room Director call (server only): one streamed Claude request with the official SDK. The key is
// ANTHROPIC_API_KEY on Vercel (Sensitive) and never leaves the server. Nothing here logs the prompt or the answer.
import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import {
  DIRECT_MAX_TOKENS, DIRECT_MODEL, DIRECT_SYSTEM, directSchema, directUserPrompt, usdEst, type DirectInput, type DirectUsage,
} from '@/lib/writers-direction';

/** `opts` exists for the staff-only bench (lib/writers-bench.ts): the SAME call with the production prompt plus a frozen test
 *  addendum and the production schema plus test-only fields. Production callers pass nothing and get exactly the old call. */
export type DirectOpts = { system?: string; schema?: Record<string, unknown> };

export async function directClaude(x: DirectInput, opts: DirectOpts = {}): Promise<{ raw: unknown | null; usage: DirectUsage }> {
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  // maxRetries 2 + a 12 min timeout keep a slow call inside the route's 800 s budget
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 720_000 });
  const stream = client.beta.messages.stream({
    model: DIRECT_MODEL,
    max_tokens: DIRECT_MAX_TOKENS,
    system: opts.system ?? DIRECT_SYSTEM,
    messages: [{ role: 'user', content: directUserPrompt(x) }],
    thinking: { type: 'adaptive' },
    output_config: { effort: 'high', format: { type: 'json_schema', schema: opts.schema ?? directSchema(x.roles.map((r) => r.id)) } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  });
  const msg = await stream.finalMessage();
  const u = msg.usage;
  const fallback = (u.iterations ?? []).some((it) => it.type === 'fallback_message');
  const usage: DirectUsage = {
    model: DIRECT_MODEL, served_by: msg.model, fallback, stop_reason: msg.stop_reason,
    input_tokens: u.input_tokens, output_tokens: u.output_tokens, usd_est: usdEst(u.input_tokens, u.output_tokens),
  };
  if (msg.stop_reason === 'refusal') return { raw: null, usage };          // the whole fallback chain declined
  if (msg.stop_reason === 'max_tokens') throw new Error('director output truncated at max_tokens');
  const text = msg.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') throw new Error('director returned no text block');
  return { raw: JSON.parse(text.text), usage };
}
