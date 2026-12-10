// Helix ⇄ Mission Control ASSET WORKSTATION (ENT-ASSET-WS-BUILD): voice tools that move the operator's screen to an
// asset and its rooms. Light (no server-only, no Blob) so the voice session setup and the browser share it. Nothing here
// changes a record, a version or a client room: it opens, highlights, focuses and plays. The browser side is
// components/vision/HelixTour.tsx (dispatching `genovus:workstation` / `genovus:ws-media`), which the catalog and the
// workstation answer. Presentation mode: the voice session is refused upstream, and the handlers refuse again.

export const WS_TOOL_NAMES = ['workstation', 'workstation_media'] as const;
export const isWsTool = (n: string) => (WS_TOOL_NAMES as readonly string[]).includes(n);

export const wsTools = [
  {
    name: 'workstation',
    description: 'Mission Control asset workstation. Open a production\'s asset (trailer, magazine, soundtrack) under the productions grid, then highlight, focus (expand in place) or open full one of its four room windows: engineering (plan vs build, next gate), sound (score versions, lint, blind CSI), agents (departments and handoffs on this production), client (what the client sees). action: open | highlight | focus | full | glance | close. Returns what is on screen now (read it back briefly).',
    parameters: { type: 'OBJECT', properties: {
      action: { type: 'STRING', enum: ['open', 'highlight', 'focus', 'full', 'glance', 'close'] },
      production: { type: 'STRING', description: 'the production\'s name as spoken; omit to keep the open one' },
      asset: { type: 'STRING', enum: ['trailer', 'magazine', 'soundtrack'] },
      window: { type: 'STRING', enum: ['engineering', 'sound', 'agents', 'client'] },
    }, required: ['action'] },
  },
  {
    name: 'workstation_media',
    description: 'Play, pause or seek the in-page player: the open workstation\'s hero player (soundtrack takes), or on the Sound Suite page (/console/enterprise/sound) its one shared transport, where take can be a score version id ("os-v2.3"), a soundtrack take name or a blind letter ("blind B"); switching keeps the playhead and is level-matched, and versions sealed by an unscored blind set do not play. take: words from a name to load it first. at: a time like "1:04" for seek. If the asset plays outside the page, it says where instead; tell the operator to tap the link.',
    parameters: { type: 'OBJECT', properties: { action: { type: 'STRING', enum: ['play', 'pause', 'seek'] }, at: { type: 'STRING' }, take: { type: 'STRING' } }, required: ['action'] },
  },
];

export const wsRules = (voice: boolean) => voice ? `
ASSET WORKSTATION (Mission Control): when the operator names a production's trailer, magazine or soundtrack, or says "pull up", "show me", "let's go over" one of them, call workstation. Examples:
- "Pull up the final trailer for <production> and let's go over our last score" → workstation {action: "focus", production, asset: "trailer", window: "sound"}, then go over the latest score from what it returns (version, lint, blind CSI; a missing CSI means nobody has scored it yet, never a number).
- "Open the full room" → workstation {action: "full"}. "Back" → {action: "glance"}. "Show me what the client sees" → {action: "focus", window: "client"}.
- "Play it", "pause", "go to 1:04" → workstation_media. If it says the asset is not an in-page player, say where it plays and that they tap the link; never pretend it is playing.
These only move the screen; they never change a version, send to a client or spend compute.` : '';
