// Mission Control (GEN-ENTERPRISE-ORCHESTRATION-004): the Genovus Enterprise control plane. Every production in one
// live room, from real records. Staff only; the client component polls /api/console/mission.
import { ConsoleShell } from '@/components/ConsoleShell';
import { requireStaff } from '@/lib/session';
import { MissionControl } from '@/components/mission/MissionControl';

export const metadata = { title: 'Mission Control' };
export const dynamic = 'force-dynamic';

export default async function MissionPage() {
  await requireStaff();
  return (
    <ConsoleShell title="Mission Control" crumbs={[{ href: '/console', label: 'Enterprise' }, { label: 'Mission Control' }]}>
      <MissionControl />
    </ConsoleShell>
  );
}
