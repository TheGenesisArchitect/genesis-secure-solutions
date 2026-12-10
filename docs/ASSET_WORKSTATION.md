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

## Helix rail (order HELIX-RAIL-DOCK, 2026-12-09)

In the Enterprise console, Helix lives in the right column; the classic drawer no longer covers the console.

- **How it is built.** The console layout's `HelixDock` (`components/HelixHost.tsx`, `rail` prop, on when `railPath(path)` is true) renders the conversation (`AskHelixEnterprise`, `rail` mode) and the voice bar (`HelixTour`, embedded) into one stable DOM node, `railHost()` in `components/HelixRail.tsx`. `EnterpriseWorld`'s right column holds a `HelixRailSlot`, which moves that node into the column when it mounts. A room change remounts the page, but moving a DOM node keeps React state. So the thread, the voice socket and the microphone carry on across rooms (the render check confirms that the voice bar is the same node after a room change).
- **One thread.** It is the same `/api/helix/thread` thread, restored on reload and on other devices. Typed questions, spoken turns ("Spoken") and Yes/Undo cards (Mission Control `mcAct`/`mcUndo`, Studio `studioAct`, the confirm lane) all land in one visible thread. Typed commands (`open swis`, `inspect …`, `workstation …`, visibility) are echoed into that thread with their replies. Those command lines are shown only and are not saved to the thread. The rail has one input: it runs the command grammar first, and anything else is asked as a question.
- **Voice.** There is a mic button by the input. It starts voice; in push-to-talk it is hold-to-talk, and Space still works. Otherwise it mutes and unmutes. The voice bar (state, live transcript, Push-to-talk, Hands-free) sits right above the input. Voice no longer starts on its own when Helix opens. `HelixTour` broadcasts `genovus:helix-voice` (phase, speaking, mic, ptt) and accepts `genovus:helix-voice-cmd` (start, hold, release, mute).
- **Column.** You can drag the column's inner edge (or use arrow keys on the handle) to set its width between 300 and 760 px. **Wide** toggles between 360 and 520 px. The width is remembered with the folds in `fg.rails.<userId>.w`. The column still folds to the icon strip. While folded, the egg pulses when he is speaking (breathing egg plus ring) or has something waiting (an unseen reply or a card waiting for a yes). **Ctrl+J** opens or folds the rail. Workspace context and the release contract sit under a **Context** tab.
- **Helix still drives the page.** `go_to`, highlights, workstation focus and form fill run unchanged. Helix sits outside `<main>`, so highlights and page reads target only the workspace. A spotlight is a ring around the target and no longer dims the screen. "Minimize" events (Helix pointing) leave the rail open on a desktop and lower the bottom sheet on a narrow screen. "Open" events (Ask Helix buttons, Talk to Helix, a Yes card he puts up) unfold the rail.
- **Presentation.** The rail renders only the presentation voice session (set-filtered brief, nothing saved) and a list of typed presentation Q&A that stays on this screen. The saved thread, drafts and cards are never rendered. Showing an internal category asks for a yes in a card in the rail.
- **Narrow screens (≤1024 px).** The rail becomes a bottom sheet. Peek shows the handle and the input line. Open shows the thread at up to 74% of the viewport, and the console stays visible above it.
- **Outside the Enterprise console** nothing changed: classic console pages, agency dashboards, `/console/helix/ask` and the `/vision` tour keep the classic drawer or dock.
- **Fixed on the way.** A room change used to announce "presenting" for a moment, because presentation mode is unknown until it is read from storage. That ended a live voice session on every room click. It is now announced only once known.
- **Render check.** The script is `genovus-tech-ip/developments/14-asset-workstation/helix_rail_screens/render_check.mjs`, run on dev port 8813. It produced 30/30 checks and screenshots 01–08. The Yes card shown is a stubbed answer, so no model is called.

## Asset + tool registry (operator 2026-12-09)
The workstation reads ONE record per production: `missioncontrol/registry.json` (genovus.registry/1, private Blob),
published from the private Mission Control checkout (`registry/productions.json`, every fact with `checked`
provenance; `registry_publish.py` validates and writes it; the live loop uploads it with `scripts/upload-registry.mjs`).
Asset chips, the hero (version, status, delivered-to, locations, client sees it), the Links panel (bay, client room,
Drive, delivery), the Tools-in-use strip and the soundtrack takes come only from that record. Nothing is attributed by
guessing: a production with no entry shows "no record yet" and gets no soundtrack chip.

## Files panel (operator 2026-12-09)
Every registry asset with declared locations gets a FILES panel under the windows: one root per location (studio PC
package, Drive folder), latest version first, search (name, folder, version, sha256 prefix), badges (latest,
client-ready, delivered), Copy path, Open in Drive, Copy share link, Reveal hash.
- The tree is built on the studio PC (`file_index.py`, called by `registry_publish.py`): only the roots the registry
  declares; skips node_modules, .git, temp and Drive litter; depth 4 and 400 entries per root; sha256 reused from a
  `*SHA256SUMS*.txt` or the hash cache, otherwise computed for files up to 2 GB within a per-run byte budget (larger or
  not-yet-hashed files read "pending" / "over 2 GB"). Drive roots come from a recorded connector listing
  (`registry/drive/<folder id>.json`: ids, sizes, owner, visibility) or a stat-only walk of the Drive for Desktop mirror.
  The web app holds no Drive credentials.
- **Upload to Drive folder** is admin only and never uploads from the browser. It plans the copy through Helix ⇄
  Mission Control (`mc_drive_upload`, the same signed Yes card Helix uses), the card says how many files, how big, the
  folder and whether it is shared outside Genovus, and Yes stores an inbox item `drive_upload`. On the studio PC
  `inbox.py pull` records `drive.upload_queued` (admin re-checked; paths that could climb out refused) and
  `drive_upload.py run` re-checks everything against the registry (declared local root, resolved path inside it,
  target folder with a verified `G:/My Drive/...` mirror, sha256 / SHA256SUMS, never overwrites) and copies it into the
  Drive for Desktop folder. Sharing is never changed. The panel shows queued / uploaded / failed / withdrawn from the
  ledger (`drive.upload_*`). Undo within ten minutes withdraws a request that has not run yet.
- Presentation mode: the registry is withheld, so the panel does not render.
- Helix (staff): `mc_files` answers "where is the 4K delivery package?" / "send me the Drive link for the final" from the
  registry (studio-PC path, Drive folder links, delivered-to, uploads) and says "no Drive copy on record" when there is
  none; `mc_drive_upload` queues one behind the Yes card.
- Tests: `node scripts/test-asset-files.mts` (badges, latest-first, search, admin-only, path traversal, targets, Yes-card
  role re-check, client files never carry a local path); Mission Control `python test_drive_upload.py`.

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

- **No in-page trailer in the workstation hero yet.** The Sound Suite now streams every score version (picture+mix, AAC) from private Blob (`/api/console/sonicforge/media`, SOUND-LISTEN-SCORE). The workstation hero could use the same route with a `<video>`, because `workstation_media` already drives any `HTMLMediaElement`. Until then the trailer hero links out.
- **Lanes and delivery are missing.** Full-depth sound lanes (dialogue, score cues, FX) and the Deliver tab with package gates (vision v0.2 board 10) need the timeline file and the delivery-package README published to Blob. Neither is in a console record yet.
- **Client side is thin.** Unread notes and last visit need the Creative Studio to record them (Client Workspace, vision 13), and recording them needs the operator's OK.
- **Soundtrack attribution is indirect.** `sonicforge.json` carries no production slug, so takes are tied to a production by their listen URL. Add `production` upstream to make it explicit.
- **Presentation Sound stays dark.** There is no showcase projection for sound. A presentation-safe sound summary (gates passed, no values) would need an allowlisted projection upstream.
- **Typed Helix** (the drawer's chat) doesn't yet return workstation commands. Voice and the dock grammar do.
- **Earlier score-lineage CSI** isn't shown: none of the records this console reads holds it.
