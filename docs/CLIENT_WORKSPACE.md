# Client Workspace (order CLIENT-WS-BUILD, 2026-12-09)

There are two doors onto one portfolio record:

- **Client Workspace.** The staff door, in the Enterprise console room `client`.
- **Creative Studio.** The client door, at genovus.io `/creative-studio`.

The asset workstation, the Files panel and Helix read the same record. Nothing is attributed by guessing.

## The record

| Layer | Where | What |
|---|---|---|
| Asset + tool registry | private Blob `missioncontrol/registry.json` (genovus.registry/1) | Holds per account the productions and the Drive folders. Holds per production the assets (kind, version, status, plays_in, media, locations, delivered, client_ready, internal), links, tools in use, people, file trees and Drive upload status. It is hand-kept with provenance in the private Mission Control checkout (`registry/productions.json`), validated and indexed by `registry_publish.py` + `file_index.py`, and uploaded by `scripts/upload-registry.mjs`. |
| Workspace state | private Blob `clientworkspace/<account>/state.json` (clientworkspace.state/1) | Holds the client-ready and client-scoring flags, timecoded comments, requests (drafts), visits, CSI scores, reference uploads and client Helix turns. Writes are read-modify-write with `ifMatch` and three retries. |
| References | private Blob `clientworkspace/<account>/uploads/<id>-<name>` | Server-made names, inside the account's prefix. |
| Mission snapshot | existing | Supplies the stage, kind and accent for each production. |

There is no database migration. When this moves into Postgres, the table that fits is `client_workspace_events`:

- columns: `tenant_id`, `account_key`, `production`, `asset_id`, `kind` (flag | comment | request | visit | score | upload | helix), `body jsonb`, `by_user`, `at`;
- protection: row-level security on `tenant_id` for client members and staff-only writes for `flag`.

The state file maps onto it one to one.

### Who is a client member

A client member is a person whose existing tenant membership matches the account's `tenant_slug` in the registry. Sign-in stays as it is today: an emailed link, existing users only. There is no new password handling.

## Visibility (fail closed)

- **The client sees only client-ready items.** That means assets the registry marks `client_ready` (versions in a client room, or delivered), unless a staff flag hides them, plus anything an admin or account lead switches on.
- **Internal work is never shown by default.** Internal work means blind exam sets, studies, unreleased surprises and packages not sent. It is internal when the registry says `internal`, and also by name (blind, exam, study, surprise, …) as a second guard. Releasing it needs an **admin** plus an explicit confirm; the API answers 409 without the confirm.
- **A production with nothing released stays invisible.** Surprises stay surprises.
- **The client payload is one projection** (`clientView`). Storage keys, local paths, Drive ids, locations, costs, lint, the journal, Sovi notes and staff fields are not in it. A last-line guard (`clientLeaks`) refuses a payload that would leak any of them.
- **Media:** `/api/creative-studio/media?asset=<id>` streams only a client-visible asset of the caller's own account, with Range passed through.
  - Sound Suite media (`missioncontrol/media/...`) goes through the Sound Listen manifest adapter: only listed versions that are not sealed and not internal controls. Blind letters are never streamed.
  - The Blob URL never reaches the browser.
- **Files on the client side:** only Drive files in folders already shared with the client, as Drive links. Never a local path.

## Staff door: Client Workspace

The room `client` in `/console/enterprise/client` (the Project Grid stays below it). Per account, it shows:

- what the client sees right now;
- every asset with a **Client sees it** switch and a **Client scoring** switch (playable items only);
- internal and hidden items marked;
- unread notes and last visit;
- the inbox: comments with timecodes, requests (via the form or Helix) with a status, references and scores;
- visits;
- the account's Drive folders;
- **See exactly what the client sees**: a read-only staff preview of `/creative-studio?as=<account>`;
- per asset, a **Workstation** link (`/console/enterprise/mission?ws=<slug>&asset=<id>`) and its **Files** panel.

Presentation mode shows the same UI over synthetic accounts, read-only, without Files or workstation links.

API: `/api/console/client-workspace`. It is staff only.

- GET returns the list, `?account=` for one account, or `?view=present` for the replica.
- POST takes `flag`, `request` or `read`.

## Client door: Creative Studio

`/creative-studio` (home) and `/creative-studio/<production>`. The `proxy.ts` matcher refreshes the session, and `/go` sends client members here.

Clients can:

- watch or listen in the client-scoped player;
- open the rooms and magazines the registry marks `client`;
- leave **timecoded notes** pinned to the playhead; clicking a timecode seeks to it;
- **ask for something**: a request is a DRAFT for Genovus and never runs by itself;
- **score** items an admin sent for client scoring, on the Sound Suite's CSI v1 eight criteria and weights (20/20/15/10/10/10/10/5; index out of 100);
- **share references**: images, PDF, MP3, WAV, MP4 or text, up to 4 MB, with the type checked from the bytes;
- **Ask Helix.**

The page is in the Genovus brand: the GEN·egg·VUS wordmark via `Wordmark`, the real egg SVG, orange #F58C36, a cinematic first screen, and a quiet "Powered by Genovus Motion" at the foot.

### Client Helix scope

`/api/creative-studio/helix` asks Helix with `clientBrief(clientView(...))`, which is the client's own projection and nothing else. Other clients, costs, the journal, Sovi notes and internal versions are not in the brief, so Helix can't see them. The rules tell it to answer only from the brief. A change the client asks for becomes a request draft (note `title :: detail`), which shows in the staff inbox as "via Helix".

## Files panel and Drive uploads

See `docs/ASSET_WORKSTATION.md`, section "Files panel". In short:

- Uploads to Drive are admin-only, queued requests (inbox kind `drive_upload`).
- The studio PC executes them into the Drive for Desktop mirror.
- Sharing never changes, and the web app holds no Drive credentials.

## Tests

- `node scripts/test-client-workspace.mts` covers:
  - client A can never read B;
  - hidden and internal assets are 404;
  - only staff flag, internal needs admin plus confirm;
  - drafts, scoring, the visit throttle and read-only previews;
  - upload size and type limits;
  - payload leak checks and client Helix brief scope;
  - the Sound Listen media adapter.
- `node scripts/test-asset-files.mts` covers the Files panel and upload queue: path traversal, admin-only, and no local paths reaching clients.
- `node scripts/test-asset-workstation.mts` covers registry attribution and presentation leaks.
- Mission Control: `python test_drive_upload.py`.
- Render check (local dev only): `scripts/render-client-workspace.mjs <out> workstation files helixfiles workspace studio`.
  - The `studio` part needs a dev server with `CLIENT_WS_FIXTURE=1`, which means synthetic accounts and a local state folder. It never touches real client data and cannot run on a deployment.
  - Its client Helix answers came from a local model stand-in (`GEMINI_API_BASE`); the brief it answered from is the real one.

## What the operator does

1. Create a platform tenant for each client account, invite its members with the existing invite flow, and set `tenant_slug` for the account in `registry/productions.json`.
2. Production env: `BLOB_READ_WRITE_TOKEN` (exists), `HELIX_ACT_SECRET` or `CRON_SECRET` (for the Yes cards), and an LLM key for Helix (exists).
3. Studio PC: the live loop runs `registry_publish.py` + `upload-registry.mjs`. Add `python drive_upload.py run` for the Drive upload queue.
