// The real I/O behind the Sound Suite media + listen/score handlers (server only): session, private Blob, the
// operator's presentation set, the Mission Control inbox.
import { get, put } from '@vercel/blob';
import { getViewer } from '@/lib/session';
import { loadMission } from '@/lib/mission';
import { activeSet, presentMap } from '@/lib/present-sets';
import { loadSets } from '@/lib/present-sets-store';
import { inboxPath, itemId } from '@/lib/helix-mc-tools';
import { presentAllows } from '@/lib/sound-listen';
import type { Deps } from '@/lib/sound-listen-handlers';
import { isSubmitted, loadManifest, loadReveal, loadSubmission, saveSubmission } from '@/lib/sound-listen-store';

export const realDeps: Deps = {
  viewer: async () => { const v = await getViewer(); return v ? { userId: v.userId, staff: v.staff } : null; },
  manifest: loadManifest, submitted: isSubmitted, submission: loadSubmission, save: saveSubmission, reveal: loadReveal,
  blob: async (key, range) => (await get(key, { access: 'private', useCache: false, ...(range ? { headers: { range } } : {}) })) as never,
  presentAllows: async (userId, slug, tag) => {
    const [doc, staff] = await Promise.all([loadSets(userId), loadMission('staff')]);
    return presentAllows(activeSet(doc), presentMap(staff), slug, tag);
  },
  inbox: async (item) => { await put(inboxPath(String(item.id)), JSON.stringify(item), { access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false }); },
  itemId,
};
