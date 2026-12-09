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
- **L07–L09** Playback.
  - There is no audio playback yet.
  - Needed: authorized preview assets in Blob, one transport (native audio clock, frame-aware), A/B at the same playhead, and reversible gain/mute/solo/duck/nudge previews.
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
