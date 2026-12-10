# Helix ⇄ Mission Control link (HELIX-MC-LINK)

Helix, the operator's digital twin on the Enterprise console, can now take part in live work instead of only reading
about it. It can read Mission Control live, put decisions, notes and resolved asks into the journal, draft orders,
approve or decline drafts, and record the operator's verdict on a delivered version. Everything Helix writes goes
through a Yes card first and can be undone for ten minutes.

## The tools Helix has

Enterprise context only, voice and typed. Helix never gets them in presentation mode.

| Tool | What it does | Who |
|---|---|---|
| `mc_status(order?, project?, since?)` | Reads the staff `state.json` live when called. Returns orders (running, stale, queued and draft first) with worker and latest checkpoint, the production's milestones, journal entries and verdicts in the window, and inbox items the studio PC hasn't applied yet. | staff |
| `mc_waiting()` | Lists open asks with their keys, drafts waiting for approval, and inbox items not yet applied. | staff |
| `mc_record(kind decision\|resolve\|note, text, key?, project?, order?)` | Puts a Yes card up. A resolve must match one open ask by key. | staff |
| `mc_draft_order(project, title, done_when, lane, budget?)` | Puts a Yes card up for a draft order named `HX-<PROJECT>-<MMDD>-<xxx>`. | staff |
| `mc_approve_order(order)` / `mc_decline_order(order, reason?)` | Puts a Yes card up. Works only on an order in state `draft`. | admin |
| `mc_verdict(project, version, verdict approve\|changes, notes, at_seconds?)` | Puts a Yes card up for a verdict, for example "v2.3 is the final" or "card 2 too loud at 1:04". `at_seconds` accepts `1:04` or `64`. | admin |
| `mc_confirm(token)` | Voice only. Records the change after a spoken yes. Typed Helix can't call it; there the person taps **Yes, record it**. | the person the card was made for |
| `mc_undo(token)` | Voice only; typed gets an **Undo** button. Withdraws a recorded change within ten minutes. | the same person |

Code locations:
- Tool declarations, rules, checks and tokens: `lib/helix-mc-tools.ts`. It is light, so voice setups and the plain-Node check can load it.
- Blob reads and writes: `lib/helix-mc.ts`.
- Voice tools and the typed Yes/Undo buttons: `app/api/helix/mc/route.ts`.
- Typed lookups and the card: `app/api/helix/enterprise/route.ts`.
- Voice dispatch: `components/vision/HelixTour.tsx`.

## Flow

```
Helix (voice or typed)                        production (Vercel)                         studio PC (local)
mc_record / mc_draft_order / ...  ──►  planWrite: checked against live state.json
                                        signed token (10 min, this user)  ──► Yes card in the thread
person says yes / taps Yes        ──►  confirmWrite: re-checks user + role
                                        put missioncontrol/inbox/<ts>-<hash>.json (private, no overwrite)
                                                                                     inbox.py pull (every refresh cycle)
                                                                                       list top-level inbox items, time order
                                                                                       item → ledger events (mc.append, ids
                                                                                       derived from the item id)
                                                                                       move blob → inbox/done/ or inbox/rejected/
                                                                                     publish.py → state.json (Blob)
mc_status / brief / console      ◄──  loadMission('staff')  ◄────────────────────────  (within about 5 minutes)
```

What each inbox item becomes in the ledger:

| Inbox kind | Ledger result |
|---|---|
| `decision`, `note`, `resolve` | `session.decision`, `session.note`, `session.resolved`. These are journal events, so they appear in the WITH THE OPERATOR TODAY brief. |
| `order_draft` | `order.queued` with `drafted_by: Helix`. Its state is `draft`, and `orders.py claim` and `orders.py run` both refuse it. |
| `order_approve` | `order.approved`. The order moves from `draft` to `queued` and becomes claimable. |
| `order_decline` | `order.declined`. The order's state becomes `declined`. |
| `verdict` | `version.verdict` with `{version, verdict, words, at_seconds}` in its evidence, in the Direction department. |
| `undo` | A compensating event; the ledger stays append-only. See the next table. |

How each undo compensates, by the kind it undoes:

| Undone kind | Compensating event |
|---|---|
| journal entry | `session.retracted`. The entry leaves the journal. An undone resolve reopens its ask. |
| draft | `order.cancelled` |
| approval | `order.unapproved`, which puts the order back to `draft`. If a worker has already claimed it, the event is recorded but the order is left as is. |
| decline | `order.undeclined`, which puts the order back to `draft`. |
| verdict | `version.verdict_retracted`. The staff feed shows the verdict as "(withdrawn)". |

Idempotency:
- The same yes always writes to the same blob name: the time plus a hash of the signed body. A second tap, or a voice yes followed by a tap, finds the blob already there and reports "already recorded".
- Ledger event ids are derived from the inbox item id, so re-applying adds nothing.
- A blob moves to `done/` only after its events are appended, so a crash in the middle of a pull just re-applies and gets the same result.
- An item that fails validation goes to `inbox/rejected/` and the reason is printed to `out/inbox.log`. Validation failures are an unknown production, a non-admin approval or verdict, a duplicate order id, or an empty text.

## Trust model

- **Who:** Genovus staff only, behind the same gate as Enterprise Helix (`viewer.staff`). Any staff member can record and draft. Approving, declining and verdicts are for `admin` only (the operator's authority, `MC_APPROVER_ROLES`). The role is checked three times:
  - when the card is made
  - again at the yes
  - again by `inbox.py`, against the role written into the item
- **Signed tokens:**
  - HMAC-SHA256 under its own domain (`genovus helix mission control v1`), so tokens can't be replayed in the agency or Studio confirm lanes.
  - Each token is bound to the signed-in user id and carries exactly what will be recorded. It is valid for ten minutes.
  - If no secret is set, nothing can be written (fails closed).
  - Write tokens and undo tokens are separate types.
- **Logged:**
  - Every recorded item carries `by {id, name, role}`, and its ledger events carry `authorization {via: helix, by, name, role, inbox}`, with the actor `Helix (for <name>)`.
  - The route logs each confirm and each undo.
- **Undo window:** ten minutes after the yes, for the same person only. Undo writes a compensating item and never deletes anything.
- **Presentation lockout:**
  - While the console is in presentation mode, `/api/helix/session` refuses a staff voice session, so no Mission Control tools are offered and the operator journal in the brief is never read aloud.
  - Turning presentation on mid-conversation ends a live enterprise voice session ("Voice paused for presentation mode."), because that session's brief holds the journal.
  - `/api/helix/mc` refuses requests flagged `present`.
  - The voice client refuses `mc_*` calls while presenting.
  - Presentation Helix (`/api/helix/enterprise/present`) reads only `showcase.json`, which never contains the journal, drafts, declined orders, verdicts, Sovi items or inbox data. `publish.leak_check` fails the publish if any of them appear.
- **Nothing outward:** these tools never send, post, spend or message anyone. An approved order is only claimable; a worker still claims it through `orders.py`.

## Sovi digest

`publish.py` adds `bridge.sovi` to the staff `state.json`: the newest 10 Sovi items, each with title, kind (`from Sovi`, `to Sovi` or `mention`), ET timestamp and a one-line summary.
- Version 1 reads lines in `genovus-motion-bridge/ACTIVITY.md` that name Sovi. There is no local mirror of Sovi's files yet, so the summary is the line's first sentence.
- `brainBriefLines` gives Helix one line for the digest.
- The digest is never in `showcase.json`.

## Running the pull (studio PC)

```
cd C:/Users/mrbee/Projects/genovus-mission-control
python inbox.py pull              # apply new items, move them, publish
python inbox.py pull --dry-run    # list what would happen; changes nothing
python inbox.py pull --no-publish # apply only (the refresh loops publish right after)
python test_inbox.py              # 7 tests on a temporary ledger (MC_LEDGER), never publishes
```

- Blob access goes through `inbox_blob.mjs`. It runs with the platform's `.env.local` (`BLOB_READ_WRITE_TOKEN`) through `node --env-file`, as the uploader does. Python never sees the token.
- Cadence: `refresh_loop.sh`, `live_loop.sh` and `live_loop_light.sh` each now run `python inbox.py pull --no-publish` at the start of every cycle, before `collectors.py` and `publish.py`. That is every 5 minutes, or every 10 minutes in the light loop.
- Without a loop running, Helix's changes wait safely in the inbox. `mc_status` and `mc_waiting` list them as "not yet applied", so Helix doesn't repeat them. Start a loop, or run `python inbox.py pull` by hand.
- Production check: `node scripts/verify-helix-mc.mts` runs 36 checks: tools, plans, tokens, roles, the presentation lockout, and an end-to-end apply through `inbox.py` on a temporary ledger.

## Operator steps

1. **Env vars (production):** nothing new. The link uses the existing vars:
   - `BLOB_READ_WRITE_TOKEN`, which Mission Control already uses.
   - `HELIX_ACT_SECRET`, which falls back to `CRON_SECRET`. The agency confirm lane already uses it. If neither is set, Helix says it isn't set up to make changes yet.
   - Check in Vercel that one of the two secrets is set. The local `.env.local` has neither, so writes fail closed in local dev; reads still work.
2. **Roles:** approving, declining and verdicts require the `admin` staff role. Anyone else gets a plain refusal.
3. **Keep a refresh loop running** while you want Helix's changes to land, for example `bash live_loop_light.sh`.
4. **Deploy:** the branch is `helix-mc-link`. Preview first; it isn't deployed.

## Known gaps

- Playing or opening a version's media by voice is out of scope; Helix says so.
- Changes land on the studio PC's next refresh (up to about 5 minutes, or 10 in the light loop), not instantly. Helix is told to say "it lands within a few minutes".
- The Yes card and the Undo button exist only in the open browser thread. They aren't saved with the thread, so a reload drops the card. The token simply expires.
- An undo of an approval after a worker has claimed the order is recorded but leaves the order running.
- Voice confirmation depends on the model echoing back a long signed token, the same pattern as the Studio lane. A garbled token fails closed; tapping the card always works.
- Draft and declined orders show in the Mission Control console with no special styling (its layout is unchanged while the workstation vision is pending).
- The Sovi digest v1 is built from ACTIVITY.md lines, not from Sovi's own files, so its kinds are heuristic.

## Files and Drive uploads (2026-12-09)
- `mc_files` (read): where a production's work lives, from the asset + tool registry: studio-PC package path, files and
  size, Drive folder links and whether they are shared outside Genovus, delivered-to, Drive upload status.
- `mc_drive_upload` (write, admin only): plans a copy of an asset's studio-PC package (or one indexed file) into one of
  the production's Drive folders with a verified Drive for Desktop mirror; Yes stores inbox kind `drive_upload`; the
  studio PC's `drive_upload.py run` executes it. Sharing is never changed; the role is re-checked at Yes time; undo
  withdraws a request that has not run.
