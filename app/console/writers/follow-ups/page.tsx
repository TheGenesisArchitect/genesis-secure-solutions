// The Writer's Room work queue (staff): across every room, what writers have answered and we have not acted on, what is
// waiting on them, and the follow-up questions to send. Data and actions: /api/writers/questions.
import { ConsoleShell } from '@/components/ConsoleShell';
import { requireStaff } from '@/lib/session';
import { FollowUps } from '@/components/writers/FollowUps';

export const metadata = { title: 'Writer work queue', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function FollowUpsPage() {
  await requireStaff();
  return (
    <ConsoleShell title="Writer work queue" crumbs={[{ href: '/console', label: 'Console' }, { href: '/console/writers', label: 'Writers' }, { label: 'Work queue' }]}>
      <FollowUps />
    </ConsoleShell>
  );
}
