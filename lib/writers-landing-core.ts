// Writer's Room landing (GEN-WRITERS-021-HERO-001): the routing rules for /writers and the post-sign-in hand-off, kept
// pure (no server-only, relative imports) so scripts/test-writers.mts proves them.
//   Signed out + WRITERS_LANDING=on         -> the landing
//   Signed out + flag off                   -> /writers/join (today's behaviour; the flag flip is the release and the rollback)
//   Signed in staff + ?preview=1            -> the landing (staff preview, flag on or off)
//   Signed in anyone else                   -> the shelf, exactly as before

export type WritersEntry = 'landing' | 'shelf' | 'join';

/** WRITERS_LANDING=on (exactly "on", any case, trimmed) turns the public landing on. Anything else is off. */
export function landingFlagOn(raw: string | undefined | null): boolean {
  return (raw ?? '').trim().toLowerCase() === 'on';
}

export function writersEntry(x: { signedIn: boolean; staff: boolean; flagOn: boolean; preview: boolean }): WritersEntry {
  if (!x.signedIn) return x.flagOn ? 'landing' : 'join';
  if (x.staff && x.preview) return 'landing';
  return 'shelf';
}

/** ?preview=1 only (a string, or the first of repeated params). */
export function previewParam(v: string | string[] | undefined): boolean {
  return (Array.isArray(v) ? v[0] : v) === '1';
}

/** Where /writers/enter sends someone who just signed in through /writers/join: staff go through /go to their normal
 *  home (the console); everyone else, writers included, lands on the Writer's Room shelf, as before. */
export function afterJoin(staff: boolean): '/writers' | '/go' {
  return staff ? '/go' : '/writers';
}

/** The emailed button and the code step both hand off here (inside /writers, so safeNext accepts it). */
export const JOIN_LANDING = '/writers/enter';
