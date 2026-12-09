// Server glue: the presentation payload for a viewer = the staff snapshot's presentation projections (named,
// all-aliased, internal) filtered by the viewer's active presentation set (lib/present-sets.ts). If the private
// snapshot predates the projections, the legacy aliased showcase is served unchanged (safe, older behaviour).
import { loadMission, type MissionState } from '@/lib/mission';
import { activeSet, applyPresentSet, presentMap, type PresentBlocks, type PresentSetsDoc } from '@/lib/present-sets';
import { loadSets } from '@/lib/present-sets-store';

export async function presentPayload(show: MissionState, userId: string, docIn?: PresentSetsDoc): Promise<{ data: MissionState; tag: string }> {
  const [doc, staff] = await Promise.all([docIn ?? loadSets(userId), loadMission('staff')]);
  const blocks = staff?.present_blocks as PresentBlocks | undefined;
  if (!staff || !blocks || blocks.schema !== 'present.blocks/1') return { data: show, tag: 'legacy' };
  const set = activeSet(doc);
  return { data: applyPresentSet(staff, blocks, set, presentMap(staff), doc.rev), tag: `${doc.rev}-${set?.id ?? 'none'}-${staff.generated_at}` };
}
