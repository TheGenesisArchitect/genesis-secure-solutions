# Sound Suite · Sonic Mastery workbench ("Soul in Sound")

Mission Control order SONIC-CONSOLE. Implements Sovi's GEN-SWIS-LIVE-018 step A (acceptance L01–L03) inside the existing
FORGED Sound Suite room (`/console/enterprise/sound`). Staff only. No client or production names live in this repository:
all production data is in private Blob and is produced on the studio PC.

## What is on screen (staff, not presenting)
Above the FORGE-001 instrument, one panel per production (a production picker appears when there is more than one):

- **Freshness lamp.** Shows the snapshot's own `generated_at` age. It turns **Stale** after `stale_after_s` (24 h), or
  when a refresh fails, and keeps the last snapshot on screen. The time is never refreshed artificially.
- **Mode legend.** `LIVE` means measured by the producer run. `REPLAY` means an existing report was ingested. A synthetic
  fixture is never shown as production evidence. CSI is shown as **pending**: it stays null until a human scores it.
- **Workflow stage strip.** Spot → Design → Build → Lint → Scorecard → Blind A/B → Gate. Each stage shows its evidence
  files with sha256 prefixes, or **no record yet**, or **needs operator**.
- **Version rack.** One card per build, with:
  - integrated LUFS and true peak
  - the **matched-loudness label**: audition gain to the reference version, flagged if outside ±0.5 LU; preview only, never written to a master
  - sound-lint status and warning count
  - mono-fold loss
  - live/replay tag
  - CSI pending
- **Timeline lane** for the selected version:
  - mix, dialogue and music waveforms from the producer's precomputed peaks (12 bins/s, no audio library)
  - the black window, with the measured true-silence span
  - music drops ≥ 8 dB (grey = planned at the cut to black, red = unexplained)
  - sound-lint finding ticks
  - one button per dialogue line (red outline = flagged)
- **Flag chips:**
  - unexplained music drops
  - black-window true silence and the operator question
  - lines with low ASR word recall (< 0.8)
  - recorded metric conflicts (e.g. mono fold from a superseded method vs sonic_checks 1.1)
- **Line inspector.** The rendered range in seconds, native frames and 48 kHz samples. Each part of the timing is shown
  as its own field, with method and resolution:
  - source (film in/out, cleaned or original, sha256)
  - audio placement and correlation (8 kHz search, stored to 1 ms)
  - picture-lock move (±1 frame = 41.7 ms)
  - filter-delay compensation (a source trim)
  - whole-program shift
  - **residual** (rendered position minus the explained chain)

  It also shows the 1–4 kHz dialogue-over-music margin, broadband music-over-dialogue, ASR recall, and a reminder that
  these are proxies, not grades. Device latency is a local monitoring preference only.
- **Ask Helix about this line.** Uses the one global Helix (`helixAsk`), with the line context. There is no second chatbot.
- **Engineering feed.** The contract events for the version. Each shows:
  - kind
  - live/replay
  - tool
  - safe summary
  - attempt id
  - ledger cursor
  - elapsed time
  - exit code
  - evidence sha256 prefix
- **Operator drafts.** Typed proposal drafts (`add_note`, `request_variant`) with base revision, target version and
  sample range, all `draft_only`. They are stored in this browser only. Nothing is submitted, queued, rendered or
  executed from the browser; that needs the signed write boundary, which is not built yet.

**Presentation mode.** The workbench is neither rendered nor fetched. The API answers `?view=present` with
`{"mode":"presentation","withheld":true}`. FORGE-001 still plays, as before.

## Data flow
```
studio PC (read-only on the production folder)
  genovus-mission-control/sonic_workbench.py --production <slug> --order <ORDER> --attempt <att_…> --run
    ├─ runs sonic_checks.py v1.1 (skill genovus-sonic-mastery; CPU, no ASR unless --asr) per version
    │    wrapped as operation.started → operation.measurement → operation.completed | operation.failed
    │    (attempt id, tool sha256, input refs + sha256, output sha256, typed measurements with method + resolution)
    ├─ ingests existing *_soundlint.json and non-superseded sonic_checks reports as mode "replay"
    ├─ joins per-line offsets BY LABEL (timeline A1 ⋈ placement report ⋈ picture-lock report; fail closed)
    ├─ computes peaks + silence spans from the rendered mix and stems
    ├─ appends the same events to the Mission Control ledger (kind sound.operation.*, actor "Agent: Sonic Console",
    │    showcase None = never in a presentation projection; idempotent by key)
    └─ writes out/sonicworkbench/<slug>.json + index.json
  node --env-file=<platform>/.env.local scripts/upload-sonic-workbench.mjs <mission-control>/out/sonicworkbench
    → private Blob missioncontrol/sonicworkbench/{index,<slug>}.json   (shape-checked; refuses a non-null CSI)
console
  GET /api/console/sonicforge/workbench[?p=<slug>]   staff only · slug ^[a-z0-9][a-z0-9-]{2,39}$ · 409 if the document
    or any event inside it belongs to another tenant/project · ?view=present withheld
  components/enterprise/SonicWorkbench.tsx           polls every 60 s while visible
```
Event ids are `uuid5(idempotency_key)`. The key is `attempt | version | tool | tool digest | input hashes | stage`.
Re-running the producer adds no events and leaves the snapshot `unchanged`. Reusing a key with a different payload is
**refused** (exit 3).

## How to refresh
1. Claim or beat a Mission Control order, so the run carries an attempt id.
2. `python sonic_workbench.py --production <slug> --order <ORDER> --attempt <att> --run`. CPU only: about 1 minute
   for 8 versions. Add `--asr` for faster-whisper recall (slower). Add `--only <version>` to limit the run.
3. Run `upload-sonic-workbench.mjs` as shown above. The console picks it up within 60 s.

## Tests
- `npx tsc --noEmit -p .`
- `node scripts/test-sonic-workbench.mts` covers the pure rules with synthetic data:
  - signed-out denied, client role denied
  - presentation withheld
  - 7 bad ids rejected
  - cross-tenant and cross-project documents and events refused
  - stale and refresh-failure labels
- `python test_sonic_workbench.py` (mission-control, temp ledger) covers the producer:
  - a duplicate submit is idempotent
  - a changed payload under the same key is refused
  - a failed run shows as `operation.failed` with a non-zero exit, no measurements, null progress and a redacted summary
- `FG_WEBPACK=1 node --env-file=<platform>/.env.local scripts/verify-sonic-workbench.mjs [outDir]` drives a dev server
  on port 3951 with headless Chrome and saves screenshots.
  - It checks: signed-out 401, bad id 400, unknown id 404, presentation withheld, rack, stages, peaks, line markers, CSI pending, live/replay, inspector, local-only draft (no write request), and that the workbench is hidden in presentation.
  - It stops its server by port PID.
  - Use `FG_WEBPACK=1` in a git worktree whose `node_modules` is a junction, because Turbopack refuses it.

## Listen and score (order SOUND-LISTEN-SCORE, 2026-12-09)
Everything the studio made for a production now plays **inside** the Sound Suite (`/console/enterprise/sound?p=<slug>`),
above the stage strip. Nobody has to find a file or an address.

**On screen**
- **Needs scoring** (top). Blind sets awaiting a human CSI score come first, then the score versions with no CSI yet.
  "Start blind listen" loads letter A and scrolls to the sheet.
- **One shared transport** (one media element): play/pause, seek bar, time, monitor volume, a Picture toggle.
  - Switching keeps the playhead and the play state.
  - Trailer versions play picture + score (720p H.264). With Picture off they play the AAC 256k copy of the version's mix.
  - **Level-matched A/B.** Each version's measured gain-to-match (from the workbench, reference version) is applied.
    It is applied relative to the largest positive gain, so nothing is boosted past full scale. The panel shows both
    numbers ("gain to match +0.9 dB · applied 0.0 dB"). Soundtrack takes are matched to -14 LUFS the same way.
    Blind letters were matched in the encode (spread 0.01 LU), so no gain is applied to them.
- **Play on every rack card** (the workbench version rack), plus a listening rack of chips for every version and every
  soundtrack take.
- **Sealed versions.** Named builds that took part in an unscored blind set (the exam build and its internal no-score
  control) show as sealed. The media route answers 423 for them until the set is scored, because hearing them by name
  first would break the blind. The control is flagged `internal_control`: it is never offered to a client.
- **Blind scoring.** Letters A/B/C play in the same transport. Each letter has the CSI v1 sheet:
  - 8 criteria, each 0–10 in half points, weights 20/20/15/10/10/10/10/5
  - a note per criterion, timecoded notes ("+ note at <playhead>"), and listened-on devices
  - the sheet starts **empty**; CSI reads "—" until all 8 are rated
  - drafts stay in this browser
  - **Submit scores** is enabled only when every letter is complete. It is for a staff admin, asks for a final yes, and
    is **write-once**: a second submit gets 409.
  - Only after the submit does the server read the sealed key and the per-letter level match. The sheet then shows which
    letter was which, the weighted totals, and the pass rule (≥ 90 overall **and** every criterion ≥ 8).
- **Helix.** The brief carries a line "N items need your score: blind set <production> <set> (A/B/C); …" from
  `state.json` `scoring` (staff only, never in the showcase). The existing `workstation_media` voice tool also drives this
  transport: "play os-v2.3", "play blind B", "go to 1:04", "pause". A sealed version is refused by name.

**Data**
```
studio PC
  genovus-mission-control/sonic_media.py --production <slug>
    ├─ <version>.m4a  AAC 256k from the version's _mix.wav (ffmpeg, one job at a time, >= 5 GB free enforced)
    ├─ <version>.mp4  the build's 720p H.264 picture+mix copy, reused when already <=720p H.264 with moov first
    ├─ blind letters  the blind package mp4s, byte-for-byte, under NEUTRAL names (blind/<set>/<L>.mp4)
    ├─ manifest.json  sonic.media/1 (also embedded in the workbench JSON; the workbench API strips it)
    └─ plan.json / sealed.json (local only)
  node --env-file=<platform>/.env.local scripts/upload-sonic-media.mjs <mission-control>/out/sonicmedia/<slug>
    → private Blob missioncontrol/media/<slug>/{manifest.json, <version>.m4a|.mp4, blind/<set>/<L>.mp4}
    → sealed:      missioncontrol/blindkey/<slug>/<set>/{key, level_per_letter, media}.json  (uploaded unopened; no manifest lists them)
    → takes:       missioncontrol/sonicforge/audio/<ID>.mp3 (missing ones added)
    deletes the local temporary encodes after upload; prints paths and sizes only
console
  GET  /api/console/sonicforge/media?p=&f=[&view=present]   staff · manifest allowlist · Range → 206 · sealed 423 ·
       presentation: blind/sealed/control always 404; a hidden or aliased production, a hidden Sound window or asset tag → 404
  GET  /api/console/sonicforge/listen?p=                     listening document (sealed versions have no files/gain/hash),
       reveal only for a submitted set; ?view=present withheld
  POST /api/console/sonicforge/listen?p=&set=               staff admin, once: missioncontrol/blindscores/<slug>/<set>.json
       (write-once) + Mission Control inbox item kind `csi` → inbox.py → ledger `csi.scored`
       (totals recomputed by the studio PC; the client's numbers are never trusted)
  GET  /api/console/sonicforge/audio?id=                     soundtrack takes, now with Range
```
The manifest is reusable by the later Client Workspace. A client surface filters out `sealed_by`, `internal_control` and
blind items, and keeps the rest.

**Tests**
- `node scripts/test-sound-listen.mts` (75). It runs the real route handlers with injected I/O and synthetic data:
  - CSI math and the pass rule
  - submission validation (all 24 required, halves only, weights preserved, client totals ignored)
  - auth 401/403
  - path allowlist and traversal 400
  - sealed 423 then open after submit
  - presentation 404s (hidden, aliased, window, asset, blind, control)
  - Range 206 and multi-range not forwarded
  - no Blob URL in responses
  - key never read or sent before submit
  - write-once 409
  - inbox item
- `python test_inbox.py` (mission-control): `csi.scored` is recomputed, admin-only, idempotent.
- `FG_WEBPACK=1 FG_PORT=8812 node --env-file=<platform>/.env.local scripts/verify-sound-listen.mjs <slug> [outDir]` is the render check.
  - On the **real** production it is read-only, and any non-GET to its listen route is blocked at the network layer.
  - A **synthetic fixture** production exercises submit → reveal and is deleted afterwards, including its inbox item.

**Still open**
- CSI on the version records stays null. The submitted scores live in the scores blob and the ledger. Mapping them onto
  version CSI (after the reveal, through the producer) is not built, and the workbench uploader still refuses a non-null CSI.
- The transport uses one `<video>` element and the browser clock. It is not frame-accurate, and there is no
  gain/mute/solo preview (L07–L09 partial).
- Takes that only exist as FLAC/WAV, or have no file (the motif sting), are not playable.
- No presentation-safe sound projection: the room stays dark while presenting.

## Acceptance status
| Gate | Status |
|---|---|
| L01 existing route, shell, Helix and asset identity reused | Met for step A: same Sound Suite room, FORGED shell, one Helix, Mission Control production slug, real version ids and hashes. |
| L02 real tool operation publishes a scoped event with attempt and evidence hash | Met: sonic_checks runs are wrapped and published to the workbench and the MC ledger. |
| L03 real 17-line measurement, with method and resolution | Met on the latest build. All 17 lines are joined by label. The residual after source → placement → picture lock → program shift is 0 ms on all 17. Resolution is reported per method. The residual is a **bookkeeping check** (timeline position vs the build's own placement reports); it is not a sync pass. Remeasuring the encoded render is L05 and is not done. |
| L04–L20 | Not started (below). |

## What is left (L04–L20)
- **L04** Failure and retry visible. The failed event exists and is tested, but there is no retry UI or Mission Control retry link.
- **L05 / L10** Device latency. A rendered-residual regression after re-encode (cutengine offset tests) is not yet wired into the event stream, and there is no per-device latency calibration UI.
- **L06** Picture stream hash. Packet hash, PTS and frame count are not measured per version (only the timeline's locked-picture sha).
- **L07–L09** Playback (partly met, SOUND-LISTEN-SCORE).
  - Authorized preview assets are in private Blob, with one transport, A/B at the same playhead and the level-match gain applied.
  - Still needed: a frame-aware native audio clock, and reversible mute/solo/duck/nudge previews.
- **L11–L13** Proposals.
  - Proposals are local drafts only.
  - Still needed: server-side proposal store with revision compare-and-swap, 409 conflict UI, undo, and a server idempotency check for proposals.
- **L14** Live events. There is no live SSE event stream with a resumable cursor; the console polls the snapshot.
- **L15** Role denial. Denial is enforced for events and the snapshot. Files and proposals have no endpoints yet.
- **L16** Write boundary. No writes exist from the UI. The signed write boundary (GEN-BRAIN-012) is still needed before anything is submitted.
- **L17** Real level-matched comparison with human listening, still to do. The matched-gain labels exist; CSI stays null.
- **L18 / L19** Still to do:
  - timing and latency measurements
  - full keyboard and mobile pass (a 390 px screenshot is captured)
  - baseline regression
  - rights and licence evidence per sound
  - rollback
- **L20** Costs are zero: no paid provisioning or GPU, CPU only.
