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

## Presentation rules (client and investor screen-shares)

- The workstation reads **only the presentation projection**. The payload route is never called when presenting (the URL is null), and the route answers `?view=present` with `{withheld:true}`.
- Client productions appear under their aliases (Production A/B/C, Client A) unless `PRESENT_APPROVED` in the private `present_alias.py` lists them. Artwork shows only when the projection marks the production `visual`. Today no client production is approved, so each appears under its alias with a generated cover.
- Never shown:
  - costs or GPU minutes
  - worker or agent names
  - order ids (even aliased ones; titles only)
  - attempt notes
  - the journal (waiting on), Sovi or bridge items
  - client links, staff routes, and every Sound internal (the Sound window reads "Stays private on a shared screen")
- Helix workstation commands are refused while presenting, and the enterprise voice session itself is refused upstream.
- **Behind the veil** (presentation only): five steps (one record, the rooms, gates, Helix knows, your Creative Studio). Each carries a proof taken from the projection: versions on record, departments and handoffs, milestones with evidence, orders in motion.
- **Checks**: `node scripts/test-asset-workstation.mts` runs 45 checks.
  - Synthetic fixtures loaded with every staff field must produce zero leaks in presentation.
  - Artwork must be withheld unless approved.
  - Missing records must read "no record yet".
  - Window order per asset type, and the Helix resolvers.
  - When the private Mission Control checkout is on the machine, it also runs every real `showcase.json` production through the model against the `PROTECTED` names, which are read at runtime and never copied into this public repo.

## Verified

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
- **The Sound Suite ignores `?p=&v=`.** Deep-linking into a version is up to the Sound Suite workbench, which is being built in gss-sonic-console. The links already carry the production and the version.
- **Lanes and delivery are missing.** Full-depth sound lanes (dialogue, score cues, FX) and the Deliver tab with package gates (vision v0.2 board 10) need the timeline file and the delivery-package README published to Blob. Neither is in a console record yet.
- **Client side is thin.** Unread notes and last visit need the Creative Studio to record them (Client Workspace, vision 13), and recording them needs the operator's OK.
- **Soundtrack attribution is indirect.** `sonicforge.json` carries no production slug, so takes are tied to a production by their listen URL. Add `production` upstream to make it explicit.
- **Presentation Sound stays dark.** There is no showcase projection for sound. A presentation-safe sound summary (gates passed, no values) would need an allowlisted projection upstream.
- **Typed Helix** (the drawer's chat) doesn't yet return workstation commands. Voice and the dock grammar do.
- **Earlier score-lineage CSI** isn't shown: none of the records this console reads holds it.
