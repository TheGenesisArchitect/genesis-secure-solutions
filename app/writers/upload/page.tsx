// Submit a script to the Writer's Room. Any signed-in person may submit to their own account (created here on first
// visit); Tier 1 allows 3 submissions. At the limit this page shows the upgrade prompt, and the server refuses the
// upload regardless (lib/writers-account-handlers.ts). Signed-out visitors go to /writers/join.
import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/session';
import { writerView } from '@/lib/writers-accounts';
import { ensureAccount } from '@/lib/writers-account-handlers';
import { accountDeps } from '@/lib/writers-accounts-deps';
import { WritersHeader } from '@/components/writers/WritersHeader';
import { SubmitScript } from '@/components/writers/SubmitScript';
import { UpgradePrompt } from '@/components/writers/UpgradePrompt';
import { Helix } from '@/components/writers/Helix';
import { SUGGEST, UPLOAD_LINE } from '@/lib/writers-helix';
import '../writers.css';

export const metadata = { title: "Submit a script · Writer's Room", robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function WritersSubmit() {
  const v = await getViewer();
  if (!v) redirect('/writers/join');
  const acct = await ensureAccount(v.email, accountDeps).catch(() => null);
  const view = acct ? writerView(acct.value, Date.now()) : null;
  return (
    <div className="wr">
      <WritersHeader current="upload" staff={!!v.staff} />
      <main className="wr-main" id="main" style={{ maxWidth: 820 }}>
        <div className="wr-intro">
          <p className="wr-eyebrow">Submit a script</p>
          <h1>Send us your pages.</h1>
          <p className="wr-soft">We&rsquo;ll read it, cast every character, perform the table read and open a private room for your production. You&rsquo;ll see each step as it happens.</p>
        </div>
        <Helix surface="upload" line={UPLOAD_LINE} suggest={SUGGEST.upload} />
        {!acct || !view ? (
          <div className="wr-alert" role="alert">We couldn&rsquo;t open your account just now. Please refresh in a moment; nothing has been lost.</div>
        ) : view.used >= view.quota ? (
          <UpgradePrompt quota={view.quota} requested={view.upgradeRequested} />
        ) : (
          <SubmitScript accountId={acct.value.accountId} used={view.used} quota={view.quota} upgradeRequested={view.upgradeRequested} />
        )}
      </main>
    </div>
  );
}
