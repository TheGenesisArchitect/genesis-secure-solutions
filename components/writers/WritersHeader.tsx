// The Writer's Room top bar: the real Genovus wordmark (GEN·egg·VUS, components/Wordmark), the room label and nav.
import Link from 'next/link';
import { Wordmark } from '@/components/Wordmark';

/** `quiet`: invited / pilot writers keep one way to submit (the nav link), not a second primary button. */
export function WritersHeader({ current, label, staff, quiet }: { current: 'dashboard' | 'room' | 'upload'; label?: string; staff?: boolean; quiet?: boolean }) {
  return (
    <header className="wr-top">
      <Link href="/writers" className="wr-brand" aria-label="Genovus Writer's Room, your projects">
        <Wordmark size={22} />
        <small>{label ? `Writer's Room · ${label}` : "Writer's Room"}</small>
      </Link>
      <nav className="wr-nav" aria-label="Writer's Room">
        <Link href="/writers" aria-current={current === 'dashboard' ? 'page' : undefined}>Your projects</Link>
        <Link href="/writers/upload" aria-current={current === 'upload' ? 'page' : undefined}>Submit a script</Link>
        {staff ? <Link href="/console/writers">Production (team)</Link> : null}
      </nav>
      <div className="wr-top-actions">
        {current !== 'upload' && !quiet ? <Link href="/writers/upload" className="wr-btn primary small">+ Submit a script</Link> : null}
        <form action="/auth/signout" method="post">
          <input type="hidden" name="to" value="/writers" />
          <button type="submit" className="wr-btn ghost small">Sign out</button>
        </form>
      </div>
    </header>
  );
}
