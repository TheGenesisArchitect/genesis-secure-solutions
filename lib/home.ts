// Where a signed-in person lands (pure, no server-only, so scripts/test-writers.mts can prove the landing rules).
// lib/session.ts re-exports it; behaviour is unchanged from when it lived there.
import type { Viewer } from './session.ts';

/** Where a signed-in person lands: staff in the console, agencies in their dashboard, networks in theirs. */
export function homeFor(v: Viewer): string {
  if (v.staff) return '/console';
  if (v.memberships.length) return `/app/${v.memberships[0].slug}`;
  if (v.networks.length) return '/network';
  return '/signin?e=no-access';
}
