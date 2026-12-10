// Client media adapter: which private Blob objects the client door may stream for a client-visible asset. Pure.
//   - Sound Suite media (missioncontrol/media/<slug>/<file>, sonic.media/1): only a file the production's manifest lists
//     for a version that is NOT sealed by a blind set and NOT an internal control; blind letters never.
//   - Sonic Forge takes (missioncontrol/sonicforge/audio/<ID>.mp3): the registry take the client was shown.
//   - Anything else the registry names explicitly (media.key) for that asset.
import type { MediaManifest } from './sound-listen.ts';

export const SOUND_MEDIA = /^missioncontrol\/media\/([a-z0-9][a-z0-9-]{2,39})\/(.+)$/;
export function soundListenAllows(m: MediaManifest | null, key: string): boolean {
  const x = SOUND_MEDIA.exec(key);
  if (!x || !m || m.production !== x[1]) return false;
  const file = x[2];
  if (file.startsWith('blind/') || file.includes('..')) return false;
  return m.items.some((i) => !i.sealed_by && !i.internal_control && (i.files.audio?.path === file || i.files.video?.path === file));
}
export const rangeOk = (h: string | null) => (h && /^bytes=(\d{1,15}-\d{0,15}|-\d{1,15})$/.test(h.trim()) ? h.trim() : null);
