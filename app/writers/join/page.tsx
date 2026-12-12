// Writer's Room front door: create an account (or sign back in) with only an email. We email a "Continue" button and
// a code (the same email as /signin), then the writer lands in their own workspace at /writers. Throttled server-side
// (lib/writers-signup-core.ts). Already signed in -> straight to /writers.
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { getViewer } from '@/lib/session';
import { supabaseConfigured } from '@/lib/supabase/env';
import { writerSignUp, writerVerify } from '@/lib/writers-signup';
import { ResendButton } from '@/components/ResendButton';
import { Wordmark } from '@/components/Wordmark';
import '../writers.css';

export const metadata = { title: "Join the Writer's Room", robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

const MESSAGES: Record<string, { kind: 'ok' | 'err'; text: string }> = {
  sent: { kind: 'ok', text: 'Check your inbox: we sent a button and a code. Either one opens your Writer’s Room.' },
  invalid: { kind: 'err', text: 'Enter a valid email address.' },
  code: { kind: 'err', text: 'That code didn’t work. Check it, or send a new one.' },
  wait: { kind: 'err', text: 'We just sent one. Give it a few seconds to arrive before asking again.' },
  slow: { kind: 'err', text: 'Too many tries for now. Please wait a little while, then try again.' },
  expired: { kind: 'err', text: 'Start again by entering your email.' },
};

export default async function WritersJoin({ searchParams }: { searchParams: Promise<{ e?: string; step?: string }> }) {
  const sp = await searchParams;
  if (await getViewer()) redirect('/writers');
  const jar = await cookies();
  const pending = jar.get('gv_pending')?.value;
  const remembered = jar.get('gv_email')?.value ?? '';
  const codeStep = sp.step === 'code' && !!pending;
  const msg = sp.e ? MESSAGES[sp.e] : undefined;
  return (
    <div className="wr wr-join">
      <main className="wr-join-main" id="main">
        <section className="wr-join-card" aria-labelledby="wr-join-h">
          <Link href="/" className="wr-join-brand" aria-label="Genovus home"><Wordmark size={26} /></Link>
          <p className="wr-eyebrow">Writer&rsquo;s Room</p>
          <h1 id="wr-join-h">{codeStep ? 'Check your email' : 'Hear your script come alive.'}</h1>
          {msg ? <div className={msg.kind === 'err' ? 'wr-alert' : 'wr-note'} role={msg.kind === 'err' ? 'alert' : 'status'}>{msg.text}</div> : null}
          {!supabaseConfigured() ? (
            <div className="wr-alert" role="alert">Sign-up isn&rsquo;t available in this environment yet.</div>
          ) : codeStep ? (
            <>
              <p className="wr-soft">We sent an email to <b>{pending}</b>. Tap <b>Continue to Genovus</b> in it, or type the code here.</p>
              <form action={writerVerify} className="wr-form plain">
                <label className="wr-field" htmlFor="wr-code">
                  <span>Code from the email</span>
                  <input id="wr-code" className="wr-input wr-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,12}" maxLength={12} required autoFocus />
                </label>
                <button className="wr-btn primary" type="submit">Open my Writer&rsquo;s Room</button>
              </form>
              <form action={writerSignUp} className="wr-join-row">
                <input type="hidden" name="email" value={pending} />
                <a href="/writers/join">Use a different email</a>
                <ResendButton seconds={25} />
              </form>
            </>
          ) : (
            <>
              <p className="wr-soft">Your script, cast and performed as a full table read, in a private room that&rsquo;s yours alone. Start with just your email: no password to remember.</p>
              <form action={writerSignUp} className="wr-form plain">
                <label className="wr-field" htmlFor="wr-email">
                  <span>Your email</span>
                  <input id="wr-email" className="wr-input" type="email" name="email" autoComplete="email" required maxLength={200} defaultValue={remembered} autoFocus />
                </label>
                <button className="wr-btn primary" type="submit">Email me a code</button>
              </form>
              <p className="wr-muted" style={{ fontSize: 13, margin: 0 }}>New or returning, it&rsquo;s the same step. Your first 3 scripts are included.</p>
            </>
          )}
          <ul className="wr-join-points">
            <li>You own your script, always.</li>
            <li>Never used to train a model.</li>
            <li>Private to you and the team preparing your read.</li>
          </ul>
        </section>
      </main>
    </div>
  );
}
