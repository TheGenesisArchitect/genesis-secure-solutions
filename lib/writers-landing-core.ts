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

/** After sign-in (P0 welcome, 2026-12-13): a writer (never staff) with exactly ONE room lands straight in it; with
 *  none or several they get the shelf. `roomIds` = access.json grants + released rooms in their own account. */
export function writerRoomLanding(staff: boolean, roomIds: string[]): string | null {
  if (staff) return null;
  const ids = [...new Set(roomIds.filter((x) => typeof x === 'string' && /^[a-z0-9]{10,32}$/.test(x)))];
  return ids.length === 1 ? `/writers/${ids[0]}` : null;
}

/** The shelf for an invited / pilot writer (rooms given to them, nothing they submitted themselves) hides the
 *  submission meter and the shelf's own Submit button; the header keeps the one way to submit. */
export function shelfChrome(x: { staff: boolean; ownProjects: number; rooms: number }): { planMeter: boolean; shelfSubmit: boolean } {
  const pilot = !x.staff && x.ownProjects === 0 && x.rooms > 0;
  return { planMeter: !pilot, shelfSubmit: !pilot };
}
