// The Writer's Room landing (GEN-WRITERS-021-HERO-001 v1.0, "Landing Page & Cinematic Hero") for signed-out visitors
// at /writers. Server-rendered; the only client JS is the beacon, the film dialog, the audition player and the
// (optional) hero loop. Every product claim here is something the Writer's Room does today, or is marked as coming.
import Link from 'next/link';
import { Wordmark } from '@/components/Wordmark';
import { supabaseConfigured } from '@/lib/supabase/env';
import { writerSignUp } from '@/lib/writers-signup';
import type { LandingMedia } from '@/lib/writers-landing-media';
import { HeroPoster } from './HeroPoster';
import { HeroLoop } from './HeroLoop';
import { FilmDialog } from './FilmDialog';
import { ContextAudition } from './ContextAudition';
import { LandingBeacon } from './LandingBeacon';

type Step = { name: string; today: string; coming?: string; art: React.ReactNode };

const JOURNEY: Step[] = [
  {
    name: 'Write',
    today: 'Send your pages as PDF, Final Draft, Fountain or Word, up to 50 MB. A fingerprinted receipt confirms exactly what arrived.',
    art: (
      <div className="ui ui-write">
        <span className="ui-row"><b>Your script</b><i>PDF · FDX · Fountain · DOCX</i></span>
        <span className="ui-step done">Received</span>
        <span className="ui-step done">Verified and fingerprinted</span>
        <span className="ui-hash">SHA-256 · 9f3c…e21a</span>
      </div>
    ),
  },
  {
    name: 'Cast',
    today: 'We read every page and cast a voice for each character from your own words. Meet the cast with a sample from each voice.',
    coming: 'Casting Studio: audition and choose the voices yourself.',
    art: (
      <div className="ui ui-cast">
        {['Character one', 'Character two', 'Character three'].map((c, k) => (
          <span key={c} className="ui-row"><span className="ui-dot" data-k={k} /> <b>{c}</b><span className="ui-pill">▶ Voice</span></span>
        ))}
      </div>
    ),
  },
  {
    name: 'Direct',
    today: 'Every fix we make so a line reads right is listed for you. Answer “Looks right” or “Change it” with a note, and we take your direction.',
    coming: 'Per-line direction: set the intent and pace of any line yourself.',
    art: (
      <div className="ui ui-direct">
        <span className="ui-row"><b>Line 42</b><i>Scene 3</i></span>
        <span className="ui-note">Read as written, with the pause you marked.</span>
        <span className="ui-btns"><span className="ui-b on">Looks right</span><span className="ui-b">Change it</span></span>
      </div>
    ),
  },
  {
    name: 'Listen',
    today: 'Your whole script, performed aloud scene by scene, with the page following along line by line as it plays.',
    art: (
      <div className="ui ui-listen">
        <span className="ui-player"><span className="ui-pp">▶</span><span className="ui-track"><i /></span><span className="ui-t">12:04</span></span>
        <span className="ui-line">Rain on the glass.</span>
        <span className="ui-line on">I knew you&rsquo;d come back.</span>
        <span className="ui-line">He doesn&rsquo;t answer.</span>
      </div>
    ),
  },
  {
    name: 'Refine',
    today: 'Confirm each fix, choose your cover, and keep the production in its own private room, ready when you are.',
    art: (
      <div className="ui ui-refine">
        <span className="ui-covers"><span className="c a on">A</span><span className="c b">B</span><span className="c z">C</span></span>
        <span className="ui-row"><b>Fixes confirmed</b><i>3 of 3</i></span>
      </div>
    ),
  },
];

const PROMISES = [
  { t: 'You own your script.', d: 'Sending it to us changes nothing about that. Always yours.' },
  { t: 'Never used to train a model.', d: 'Your pages are read for your production and nothing else.' },
  { t: 'Private to you and the team.', d: 'Only you and the people preparing your read can see it.' },
  { t: 'Delete any time.', d: 'Ask, and your script and its production are removed.' },
];

const PLANS = [
  { name: 'Tier 1', d: '3 scripts, each cast, performed and given its own room.' },
  { name: 'Studio', d: 'More scripts on one account. Details on request.' },
  { name: 'Production', d: 'Details on request.' },
];

function JoinCard() {
  if (!supabaseConfigured()) {
    return (
      <div className="wrl-join">
        <Link href="/writers/join" className="wrl-btn primary big" data-cta="access">Enter the Writers Room</Link>
      </div>
    );
  }
  return (
    <form action={writerSignUp} className="wrl-join" data-cta="access">
      <label htmlFor="wrl-email">Your email</label>
      <input id="wrl-email" className="wrl-input" type="email" name="email" autoComplete="email" required maxLength={200} placeholder="you@example.com" />
      <button className="wrl-btn primary big" type="submit">Enter the Writers Room</button>
      <p className="wrl-small">No password. We email you a code and a button; either one opens your room. New or returning, it&rsquo;s the same step.</p>
    </form>
  );
}

export function WritersLanding({ media, preview }: { media: LandingMedia; preview: boolean }) {
  return (
    <div className="wrl">
      <a href="#main" className="wrl-skip">Skip to content</a>
      <LandingBeacon preview={preview} />
      <header className="wrl-top">
        <Link href="/writers" className="wrl-brand" aria-label="Genovus Writer's Room">
          <Wordmark size={24} />
          <small>Writer&rsquo;s Room</small>
        </Link>
        <nav aria-label="Writer's Room">
          {preview ? <span className="wrl-preview">Staff preview</span> : null}
          <Link href="/writers/join" className="wrl-btn ghost small" data-cta="nav">Sign in</Link>
        </nav>
      </header>

      <main id="main">
        <section className="wrl-hero" aria-labelledby="wrl-hero-h">
          <div className="wrl-hero-copy">
            <p className="wrl-eyebrow">The next era of storytelling</p>
            <h1 id="wrl-hero-h">Don&rsquo;t just write your story. <em>Experience it.</em></h1>
            <p className="wrl-lede">Turn your screenplay into an expressive table read. Cast your characters. Direct their performances. Hear your story take shape.</p>
            <div className="wrl-ctas">
              <a href="#access" className="wrl-btn primary big" data-cta="hero">Enter the Writers Room</a>
              <FilmDialog film={media.film} />
            </div>
          </div>
          <div className="wrl-hero-art">
            <HeroPoster />
            <HeroLoop src={media.heroLoop} />
          </div>
        </section>

        <section className="wrl-sec wrl-audition" aria-labelledby="wrl-aud-h">
          <p className="wrl-eyebrow">The signature moment</p>
          <h2 id="wrl-aud-h">Same words. Same voice.<br />Three different stories.</h2>
          <p className="wrl-line" aria-hidden="true">&ldquo;I knew you&rsquo;d come back.&rdquo;</p>
          <p className="sr-only">One line, &ldquo;I knew you&rsquo;d come back,&rdquo; performed in three contexts.</p>
          <ContextAudition takes={media.takes} />
          <p className="wrl-honest">These are directed performances: our team directed each take from the context on its card. Story-aware direction by Narrative Intelligence is still in testing, and isn&rsquo;t what you&rsquo;re hearing here.</p>
        </section>

        <section className="wrl-sec" aria-labelledby="wrl-journey-h">
          <p className="wrl-eyebrow">Your script, start to premiere</p>
          <h2 id="wrl-journey-h">Write. Cast. Direct. Listen. Refine.</h2>
          <ol className="wrl-journey" role="list">
            {JOURNEY.map((s, k) => (
              <li key={s.name} className="wrl-stepcard">
                <div className="wrl-art" aria-hidden="true">{s.art}</div>
                <div className="wrl-stepbody">
                  <span className="wrl-num">{String(k + 1).padStart(2, '0')}</span>
                  <h3>{s.name}</h3>
                  <p><span className="wrl-tag is-today">Today</span> {s.today}</p>
                  {s.coming ? <p className="wrl-coming"><span className="wrl-tag is-soon">Coming</span> {s.coming}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="wrl-sec wrl-trust" aria-labelledby="wrl-trust-h">
          <div className="wrl-trust-head">
            <p className="wrl-eyebrow">What you get</p>
            <h2 id="wrl-trust-h">Your story stays yours.</h2>
          </div>
          <ul className="wrl-promises" role="list">
            {PROMISES.map((p) => <li key={p.t}><b>{p.t}</b><span>{p.d}</span></li>)}
          </ul>
          <ul className="wrl-plans" role="list" aria-label="Plans">
            {PLANS.map((p) => <li key={p.name}><b>{p.name}</b><span>{p.d}</span></li>)}
          </ul>
          <p className="wrl-small">Every writer starts on Tier 1. Move up from your shelf whenever you need more room.</p>
        </section>

        <section className="wrl-sec wrl-access" id="access" aria-labelledby="wrl-access-h" tabIndex={-1}>
          <h2 id="wrl-access-h">Your story is waiting to be heard.</h2>
          <JoinCard />
        </section>

        <p className="wrl-close"><Wordmark size={40} /> <span>Just Knows.</span></p>
      </main>

      <footer className="wrl-foot">
        <span>© Genesis Secure Solutions LLC</span>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
      </footer>
    </div>
  );
}
