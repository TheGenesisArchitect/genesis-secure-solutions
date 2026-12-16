// Start a Helix Live voice session (the vision tour, the Studio, or voice Ask Helix on the Enterprise console and in
// agency dashboards): checks access and the daily limit, then mints a single-use, short-lived
// Gemini Live token with Helix's instructions and tools locked in. The Gemini key never reaches the browser.
// PATCH ends a session (records its length).
import { createHash } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { adminDb } from '@/lib/supabase/admin';
import { getViewer } from '@/lib/session';
import { studioSystem, BIBLE_TOOLS, BOARD_TOOLS, STUDIO_HOME_TOOLS, UNEDIT_TOOLS, type StudioFocus } from '@/lib/helix-bible';
import { packageTour, packageTourVoice, PACKAGE_TOOLS } from '@/lib/package-tour';
import { worldStats, statsLine } from '@/lib/world-stats';
import { LIVE_WS, liveSetup, liveSetupWith, pickVoice, LIVE_MODEL, SESSION_SECONDS, DAILY_SESSIONS } from '@/lib/helix-tour';
import { db as userDb } from '@/lib/supabase/server';
import { accessFor } from '@/lib/access';
import { agencyBrief } from '@/lib/helix-agency';
import { canSeeMoney, enterpriseBrief } from '@/lib/helix-enterprise';
import { agencyVoice, enterpriseVoice, threadSeed, voiceTools } from '@/lib/helix-voice';
import { actTools, formRules, formTools, helixPagesFor, lookupTools, navTools, prospectTools, voiceNavRules, type HelixPage } from '@/lib/helix-actions';
import { prospectLookupRules } from '@/lib/helix-prospects';
import { lookupRules } from '@/lib/helix-lookups';
import { actRules } from '@/lib/helix-act';
import { helixScope, openThread, threadTurns } from '@/lib/helix-thread';
import { PROGRAM_NAME } from '@/lib/programs';
import { storyLookupRules, storyTools } from '@/lib/helix-stories';
import { studioActRules, studioActTools } from '@/lib/helix-act-tools';
import { mcRules, mcTools } from '@/lib/helix-mc-tools';
import { captureRules, captureTools } from '@/lib/helix-capture-tools';
import { wsRules, wsTools } from '@/lib/helix-workstation';
import { presentVisRules, presentVisTools } from '@/lib/helix-present-tools';
import { loadMission } from '@/lib/mission';
import { loadSwis } from '@/lib/enterprise';
import { presentPayload } from '@/lib/present-apply';
import { PRESENT_SYSTEM, presentBrief } from '@/lib/helix-present';

export const dynamic = 'force-dynamic';

const KEY = () => (process.env.GEMINI_API_KEY || '').trim();

// With bidiGenerateContentSetup present (and no fieldMask), the token's setup replaces whatever the browser sends.
async function mint(setup?: unknown) {
  const now = Date.now();
  // GEMINI_API_BASE: a local stand-in for tests (never set in production).
  const res = await fetch(`${(process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com').trim()}/v1beta/auth_tokens`, {
    method: 'POST',
    headers: { 'x-goog-api-key': KEY(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + (SESSION_SECONDS + 60) * 1000).toISOString(),
      newSessionExpireTime: new Date(now + 2 * 60 * 1000).toISOString(),
      ...(setup ? { bidiGenerateContentSetup: setup } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { name?: string; error?: { message?: string } };
  return res.ok && body.name ? { token: body.name } : { error: body.error?.message ?? `HTTP ${res.status}` };
}

// The campaign and platform that brought this visitor (first-touch cookie set by RefCapture), codes only.
function campaignRef(raw?: string): { c: string | null; src: string | null } {
  try {
    const r = JSON.parse(decodeURIComponent(raw ?? '')) as { c?: unknown; src?: unknown };
    const ok = (v: unknown, re: RegExp) => (typeof v === 'string' && re.test(v) ? v : null);
    return { c: ok(r.c, /^[a-z0-9-]{2,41}$/), src: ok(r.src, /^[a-z0-9-]{1,20}$/) };
  } catch { return { c: null, src: null }; }
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { present?: boolean; voice?: string; context?: string; slug?: string; threadId?: string; focus?: { kind?: string; code?: string } };
  const voice = pickVoice(body.voice);
  const context = body.context === 'bible' || body.context === 'studio' ? 'studio' : body.context === 'enterprise' ? 'enterprise' : body.context === 'agency' ? 'agency' : body.context === 'packages' ? 'packages' : 'tour';
  // What the person is looking at in the Studio (validated: a known kind and a simple code).
  const kinds = ['home', 'bible', 'cast', 'episode', 'character', 'unedit'];
  const focus: StudioFocus = { kind: (kinds.includes(String(body.focus?.kind)) ? body.focus!.kind : body.context === 'bible' ? 'bible' : 'home') as StudioFocus['kind'], code: /^[A-Za-z0-9-]{1,36}$/.test(String(body.focus?.code ?? '')) ? body.focus!.code : undefined };
  // Local testing only: no key, a stand-in token; the test page supplies its own voice socket.
  if (!KEY() && process.env.NODE_ENV !== 'production' && process.env.HELIX_STANDIN === '1') {
    const { data: s } = await adminDb().from('helix_tour_sessions').insert({ ip_hash: 'standin', is_staff: true, model: 'standin' }).select('id').single();
    // The Studio's real setup (instructions and tools), so tests see exactly what Helix gets on each Studio page.
    const standinSetup = context === 'studio' ? liveSetupWith(await studioSystem(focus), focus.kind === 'episode' ? BOARD_TOOLS : focus.kind === 'home' ? STUDIO_HOME_TOOLS : focus.kind === 'unedit' ? UNEDIT_TOOLS : BIBLE_TOOLS, voice) : liveSetup(voice);
    return Response.json({ sessionId: s!.id, token: 'standin', wsUrl: 'wss://standin.invalid/live', setup: standinSetup, locked: true, staff: Boolean((await getViewer().catch(() => null))?.staff), maxSeconds: SESSION_SECONDS });
  }
  if (!KEY()) return Response.json({ error: 'Helix voice is not connected yet.' }, { status: 503 });
  const h = await headers();
  const ref = campaignRef((await cookies()).get('gv_ref')?.value);
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  const ipHash = createHash('sha256').update(`genovus-helix|${ip}`).digest('hex').slice(0, 32);
  const viewer = await getViewer().catch(() => null);
  const staff = Boolean(viewer?.staff);
  const db = adminDb();
  const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
  // No per-visitor limit: the link is meant to be shared and replayed. One high daily ceiling stays as a
  // runaway-spend guard (HELIX_DAILY_SESSIONS); the team's own tours never count against it.
  // The ceiling is for the public tours; signed-in Ask Helix (agency, Enterprise, Studio) doesn't use it up.
  const { count: today } = await db.from('helix_tour_sessions').select('id', { count: 'exact', head: true }).eq('is_staff', false).or('context.is.null,context.in.(tour,packages)').gte('started_at', dayStart.toISOString());
  // Ask Helix in the Studio is for the Genovus team only.
  if (context === 'studio' && !staff) return Response.json({ error: 'Ask Helix in the Studio is for the Genovus team.' }, { status: 403 });
  // Voice Ask Helix: the same brief and hard lines as typed Ask Helix, read with the viewer's own session.
  let tenantId: string | null = null;
  let setup: unknown;
  // Voice Ask Helix also gets the person's pages (to open them by voice) and the last few turns of their thread.
  let pages: HelixPage[] = [];
  const seed = async (surface: 'agency' | 'enterprise', slug?: string) => {
    const sdb = await userDb();
    const scope = await helixScope(sdb, viewer!, surface, slug);
    if ('error' in scope) return '';
    const th = await openThread(sdb, viewer!, scope, surface, body.threadId);
    return th ? threadSeed(await threadTurns(sdb, th.id, 6)) : '';
  };
  if (context === 'enterprise') {
    if (!viewer?.staff) return Response.json({ error: 'Enterprise Helix is for the Genovus team.' }, { status: 403 });
    // Presentation mode (screen-share): never the staff brief, journal or Mission Control hands. A staff ADMIN gets a
    // presentation voice session: the set-filtered presentation brief (hidden things are not in it) and one tool,
    // present_visibility, so he can hide and show things by voice while presenting. Everyone else: no voice session.
    if (body.present === true) {
      if (viewer.staff.role !== 'admin') return Response.json({ error: 'Helix answers from the presentation view while presenting.' }, { status: 403 });
      const [raw, sw] = await Promise.all([loadMission('present'), loadSwis('present')]);
      const m = raw ? (await presentPayload(raw, viewer.userId)).data : null;
      // spoken, not JSON: the typed presentation route's reply-format line does not apply to a voice session
      setup = liveSetupWith(PRESENT_SYSTEM(presentBrief(m, sw)).replace('Reply as JSON: {"answer": "<text>"}.', 'Reply aloud in plain speech.') + presentVisRules, voiceTools([...presentVisTools]), voice);
    } else {
    const brief = await enterpriseBrief(await userDb(), { money: canSeeMoney(viewer.staff.role) });
    tenantId = brief.houseId;
    pages = await helixPagesFor(viewer, 'enterprise');
    setup = liveSetupWith(enterpriseVoice(brief.text, viewer.staff.name) + voiceNavRules(pages, false) + formRules(true) + prospectLookupRules(true) + storyLookupRules(true) + studioActRules(true) + mcRules(true) + captureRules(true) + wsRules(true) + (await seed('enterprise')), voiceTools([...navTools(pages, false), ...formTools(true), ...prospectTools, ...storyTools, ...studioActTools, ...mcTools, ...captureTools, ...wsTools]), voice);
    }
  } else if (context === 'agency') {
    if (!viewer) return Response.json({ error: 'Sign in first.' }, { status: 401 });
    const m = viewer.memberships.find((x) => x.slug === body.slug);
    const t = m ? { id: m.tenantId, name: m.name, plan: m.plan } : viewer.staff ? await (await userDb()).from('tenants').select('id, name, plan').eq('slug', String(body.slug ?? '')).maybeSingle().then((r) => r.data) : null;
    if (!t) return Response.json({ error: 'Not your agency.' }, { status: 403 });
    const access = await accessFor(t.id, t.plan);
    if (!access.has('helix')) return Response.json({ error: 'Ask Helix is part of Growth.' }, { status: 403 });
    tenantId = t.id;
    pages = await helixPagesFor(viewer, 'agency', { id: t.id, slug: String(body.slug), plan: t.plan });
    setup = liveSetupWith(agencyVoice(await agencyBrief(await userDb(), t.id, t.name, PROGRAM_NAME[access.program])) + voiceNavRules(pages, true) + actRules(true) + formRules(true) + lookupRules(true) + (await seed('agency', String(body.slug))), voiceTools([...navTools(pages, true), ...actTools, ...formTools(false), ...lookupTools]), voice);
  } else if (context === 'packages') {
    // The public package tour: facts only from that package's steps (no prices), driving the page with show_step.
    const plan = ['launch', 'growth', 'premium'].includes(String(body.focus?.code)) ? (body.focus!.code as 'launch' | 'growth' | 'premium') : 'growth';
    setup = liveSetupWith(packageTourVoice(packageTour(plan)), PACKAGE_TOOLS, voice);
  } else {
    setup = context === 'studio' ? liveSetupWith(await studioSystem(focus), focus.kind === 'episode' ? BOARD_TOOLS : focus.kind === 'home' ? STUDIO_HOME_TOOLS : focus.kind === 'unedit' ? UNEDIT_TOOLS : BIBLE_TOOLS, voice) : liveSetup(voice, statsLine(await worldStats()));
  }
  if (!staff && (context === 'tour' || context === 'packages') && (today ?? 0) >= DAILY_SESSIONS()) return Response.json({ error: 'Helix has given all of today’s tours. Please come back tomorrow.' }, { status: 429 });

  // Lock Helix's instructions and tools into the token; if the service won't accept the lock, fall back to an
  // unlocked token (the browser sends the same setup), which only the Genovus team may use.
  let minted = await mint(setup);
  let locked = true;
  if ('error' in minted) {
    console.error(`[helix] locked setup refused: ${minted.error}`);
    minted = await mint();
    locked = false;
  }
  // Unlocked tokens let the browser choose the instructions, so only the Genovus team may use them.
  if (!('error' in minted) && !locked && !staff) return Response.json({ error: 'Helix’s voice is being tuned. The scripted session below shows what it does.' }, { status: 503 });
  if ('error' in minted) {
    console.error(`[helix] token refused: ${minted.error}`);
    return Response.json({ error: 'Helix couldn’t start a voice session right now.' }, { status: 502 });
  }
  const { data: s } = await db.from('helix_tour_sessions').insert({ ip_hash: ipHash, viewer_id: viewer?.userId ?? null, is_staff: staff, model: `${LIVE_MODEL()} · ${voice}${context === 'studio' ? ` · studio:${focus.kind}${focus.code ? `:${focus.code}` : ''}` : context !== 'tour' ? ` · ${context}` : ''}`, campaign: ref.c, src: ref.src, context, tenant_id: tenantId }).select('id').single();
  return Response.json({ sessionId: s!.id, token: minted.token, wsUrl: LIVE_WS, setup, voice, context, locked, staff, maxSeconds: SESSION_SECONDS, pages });
}

export async function PATCH(req: Request) {
  const { sessionId, seconds, tokens, diag } = (await req.json().catch(() => ({}))) as { sessionId?: string; seconds?: number; tokens?: number; diag?: Record<string, unknown> };
  if (!sessionId || !/^[0-9a-f-]{36}$/.test(sessionId)) return Response.json({ ok: false }, { status: 400 });
  // How the voice session ended (close code, Gemini's reason, whether audio ever came back), for diagnosis in the logs.
  if (diag) console.info(`[helix] session ${sessionId.slice(0, 8)} ended after ${Math.round(Number(seconds) || 0)}s: ${JSON.stringify(diag).slice(0, 600)}`);
  await adminDb().from('helix_tour_sessions').update({ ended_at: new Date().toISOString(), seconds: Math.max(0, Math.min(SESSION_SECONDS + 120, Math.round(Number(seconds) || 0))), tokens: Math.max(0, Math.round(Number(tokens) || 0)) || null }).eq('id', sessionId).is('ended_at', null);
  return Response.json({ ok: true });
}
