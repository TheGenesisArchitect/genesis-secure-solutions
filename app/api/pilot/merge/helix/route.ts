// Ask Helix for the Merge carpool demo: POST { mode: 'rider' | 'console', question } returns a short answer grounded
// only in the demo's public sample data. Public endpoint: same-origin only, short questions, rate limited per visitor,
// nothing stored.
import Anthropic from '@anthropic-ai/sdk';
import { knowledge, type HelixMode } from '@/lib/merge-helix';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MODEL = () => (process.env.MERGE_HELIX_MODEL || 'claude-opus-5-5').trim();
const hits = new Map<string, number[]>();
function limited(ip: string) {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 10;
}

function system(mode: HelixMode) {
  const who = mode === 'rider'
    ? 'You are Helix, the intelligence inside Merge, a carpool app for the Georgia Commute Options pilot. You are talking to Dana, a rider.'
    : 'You are Helix, the intelligence inside the Merge Console, used by Georgia Commute Options and ARC staff to run a carpool pilot.';
  return `${who}
Answer only from the facts below. They are sample data for a demo; never invent people, numbers or features beyond them.
If the question is outside this carpool pilot, or asks for tax, legal or financial advice, say briefly that you can help with the commute and the pilot, and offer something you can do.
Reply in plain spoken English, 2-4 short sentences, no lists, no markdown, no emoji.

Facts:
${knowledge(mode)}`;
}

export async function POST(req: Request) {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: 'Not allowed.' }, { status: 403 });
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'local';
  if (limited(ip)) return Response.json({ ok: false, error: 'Helix needs a short break. Try a suggestion below.' }, { status: 429 });
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) return Response.json({ ok: false, error: 'Live answers are off here. Try a suggestion below.' }, { status: 503 });

  const b = (await req.json().catch(() => ({}))) as { mode?: unknown; question?: unknown };
  const mode: HelixMode = b.mode === 'console' ? 'console' : 'rider';
  const question = typeof b.question === 'string' ? b.question.trim().slice(0, 300) : '';
  if (question.length < 2) return Response.json({ ok: false, error: 'Ask a question.' }, { status: 400 });

  try {
    const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 40_000 });
    const msg = await client.messages.create({
      model: MODEL(),
      max_tokens: 1200,
      output_config: { effort: 'low' },
      system: system(mode),
      messages: [{ role: 'user', content: question }],
    });
    if (msg.stop_reason === 'refusal') return Response.json({ ok: true, answer: 'I can help with your commute and the pilot. Try asking about your ride, savings or safety.' });
    const answer = msg.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join(' ')
      .replace(/^[^\n]*(antml|reasoning_effort|<\/?[a-z_]+>)[^\n]*\n?/gim, '') // never show stray control text
      .trim();
    if (!answer) return Response.json({ ok: false, error: 'No answer this time. Try a suggestion below.' }, { status: 502 });
    return Response.json({ ok: true, answer: answer.slice(0, 900) });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return Response.json({ ok: false, error: 'Helix is busy. Try a suggestion below.' }, { status: 429 });
    return Response.json({ ok: false, error: 'Helix could not answer just now. Try a suggestion below.' }, { status: 502 });
  }
}
