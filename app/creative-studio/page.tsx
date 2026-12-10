// Creative Studio (client door of the Client Workspace): signed-in client members of an account's tenant. Existing
// sign-in only; staff may open ?as=<account> as a read-only preview of exactly what that client sees.
import { requireViewer } from '@/lib/session';
import { clientContext } from '@/lib/client-workspace-server';
import { CreativeStudio } from '@/components/creative-studio/CreativeStudio';
import { NoStudio } from '@/components/creative-studio/NoStudio';
import './creative-studio.css';

export const metadata = { title: 'Creative Studio' };
export const dynamic = 'force-dynamic';

export default async function CreativeStudioHome({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  await requireViewer();
  const as = (await searchParams).as?.slice(0, 40) ?? null;
  const { ctx } = await clientContext(as);
  if (!ctx) return <NoStudio />;
  return <CreativeStudio as={ctx.asStaff || as ? ctx.account.key : null} production={null} />;
}
