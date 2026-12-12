// Upload a script to the Writer's Room. The pilot is invite-only (lib/writers isWriter: staff, or an email on the
// access list), the same gate POST /api/writers/upload enforces; everyone else gets a warm note instead of a form.
import Link from 'next/link';
import { requireViewer } from '@/lib/session';
import { isWriter } from '@/lib/writers';
import { WritersHeader } from '@/components/writers/WritersHeader';
import { UploadForm } from '@/components/writers/UploadForm';
import '../writers.css';

export const metadata = { title: "Upload a script · Writer's Room", robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function WritersUpload() {
  const v = await requireViewer();
  const invited = await isWriter(v);
  return (
    <div className="wr">
      <WritersHeader current="upload" staff={!!v.staff} />
      <main className="wr-main" style={{ maxWidth: 820 }}>
        <div className="wr-intro">
          <p className="wr-eyebrow">Upload a script</p>
          <h1>Send us your pages.</h1>
          <p className="wr-soft">We&rsquo;ll cast every character, read it aloud and open your private Writer&rsquo;s Room. You&rsquo;ll get a receipt the moment it arrives.</p>
        </div>
        {invited ? (
          <UploadForm />
        ) : (
          <div className="wr-empty">
            <h2>The Writer&rsquo;s Room is invite-only for now.</h2>
            <p className="wr-soft" style={{ fontSize: 16, lineHeight: 1.55 }}>
              We&rsquo;re opening it to a small group of writers first. If you&rsquo;ve been invited, sign in with the email your invitation went to.
            </p>
            <Link href="/writers" className="wr-btn">Back to the Writer&rsquo;s Room</Link>
          </div>
        )}
      </main>
    </div>
  );
}
