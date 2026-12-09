// Helix ⇄ presentation sets: the one tool Helix keeps IN presentation mode. The operator says "hide the magazine",
// "show <production>'s soundtrack", "hide version counts", "switch to the <name> set"; Helix calls present_visibility and
// the browser posts it to /api/console/present-sets/command (staff admin only, the operator's own active set, applied
// server-side so the item leaves the presentation payload). Light: shared by the session setup and the browser.
// Typed: EnterpriseWorld's dock parses the same commands (lib/present-command.ts parseVisibility).

export const PRESENT_TOOL = 'present_visibility';

export const presentVisTools = [
  {
    name: PRESENT_TOOL,
    description: 'Hide or show things on the shared presentation screen, alias a production, switch the saved set, or reset. target: what to change in the operator\'s words: an asset ("magazine", "trailer", "soundtrack", "teaser", "social cuts", "character trailers", "review room"), a field group ("version counts", "next gate", "department stats", "milestones"), a workstation window ("sound window"), a production name, or "internal costs" / "internal plumbing" / "internal journal" / "internal bridge". production: the production when the target is one of its assets ("show <production>\'s soundtrack"). set: the set name for switch_set. confirm: true ONLY after the operator said yes to showing an internal category. Returns { ok, reply, needsConfirm }.',
    parameters: { type: 'OBJECT', properties: {
      action: { type: 'STRING', enum: ['hide', 'show', 'alias', 'unalias', 'switch_set', 'reset'] },
      target: { type: 'STRING' }, production: { type: 'STRING' }, set: { type: 'STRING' }, confirm: { type: 'BOOLEAN' },
    }, required: ['action'] },
  },
];

export const presentVisRules = `
PRESENTATION CONTROLS (you keep these while presenting): when the operator says hide, show, alias, unalias, "switch to the … set" or "reset the presentation", call present_visibility at once (no confirmation for hide). Then say ONLY the tool's reply, one short line (for example "Magazine hidden."). Never repeat the name of a production you just hid or aliased, never list what is hidden, and never say why. If the reply says needsConfirm, ask exactly that question; call again with confirm: true only after the operator clearly says yes. If the reply asks which one, ask the operator to say the full name; never read out the choices.
Everything you know about the productions comes from the BRIEF, which already has the hidden things removed: if asked about something not in it, say it isn't part of this presentation.`;
