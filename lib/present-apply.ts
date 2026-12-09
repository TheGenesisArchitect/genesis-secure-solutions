// Server glue: the presentation projection filtered by the viewer's active presentation set (lib/present-sets.ts).
import { loadMission, type MissionState } from '@/lib/mission';
import { activeSet, applyPresentSet, presentMap } from '@/lib/present-sets';
import { loadSets } from '@/lib/present-sets-store';

export async function presentPayload(show: MissionState, userId: string): Promise<{ data: MissionState; tag: string }> {
  const [doc, staff] = await Promise.all([loadSets(userId), loadMission('staff')]);
  const set = activeSet(doc);
  return { data: applyPresentSet(show, set, presentMap(staff), doc.rev), tag: `${doc.rev}-${set?.id ?? 'none'}-${staff?.generated_at ?? ''}` };
}
