// Writer's Room funnel events (first-party only, GEN-WRITERS-021-HERO-001): the allowlist and sanitizer, pure so
// scripts/test-writers.mts proves them. An event is a name, an anonymous session id and at most a couple of fixed,
// enumerated properties. Nothing else survives: no script content, titles, emails, file names, URLs or free text.
//   landing_view           client  the landing rendered (preview: staff ?preview=1)
//   hero_play              client  "Watch the Film" opened (film: whether a film is configured yet)
//   audition_play          client  a ContextAudition card tapped (context: Affection | Betrayal | Threat; ready)
//   cta_click              client  an Enter / join control (where: hero | nav | access)
//   auth_complete          server  signed in through /writers/join (lands on /writers/enter)
//   first_script_activated server  a project became "received" (finalize)

export const CLIENT_EVENTS = ['landing_view', 'hero_play', 'audition_play', 'cta_click'] as const;
export const SERVER_EVENTS = ['auth_complete', 'first_script_activated'] as const;
export type EventName = (typeof CLIENT_EVENTS)[number] | (typeof SERVER_EVENTS)[number];

export const AUDITION_CONTEXTS = ['Affection', 'Betrayal', 'Threat'] as const;
export type AuditionContext = (typeof AUDITION_CONTEXTS)[number];
export const CTA_WHERE = ['hero', 'nav', 'access'] as const;

/** The anonymous session id: 32 lowercase hex characters, random per browser session. Nothing derived from a person. */
export const SID = /^[0-9a-f]{32}$/;
export const SID_COOKIE = 'gv_as';
export const EVENT_MAX_BYTES = 1024;

export type CleanEvent = {
  schema: 'writers.event/1';
  event: EventName;
  sid: string | null;
  at: string;
  props: Record<string, string | boolean>;
};

const has = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** The only properties each event may carry. Each value is checked against a fixed set; anything else is dropped. */
function cleanProps(event: EventName, raw: unknown): Record<string, string | boolean> {
  const p = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const out: Record<string, string | boolean> = {};
  if (event === 'audition_play') {
    if (has(AUDITION_CONTEXTS, p.context)) out.context = p.context;
    if (typeof p.ready === 'boolean') out.ready = p.ready;
  } else if (event === 'cta_click') {
    if (has(CTA_WHERE, p.where)) out.where = p.where;
  } else if (event === 'hero_play') {
    if (typeof p.film === 'boolean') out.film = p.film;
  } else if (event === 'landing_view') {
    if (p.preview === true) out.preview = true;
  }
  return out;
}

export function cleanSid(raw: unknown): string | null {
  return typeof raw === 'string' && SID.test(raw) ? raw : null;
}

/** A browser-sent event (body text as received). null = refuse: unknown or server-only name, bad JSON, too large,
 *  a required property missing (audition_play without a known context). */
export function sanitizeClientEvent(bodyText: string, nowMs: number): CleanEvent | null {
  if (typeof bodyText !== 'string' || !bodyText || new TextEncoder().encode(bodyText).length > EVENT_MAX_BYTES) return null;
  let b: unknown;
  try { b = JSON.parse(bodyText); } catch { return null; }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  const r = b as Record<string, unknown>;
  if (!has(CLIENT_EVENTS, r.event)) return null;
  const props = cleanProps(r.event, r.props);
  if (r.event === 'audition_play' && !props.context) return null;
  return { schema: 'writers.event/1', event: r.event, sid: cleanSid(r.sid), at: new Date(nowMs).toISOString(), props };
}

/** A server-side event (auth_complete, first_script_activated): no properties at all, only the anonymous sid. */
export function serverEvent(event: (typeof SERVER_EVENTS)[number], sid: string | null, nowMs: number): CleanEvent {
  return { schema: 'writers.event/1', event, sid: cleanSid(sid), at: new Date(nowMs).toISOString(), props: {} };
}

/** The anonymous sid from a Cookie header (gv_as), or null. */
export function sidFromCookieHeader(cookie: string | null | undefined): string | null {
  if (!cookie) return null;
  for (const part of cookie.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === SID_COOKIE) return cleanSid(v.join('='));
  }
  return null;
}

/** Private Blob key: one object per event, grouped by UTC day. rand = 16 hex. */
export function eventKey(e: CleanEvent, rand: string): string {
  return `writers/events/${e.at.slice(0, 10)}/${e.at.replace(/[:.]/g, '-')}-${e.event}-${rand}.json`;
}

/** Best-effort per-instance throttle for the unauthenticated endpoint: at most `max` events per key per window. */
export function makeThrottle(max = 60, windowMs = 10 * 60_000) {
  const seen = new Map<string, number[]>();
  return (key: string, nowMs: number): boolean => {
    const recent = (seen.get(key) ?? []).filter((t) => nowMs - t < windowMs);
    if (recent.length >= max) { seen.set(key, recent); return false; }
    recent.push(nowMs);
    seen.set(key, recent);
    if (seen.size > 5000) for (const [k, ts] of seen) if (!ts.some((t) => nowMs - t < windowMs)) seen.delete(k);
    return true;
  };
}
