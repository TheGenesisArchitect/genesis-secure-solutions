# Mission Control asset workstation (ENT-ASSET-WS-BUILD)

Built from vision 14 v0.1 and aligned with v0.2 (full-depth room tabs, "Behind the veil"). Route: `/console/enterprise/mission`.
Click a production card in the catalog and its workstation opens under the grid.

## What's built

| Depth | What it does | Keys |
|---|---|---|
| **Glance** | Asset chips (trailer, magazine, soundtrack: only the ones a record proves). State line: stage, next gate, waiting on, owner. Hero: the latest version. Side panel: running time, loudness and output hash, plus live orders. Four **room windows**, each with one summary and one action. A thin **Milestones + versions** strip with **Replay history**. | Tab to a window, then Enter or Space to focus it |
| **Focus** | One window expands in place. The other three shrink to one-line cards that stay one click away. | Esc returns to glance |
| **Full** | "Open full workstation" (or "Open full room") hides the catalog and fills the workspace with that one asset's rooms as tabs, scoped to the latest version. Both rails fold to icon strips. Back or Esc restores the rails the operator had chosen. | Esc goes from full to focus, then focus to glance |

Esc only closes the panel when the workstation is at glance.

**Room windows.** Their order depends on the asset type: trailer leads with Engineering then Sound, magazine leads with Client, soundtrack leads with Sound.

- **Engineering Chamber**: the plan-vs-build spine from the milestones, the next gate and the last evidence. Expanded, it lists every milestone, marks the ones that belong to this asset, and shows each gate.
- **Sound Studio**, trailer: a waveform of the latest score, its lint numbers (LUFS, dBTP, flags for a human ear) and blind CSI. CSI stays null and reads "awaiting listen · no record yet" until a person scores it. Expanded, it shows a table of score versions (click to load one) and "Open Sound Suite at <version>", which goes to `/console/enterprise/sound?p=<slug>&v=<version>`.
- **Sound Studio**, soundtrack: the album and its Sonic Forge takes, each playable in the hero player.
- **Agent Universe**: a 2D mini constellation of the departments that touched this production, from `computeBrain` weights. The edges are its real handoffs. Below that, the recent handoffs.
- **Client side**: what the client sees now (`latest_version`), when the last version was published, and a link to the client room. Unread notes and last visit read "no record yet": the client's Creative Studio doesn't record them yet.

**Collapsible rails.** The left room nav and the right Helix column each fold to an icon strip. The state is saved in `localStorage` under `fg.rails.<user id>`. The full workstation folds both for as long as it is open, without saving that to storage.

**Ask Helix.** A staff-only button in the workstation header asks Helix with the state line and the facts from all four windows as context.

## Data sources (every number traces to a record)

| What | Record |
|---|---|
| Stage, milestones, gates, versions count, `latest_version`, orders, feed, journal open asks | Mission snapshot `missioncontrol/state.json` (staff) / `showcase.json` (presentation) via `/api/console/mission` |
| Score versions, lint I/TP/LRA, findings, blind CSI, selected version, peaks of the selected mix | `missioncontrol/sonicworkbench/<slug>.json` (Sonic Mastery workbench), trimmed by **`/api/console/workstation?p=<slug>`** |
| Soundtrack takes, album | `missioncontrol/sonicforge.json` auditions. A take belongs to a production only when its `listen` address sits under that production's client room. |
| Client room, magazine address | `swis.json` `links[slug]`, and an audition `listen` URL ending in `/magazine/` |
| Key art | `/api/console/thumb/<slug>` (staff only) |
| Departments and handoffs | `lib/brain.ts` `computeBrain` over the same feed |
| Take audio | `/api/console/sonicforge/audio?id=` (staff, private Blob) |

The model is `lib/asset-workstation.ts`: pure functions with no server imports, shared by the UI, Helix and the tests. The UI is `components/enterprise/AssetWorkstation.tsx`, mounted from `ProductionCatalog.tsx`. Styles are in `app/console/enterprise/workstation.css`.

## Helix

- **Voice tools** are in `lib/helix-workstation.ts` and registered for enterprise staff voice in `app/api/helix/session/route.ts`. The handler is in `components/vision/HelixTour.tsx`.
  - `workstation {action: open|highlight|focus|full|glance|close, production, asset, window}` opens Mission Control if needed, opens the asset, highlights the window (an amber lift that lasts 3 s), and focuses it or opens the full room. It returns what is on screen for Helix to read back.
  - Example: "pull up the final trailer for <production> and let's go over our last score" becomes `{focus, production, asset: trailer, window: sound}`. That returns the latest score, its lint and "blind CSI not scored yet".
  - `workstation_media {action: play|pause|seek, at, take}` controls the hero's **in-page** player. Today that means soundtrack takes, with seek reading times like "1:04". The trailer is **not** an in-page player because no in-page copy is on record. Helix is told so, with the motion.genovus.io client-room link, and asks the operator to tap "Play in the client room".
- **Event bus**: `genovus:workstation` and `genovus:ws-media`, each carrying a `reply` callback. `genovus:ws-full` tells the shell to fold the rails.
- **Dock grammar** (typed): `workstation <production> <trailer|magazine|soundtrack>`, `focus <room>`, `highlight <room>`, `full`, `glance`.

## Presentation sets (operator decision 2026-12-09)

Presentations go only to people the operator has already approved, so **a shared screen shows everything by default** (real names, every production, asset and field group) and the operator hides what a meeting should not see, before or during it.

- **A set** (per operator, private Blob `missioncontrol/present_sets/<userId>.json`, one active) is a hide-list:
  - productions;
  - asset tags per production (trailer, magazine, soundtrack, teaser, social cuts, character trailers, review room, ...; the publisher flags surprise deliverables);
  - field groups: version counts, next gate text, department/handoff stats, milestones;
  - workstation windows.
  Plus a per-production **Alias name** toggle (Production B / Client A) and **internal categories**, which start hidden: costs, order/worker plumbing, the session journal, Sovi notes. Secrets are never in any projection. No active set = everything shown, internal off.
- **Server-side.** `/api/console/mission?view=present` builds the payload from the staff snapshot's presentation projections and the active set (`lib/present-sets.ts`, pure and non-mutating):
  - The projections are named, all-aliased and internal, built and checked upstream in the private repo. They never reach a browser and are stripped from the staff payload too.
  - Hidden data is not in the payload.
  - An item whose text names a hidden or aliased production switches to its safe wording.
  - The ETag carries the set revision.
- **Live while presenting:**
  - a faint eye on production cards, asset chips and windows (hover only);
  - **Shift+P** opens the set panel as an overlay on the operator's screen;
  - typed dock commands: `hide the magazine`, `show version counts`, `alias <production>`, `switch to <name> set`, `reset presentation`;
  - Helix voice, through the `present_visibility` tool.

  All of them go through `/api/console/present-sets/command` (staff admins, own sets only). Hides apply at once. Showing an internal category needs a spoken or typed yes. Replies never name a hidden production.
- **Helix while presenting.** A staff admin gets a presentation voice session: the set-filtered brief plus that one tool, and nothing is saved. Typed presentation Helix reads the same set-filtered brief, so it cannot read a hidden item aloud. Mission Control and workstation tools stay off.
- **Still private on a shared screen:**
  - the workstation payload route (score versions, takes, client-room links);
  - the Sound window's internals.
- **Counts are labelled "versions on record"**, never "delivered": no client-delivery record exists.
- **Not cleanly toggleable:**
  - Margins: no record exists.
  - Sovi notes: global free text that can mention any production, so they are held back while anything is hidden or aliased.
  - Journal: free text, so it shows only for productions under their real name.
- **Checks:**
  - `node scripts/test-present-sets.mts` (39): default shown, hide removes from payload and Helix brief, alias swap including cross-mentions, internal default hidden, command/role/confirm, plus a real-snapshot run.
  - `node scripts/test-asset-workstation.mts` (50).

## Verified

- 2026-12-09 presentation sets: render check 23/23 on dev 8811 (panel, investor set with surprises and counts hidden, typed hide, internal yes, eye on hover, Shift+P overlay, alias, Sound Suite workbench after the sonic-console merge; sets restored). Screens 10-16. The Sound Suite reads `?p=&v=` deep links.

- `npx tsc --noEmit -p .` is clean.
- Headless render on dev port 8811 (`next dev --webpack`; the worktree's node_modules junction breaks Turbopack). 15/15 checks passed:
  - glance, focus by keyboard, Esc, rails fold and are remembered
  - the Helix focus on the trailer's Sound window, and the honest trailer-play answer
  - full with rails auto-folded and restored afterwards
  - soundtrack seek in the page
  - the presentation projection, with Helix commands refused
- Screenshots: `genovus-tech-ip/developments/14-asset-workstation/build_v0.1_screens/`.
- `scripts/verify-enterprise.mjs` now closes the catalog panel with the workstation's close button.

## Gaps

- **No in-page trailer.** No trailer video URL exists in any console record, so the hero links out to the client room. Voice play, pause and scrub on the trailer needs a staff-only private-Blob copy of the latest cut (for example `missioncontrol/media/<slug>/<version>.mp4`) plus a streaming route. The hero would then use a `<video>`, and `workstation_media` already drives any `HTMLMediaElement`.
- **Lanes and delivery are missing.** Full-depth sound lanes (dialogue, score cues, FX) and the Deliver tab with package gates (vision v0.2 board 10) need the timeline file and the delivery-package README published to Blob. Neither is in a console record yet.
- **Client side is thin.** Unread notes and last visit need the Creative Studio to record them (Client Workspace, vision 13), and recording them needs the operator's OK.
- **Soundtrack attribution is indirect.** `sonicforge.json` carries no production slug, so takes are tied to a production by their listen URL. Add `production` upstream to make it explicit.
- **Presentation Sound stays dark.** There is no showcase projection for sound. A presentation-safe sound summary (gates passed, no values) would need an allowlisted projection upstream.
- **Typed Helix** (the drawer's chat) doesn't yet return workstation commands. Voice and the dock grammar do.
- **Earlier score-lineage CSI** isn't shown: none of the records this console reads holds it.
