// Writer's Room landing media (GEN-WRITERS-021-HERO-001). Nothing is faked: until a URL is configured the page shows
// the honest state ("Film coming soon", "Performances recording") and works fully without media. URLs must be
// same-origin paths (e.g. /writers/landing/film.mp4 under public/, or a same-origin streaming route). Raw private Blob
// URLs are refused: they need signed access, and a signed link expires, so it can't live in an env var.
//   WRITERS_HERO_LOOP_URL        12 s muted hero loop (poster shows until it can play; never on reduced motion / slow nets)
//   WRITERS_FILM_URL             the 60 s film; WRITERS_FILM_CAPTIONS_URL (WebVTT) and WRITERS_FILM_TRANSCRIPT_URL
//   WRITERS_AUDITION_AFFECTION_URL / _BETRAYAL_URL / _THREAT_URL   the three takes of "I knew you'd come back."
import 'server-only';
import type { AuditionContext } from './writers-events-core';

export type LandingMedia = {
  heroLoop: string | null;
  film: { src: string; captions: string | null; transcript: string | null } | null;
  takes: Record<AuditionContext, string | null>;
};

const url = (v: string | undefined): string | null => {
  const s = (v ?? '').trim();
  return /^\/[^/\\]/.test(s) && !s.includes('..') && !s.includes('\\') ? s : null;
};

export function landingMedia(): LandingMedia {
  const film = url(process.env.WRITERS_FILM_URL);
  return {
    heroLoop: url(process.env.WRITERS_HERO_LOOP_URL),
    film: film ? { src: film, captions: url(process.env.WRITERS_FILM_CAPTIONS_URL), transcript: url(process.env.WRITERS_FILM_TRANSCRIPT_URL) } : null,
    takes: {
      Affection: url(process.env.WRITERS_AUDITION_AFFECTION_URL),
      Betrayal: url(process.env.WRITERS_AUDITION_BETRAYAL_URL),
      Threat: url(process.env.WRITERS_AUDITION_THREAT_URL),
    },
  };
}
