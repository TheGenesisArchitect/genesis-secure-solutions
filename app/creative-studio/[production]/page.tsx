import { requireViewer } from '@/lib/session';
import { clientContext } from '@/lib/client-workspace-server';
import { CreativeStudio } from '@/components/creative-studio/CreativeStudio';
import { NoStudio } from '@/components/creative-studio/NoStudio';
import '../creative-studio.css';

export const metadata = { title: 'Creative Studio' };
export const dynamic = 'force-dynamic';

export default async function CreativeStudioProduction({ params, searchParams }: { params: Promise<{ production: string }>; searchParams: Promise<{ as?: string }> }) {
  await requireViewer();
  const [{ production }, sp] = await Promise.all([params, searchParams]);
  const as = sp.as?.slice(0, 40) ?? null;
  const { ctx } = await clientContext(as);
  if (!ctx) return <NoStudio />;
  return <CreativeStudio as={ctx.asStaff || as ? ctx.account.key : null} production={/^[a-z0-9][a-z0-9-]{0,39}$/.test(production) ? production : '-'} />;
}
