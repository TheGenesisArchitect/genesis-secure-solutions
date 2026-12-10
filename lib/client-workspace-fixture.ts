// SYNTHETIC client-workspace fixture (client-neutral; no real client, production or person). Used by the security
// tests, the dev render check (CLIENT_WS_FIXTURE=1, never production) and the staff room in presentation mode
// (the presentation replica rule: full UI, sample data). Shape = the real asset + tool registry (genovus.registry/1).
import type { Registry } from './production-registry.ts';

export const FIXTURE_AS_OF = '2026-12-09T20:00:00Z';
export const FIXTURE_REGISTRY: Registry = {
  schema: 'genovus.registry/1', generated_at: FIXTURE_AS_OF,
  accounts: [
    { key: 'northwind-pictures', name: 'Northwind Pictures', tenant_slug: 'fixture-northwind', productions: ['northwind-saga', 'harbor-lights'],
      drive: [{ label: 'Northwind · Creative Studio (client folder)', id: 'FIXTURE-DRIVE-NW-CLIENT', client: true }, { label: 'Northwind · Account (staff)', id: 'FIXTURE-DRIVE-NW-STAFF' }] },
    { key: 'meridian-films', name: 'Meridian Films', tenant_slug: 'fixture-meridian', productions: ['quiet-river'],
      drive: [{ label: 'Meridian · Creative Studio', id: 'FIXTURE-DRIVE-MF-CLIENT', client: true }] },
  ],
  productions: {
    'northwind-saga': {
      title: 'The Northwind Saga', summary: 'Trailer campaign: final trailer, character cut, living magazine and a companion score.',
      tools: [{ id: 'sound', label: 'Sound Suite · Sonic Mastery', href: '/console/enterprise/sound?p=northwind-saga', use: 'Score versions, lint, blind CSI' },
        { id: 'client-room', label: 'Client room', href: 'https://motion.genovus.io/', external: true, use: 'Review room' }],
      links: [{ kind: 'client_room', label: 'Review room', href: 'https://motion.genovus.io/', client: true },
        { kind: 'drive', label: 'Production folder', drive_id: 'FIXTURE-DRIVE-NWS' }],
      people: [{ role: 'client', name: 'Sample client' }],
      assets: [
        { id: 'final-trailer-v1.4', kind: 'trailer', title: 'Final trailer · v1.4', version: 'v1.4', status: 'in client room', detail: 'Locked picture with the Genovus mix.',
          media: { type: 'video', key: 'fixture/northwind-saga/final-trailer-v1.4.mp4', mime: 'video/mp4' }, client_ready: true, checked: 'fixture' },
        { id: 'character-cut-v0.6', kind: 'cut', title: 'Character trailer · The Artist', version: 'v0.6', status: 'ready for review', media: { type: 'video', key: 'fixture/northwind-saga/character-cut-v0.6.mp4', mime: 'video/mp4' }, client_ready: false, checked: 'fixture' },
        { id: 'living-magazine', kind: 'magazine', title: 'Living Magazine · Issue 01', version: 'Issue 01', status: 'live', plays_in: { label: 'Magazine', href: 'https://motion.genovus.io/' }, client_ready: true, checked: 'fixture' },
        { id: 'score-exam-blind-v3', kind: 'score', title: 'Score exam · blind set v3', version: 'v3.0', status: 'internal exam', internal: true, internal_why: 'blind exam set', media: { type: 'audio', key: 'fixture/northwind-saga/blind-v3.m4a', mime: 'audio/mp4' }, checked: 'fixture' },
        { id: 'final-package-v2.3', kind: 'delivery', title: 'Final delivery package · v2.3', version: 'v2.3', status: 'prepared, not sent', internal: true, internal_why: 'not sent yet', checked: 'fixture',
          locations: [{ kind: 'local', label: 'Package', path: 'D:/fixture/northwind/06_delivery/final_v2.3' }] },
        { id: 'soundtrack', kind: 'soundtrack', title: 'Companion score', status: 'in development', checked: 'fixture',
          takes: [{ id: 'NW01A', title: 'Harbor Theme', take: 'take A', duration_s: 52, audio: '/api/console/sonicforge/audio?id=NW01A' }, { id: 'NW01B', title: 'Harbor Theme', take: 'take B', duration_s: 49, audio: '/api/console/sonicforge/audio?id=NW01B' }] },
      ],
    },
    'harbor-lights': { title: 'Harbor Lights', summary: 'Feature post, in development.', assets: [
      { id: 'teaser-surprise', kind: 'cut', title: 'Surprise teaser', version: 'v0.1', status: 'secret over-delivery', internal: true, internal_why: 'unreleased surprise', checked: 'fixture' },
    ] },
    'quiet-river': { title: 'Quiet River', summary: 'Feature film post.', links: [{ kind: 'bay', label: 'Editing bay', href: 'https://motion.genovus.io/', client: true }], assets: [
      { id: 'final-cut-v5', kind: 'cut', title: 'Final cut v5 · with credits', version: 'v5.0', status: 'in finishing', media: { type: 'video', key: 'fixture/quiet-river/final-cut-v5.mp4', mime: 'video/mp4' }, client_ready: true, checked: 'fixture' },
    ] },
  },
};
/** Synthetic mission projects so stage/kind read like the real thing. */
export const FIXTURE_MISSION = {
  generated_at: FIXTURE_AS_OF,
  projects: [
    { slug: 'northwind-saga', title: 'The Northwind Saga', client: 'Northwind Pictures', kind: 'trailer campaign', stage: 'Delivery', accent: '#F58C36' },
    { slug: 'harbor-lights', title: 'Harbor Lights', client: 'Northwind Pictures', kind: 'feature post', stage: 'Development', accent: '#93B9DB' },
    { slug: 'quiet-river', title: 'Quiet River', client: 'Meridian Films', kind: 'feature post', stage: 'Finishing', accent: '#8ED0B4' },
  ],
};

/** Synthetic workspace state for the presentation replica (read-only; flags keyed like the real portfolio ids). */
export function fixtureState(account: string) {
  const who = { id: 'fixture-client', name: 'Sample client' };
  const at = (m: number) => new Date(Date.parse(FIXTURE_AS_OF) - m * 60_000).toISOString().replace('.000Z', 'Z');
  if (account !== 'northwind-pictures') return { schema: 'clientworkspace.state/1' as const, account, flags: {}, comments: [], requests: [], visits: [], scores: [], uploads: [], helix: [], staff_read_at: null };
  return {
    schema: 'clientworkspace.state/1' as const, account,
    flags: { 'northwind-saga:take:NW01A': { client_ready: true, scoring: true, by: 'Sample producer', at: at(300) } },
    comments: [{ id: 'c_fx1', production: 'northwind-saga', asset: 'northwind-saga:trailer:final-trailer-v1.4', at_s: 64, text: 'Love the silence before the title card. Can the last hit land a beat later?', by: who, from: 'client' as const, at: at(40) }],
    requests: [{ id: 'r_fx1', production: 'northwind-saga', asset: null, title: 'Magazine: a page for the harbor theme', detail: 'A short feature on how the harbor theme was written.', by: who, via: 'helix' as const, status: 'draft' as const, at: at(25) }],
    visits: [{ who, at: at(20), path: '/creative-studio/northwind-saga' }],
    scores: [], uploads: [], helix: [], staff_read_at: at(600),
  };
}
