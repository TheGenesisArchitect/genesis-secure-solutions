'use client';
// The landing's first-party beacon: POST /api/writers/events (same origin, keepalive so it survives navigation).
// The only identifier is an anonymous random session id (gv_as, a session cookie: gone when the browser closes), so
// the server can tie auth_complete / first_script_activated to the same visit. No third parties, no personal data.
import type { EventName } from '@/lib/writers-events-core';

const COOKIE = 'gv_as';

export function sessionId(): string {
  const m = /(?:^|;\s*)gv_as=([0-9a-f]{32})(?:;|$)/.exec(document.cookie);
  if (m) return m[1];
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  const id = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  document.cookie = `${COOKIE}=${id}; Path=/; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
  return id;
}

export function track(event: Exclude<EventName, 'auth_complete' | 'first_script_activated'>, props: Record<string, string | boolean> = {}): void {
  try {
    const body = JSON.stringify({ event, sid: sessionId(), props });
    fetch('/api/writers/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true, credentials: 'same-origin' }).catch(() => {});
  } catch { /* analytics never breaks the page */ }
}
