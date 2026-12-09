// Genovus Enterprise in the FORGED signature (GEN-FORGED-007, first slice). Staff only. The classic console and
// /console/mission stay untouched: this route is the feature flag and the rollback is simply not linking to it.
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/session';
import { ROOMS, roomById } from '@/lib/enterprise';
import { EnterpriseWorld } from '@/components/enterprise/EnterpriseWorld';
import '../forged.css';
import '../workstation.css';
import '../helix-rail.css';

export const metadata = { title: 'Genovus Enterprise' };
export const dynamic = 'force-dynamic';

export default async function EnterprisePage({ params }: { params: Promise<{ room?: string[] }> }) {
  const viewer = await requireStaff();
  const { room } = await params;
  const id = room?.[0] ?? 'mission';
  if (room && (room.length > 1 || !roomById(id))) notFound();
  return <EnterpriseWorld rooms={ROOMS} room={id} uid={viewer.userId} />;
}
