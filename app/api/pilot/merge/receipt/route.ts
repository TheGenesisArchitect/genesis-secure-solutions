// Reads a car-expense receipt photo for the Merge carpool demo: POST { image: base64 JPEG } returns the
// fields a driver's tax ledger needs. Public demo endpoint: same-origin only, small images, rate limited per
// visitor, nothing stored. The photo goes to Claude only to read it.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MODEL = () => (process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5').trim();
const BASE = () => (process.env.ANTHROPIC_API_BASE || 'https://api.anthropic.com').replace(/\/$/, '');
const CATEGORIES = ['fuel', 'maintenance', 'tires', 'repair', 'parking', 'car wash', 'other'] as const;
const MAX_B64 = 3_000_000;
const hits = new Map<string, number[]>();

function limited(ip: string) {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 12;
}

const PROMPT = `Read this receipt photo for a driver's car-expense ledger. Return only JSON, no other text:
{"merchant": string|null, "date": "YYYY-MM-DD"|null, "total": number|null, "gallons": number|null, "pricePerGallon": number|null,
 "category": one of ${JSON.stringify(CATEGORIES)}, "odometer": number|null, "isReceipt": boolean,
 "unsure": [names of any fields above you could not read clearly]}
Rules: total is the final amount paid. gallons and pricePerGallon only for fuel. odometer only if printed on the receipt.
Never guess a value you cannot see: use null and list it in unsure. If the photo is not a receipt, set isReceipt false.`;

export async function POST(req: Request) {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return Response.json({ ok: false, error: 'Not allowed.' }, { status: 403 });
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'local';
  if (limited(ip)) return Response.json({ ok: false, error: 'That is a lot of receipts at once. Try again in a few minutes.' }, { status: 429 });
  const key = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!key) return Response.json({ ok: false, error: 'Receipt reading is not switched on here. Enter it by hand.' }, { status: 503 });

  const b = (await req.json().catch(() => ({}))) as { image?: unknown };
  const image = typeof b.image === 'string' ? b.image.replace(/^data:image\/jpeg;base64,/, '') : '';
  if (!image || image.length > MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(image)) return Response.json({ ok: false, error: 'Send one photo, under about 2 MB.' }, { status: 400 });

  try {
    const r = await fetch(`${BASE()}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL(), max_tokens: 600,
        messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }, { type: 'text', text: PROMPT }] }],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    const j = (await r.json().catch(() => ({}))) as { content?: { type: string; text?: string }[] };
    if (!r.ok) return Response.json({ ok: false, error: 'Could not read that one. Enter it by hand.' }, { status: 502 });
    const text = (j.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
    const m = text.match(/\{[\s\S]*\}/);
    const raw = m ? (JSON.parse(m[0]) as Record<string, unknown>) : {};
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) / 1000 : null);
    const str = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
    const date = str(raw.date, 10);
    const category = CATEGORIES.includes(raw.category as (typeof CATEGORIES)[number]) ? (raw.category as string) : 'other';
    const receipt = {
      merchant: str(raw.merchant, 60),
      date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
      total: num(raw.total),
      gallons: category === 'fuel' ? num(raw.gallons) : null,
      pricePerGallon: category === 'fuel' ? num(raw.pricePerGallon) : null,
      category,
      odometer: num(raw.odometer),
      unsure: Array.isArray(raw.unsure) ? raw.unsure.filter((u): u is string => typeof u === 'string').slice(0, 8) : [],
    };
    if (raw.isReceipt === false) return Response.json({ ok: false, error: 'That does not look like a receipt. Try another photo.' }, { status: 422 });
    return Response.json({ ok: true, receipt });
  } catch {
    return Response.json({ ok: false, error: 'Reading took too long. Try again, or enter it by hand.' }, { status: 504 });
  }
}
