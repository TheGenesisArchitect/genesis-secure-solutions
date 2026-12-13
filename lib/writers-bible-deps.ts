// The real I/O behind the Character Bible handlers (server only): the room's deps, the read-along script from private
// Blob, next/server after() for the build (it runs inside /api/writers/bible's maxDuration), and the Claude call.
import 'server-only';
import { after } from 'next/server';
import { realDeps } from '@/lib/writers-deps';
import { mediaKey, parseScript } from '@/lib/writers-core';
import type { BibleDeps } from '@/lib/writers-bible-handlers';
import { bibleClaude } from '@/lib/writers-bible-claude';

export const bibleDeps: BibleDeps = {
  viewer: realDeps.viewer, canOpen: realDeps.canOpen, canEdit: realDeps.canEdit, manifest: realDeps.manifest, readState: realDeps.readState,
  readStateTagged: realDeps.readStateTagged, writeStateIf: realDeps.writeStateIf,
  script: async (m) => {
    const path = m.read.script?.path;
    if (!path) return null;
    try {
      const r = await realDeps.blob(mediaKey(m.roomId, path), null);
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      return parseScript(JSON.parse(await new Response(r.stream).text()));
    } catch {
      return null;
    }
  },
  schedule: (job) => after(job),
  call: bibleClaude,
};
