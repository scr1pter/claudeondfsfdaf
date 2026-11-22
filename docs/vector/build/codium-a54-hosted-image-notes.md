# A54: Image and hostd

A54 builds the cloud computer itself: the image every computer starts from, the boot step that locks it down on every
session, and hostd, the daemon that runs the session on the computer. It builds on A52 (the provider, the viewer port,
the run-API host) and A53 (the boot command, the heartbeat, viewer tokens, the files flow). No image was built, pushed
or baked, and no provider, GitHub, Cloudflare or other service was called. Nothing was deployed or pushed.

## What changed

| Area | Files |
|---|---|
| Image | `packages/hosted-computer/image/Dockerfile` (Alpine pinned by digest), `boot.sh`, `boot-lib.sh`, `nftables.conf`, `chromium-policies.json`, `credential-guard.js`, `viewer.html`, `viewer.js` |
| hostd | `src/hostd.ts` (entry, real services, the agent's socket), `daemon.ts` (session loop), `computer.ts` (actions and screenshots), `actions.ts` (the computer-use format), `guard.ts` (the browser's debugging pipe and the guard), `procs.ts` (pausing and reaping), `git.ts`, `recorder.ts`, `wipe.ts`, `run.ts`, `run-api.ts`, `limits.ts` |
| Viewer | `src/viewer-proxy.ts`, `rfb.ts`, `websocket.ts` |
| Scripts | `script/bake-snapshot.ts`, `script/microvm-check.ts` |
| Package | `package.json`, `tsconfig.json`, `.gitignore`, `.dockerignore`; root `bun.lock` (workspace entry only) |
| Tests | `test/image.test.ts`, `actions`, `computer`, `daemon`, `hostd`, `git`, `procs`, `recorder`, `wipe`, `credential-guard`, `viewer-proxy`, `bake-snapshot`, `source` (`.test.ts`); `test/docker/in-image.mjs` (runs inside the image in CI) |
| Schema and server | `packages/schema/src/hosted.ts` (`HANDOFFS`, `Heartbeat.generation`, `Heartbeat.handoff`, `HeartbeatAnswer.pack`); `api/_lib/hosted-sessions.ts` (parses and keeps them, sends `pack`); `test/hosted-sessions-api.test.ts` |
| CI | `.github/workflows/vector-codium.yml` (typecheck `hosted-computer`, job `hosted-image`); `.github/workflows/vector-codium-e2e.yml` (input `hosted`, job `hosted-microvm`) |
| Docs | `docs/vector/MODEL-PLANS.md`, `docs/vector/owner-actions/hosted-computer.md` ("The image"), `codium-deviations.md` ("A54 Image and hostd") |

No edits to `api/_lib/model-plan-*.ts`. No generator inputs changed.

## How it works

- **Boot** (`/opt/vector/boot.sh --run-host <host> --session <id>`, root, every session): checks the two arguments;
  verifies the base archive against the digest stamped in at build and reinstalls `/opt/vector` and the browser policy
  from it; refuses a disk below the image's minimum generation; loads the firewall and reads it back; mounts memory disks
  and the agent's 10 GB disk; starts the display (no TCP), VNC (a Unix socket only the viewer user can open), the viewer
  proxy (port 6080, its own user) and hostd. Any failure stops the boot before anything starts.
- **Firewall:** out loopback, replies, DNS to the resolvers in `/etc/resolv.conf`, tcp/443 and IPv6 neighbour
  discovery; in the viewer port and replies; the agent and the browser cannot reach the viewer port on loopback.
- **hostd** heartbeats every 30 seconds through the run-API host (node:https, only content-type, accept,
  content-length and user-agent headers, no credential). The first answer's job starts the agent as uid 10001 (setpriv:
  no new privileges, no capabilities, group share only, umask 022), the browser when the ramp allows (uid 10004, its
  sandbox on, `--remote-debugging-pipe`) and the recorder (2 fps, 1-minute segments). A take-over pauses every agent
  process and the recorder; wrapping asks the agent to finish and ends it 20 seconds before `wrapBy`; the end of a job,
  however it comes, stops the browser, wipes its profile and reports `done`. `pack` packs `/data/work`, the size is
  reported, the upload link's PUT follows, and the copy is dropped once accepted.
- **Actions** (`POST /v1/computer` on the agent's socket) take the local computer-use format and answer frames and
  JPEG/WebP data URLs at most 1280 wide. Before typing or pressing, hostd asks the credential guard in the browser;
  password, one-time-code and card fields and CAPTCHAs are refused and the computer handed to the person (the reason
  goes out as `handoff`).
- **Tool calls** (`POST /v1/tool`): at a call's end hostd kills its process group and anything started during it that
  left the agent's tree.
- **Git** (`POST /v1/git`): clone, fetch and push through mirrors only hostd configures, with a one-repository token per
  step while every agent process is paused; pushes to `vector/…` only, through a bundle.
- **Viewer proxy:** single-use, five-minute viewer tokens for this session, checked with the heartbeat's key; view
  connections get the picture only, control connections input only during a take-over.

## Tests run here (one file at a time)

| Package | File | Result |
|---|---|---|
| hosted-computer | `test/image.test.ts` | 20 pass, 3 skip (Docker, CI) |
| hosted-computer | `test/actions.test.ts` | 11 pass |
| hosted-computer | `test/computer.test.ts` | 14 pass |
| hosted-computer | `test/daemon.test.ts` | 8 pass |
| hosted-computer | `test/hostd.test.ts` | 14 pass |
| hosted-computer | `test/git.test.ts` (real git against local repositories) | 8 pass |
| hosted-computer | `test/procs.test.ts` | 4 pass |
| hosted-computer | `test/recorder.test.ts` | 3 pass |
| hosted-computer | `test/wipe.test.ts` | 2 pass |
| hosted-computer | `test/credential-guard.test.ts` | 7 pass |
| hosted-computer | `test/viewer-proxy.test.ts` (a real proxy and a stand-in VNC server) | 15 pass |
| hosted-computer | `test/bake-snapshot.test.ts` | 6 pass |
| hosted-computer | `test/source.test.ts` | 3 pass |
| root | `test/hosted-sessions-api.test.ts` | 25 pass, 1 skip (Valkey) |
| root | `test/hosted-copy.test.ts`, `test/hosted-reaper.test.ts` | 5, 21 pass |
| cloud | `src/workflow-compliance.test.ts` | 22 pass |

Also run here: `bun run build` once, then `node --check` on both bundles, importing them under Node (no Bun import in
either), and a Node smoke test of the bundled viewer proxy against a stand-in VNC socket. `boot.sh` ran up to its root
check; `boot-lib.sh`'s firewall and disk-generation steps ran with a stand-in `nft`.

Typecheck: `packages/hosted-computer` (`tsgo --noEmit`, src, tests and scripts), `packages/schema`, and the root
`tsconfig.json` (api) are clean.

What S7 needs and where it is checked: root-owned nftables that fail closed (`image.test.ts` statically and with a
stand-in `nft`; the Docker job boots the image privileged and unprivileged); the run-API host refusing browser
headers (A53's tests; hostd sends none, `hostd.test.ts`); GitHub tokens only inside hostd's git steps while the agent
is paused (`git.test.ts` with real git: never on a command line or on disk, only in mirror steps, pause before and
resume after, also on failure).

## CI only

- **The Docker job** (`hosted-image` in `vector-codium.yml`): builds the image with a stand-in CLI, boots it in a
  privileged container and runs `test/docker/in-image.mjs` (users, no sudo or setuid, the firewall, TCP listeners, the
  VNC socket, the agent's egress, the data disk, viewer tokens, the browser policy, the credential guard in a real
  Chromium, the wipe), then checks that boot fails closed without the right to load a firewall. Docker is not run on
  this Mac, so the Dockerfile has never been built: an Alpine package name, a binary path or an x11vnc flag that differs
  from what was written will first show there.
- **The real-microVM check** (`hosted-microvm` in `vector-codium-e2e.yml`, input `hosted`): needs Vercel's written OK,
  the hosted test team and four `codium-test` secrets. It is the only check of the firewall on the provider's kernel,
  the loop-mounted disk there, the provider keeping control after the firewall loads, A53's `sudo: true` boot on an
  image without sudo, and Chromium's sandbox.
- **Never exercised anywhere:** a real VCR push and bake, a real session end to end (the agent's side does not exist
  yet), recordings uploaded, and git against real GitHub.

## For later packages

- **The computer-use build (Codex):** the engine's computer tool can drive a cloud computer through
  `VECTOR_COMPUTER_SOCKET` (`POST /v1/computer {v: 1, input}`, the same input as the local tool), mark tool-call bounds on
  `/v1/tool` (with the call's process group), and use `/v1/git` for clone, fetch and push. Its Codium requests must go
  to the run-API host with no credential and no `Sec-Fetch-*` header (Node's fetch adds `sec-fetch-mode` by itself).
  - 2026-11-22, branch `hosted-engine-agent` (item 23): the engine side is built and stays a no-op unless the agent's
    environment is hostd's (core `HostedAgent.read`). Codium goes to the run-API host through node:https with no
    credential; the engine's hostd client, the computer action transport, the shell tool's bounds (two begins: one
    before the command starts, one with its process group) and git through `/v1/git` are in. Not wired yet: the
    computer tool's backend choice, a caller for git, and the handoff wait (`GET /v1/status` carries no `handoff`).
    Push answers one fixed line until the git-token route below exists. Details:
    `docs/vector/build/v2-p0/hosted-engine-agent.md`.
- **A55:** recordings are 1-minute segments in `/run/vector/rec/<session>/seg-NNNNN.ts` on the computer; uploading them
  for the report is A55's (hostd has no upload for them yet). Repository jobs need `POST
  /api/hosted/sessions/<id>/git-token {repository, access}` → `{token, expiresAt}` (a one-repository installation token,
  at most an hour), which no package has built.
- **A56:** the beat now holds `handoff {reason, since}`; status can show "Vector needs you" from it. The live view page
  is served by the computer at its viewer URL; control links close when control goes back to the agent (code 4001).
- **A58:** the image workflow builds `bun run build`, puts the musl CLI at `bin/vector`, builds with
  `VECTOR_IMAGE_GENERATION`, pushes to the hosted team's registry and runs `bake-snapshot.ts`. The Docker job may move into
  `vector-hosted-ci.yml`.
- **Server-side image floor:** hostd reports `generation`; making the server rebuild computers below a floor is not
  built.

## Not done

- No image was built, pushed or baked; no microVM was started.
- The git-token route, the agent-side wiring and recording uploads (above).
- bun.lock gains only the new workspace's entry. Nothing was pushed or deployed.

**Status, 15 Nov 2026 (Codium finish, H1b).** `daemon.ts` gained the download-only session (H1a's `mode: "download"`):
from an answer that says so before any job started, hostd starts no agent, browser, guard or recorder and writes no
viewer state, so the viewer proxy refuses every connection. It packs `/data/work` and uploads it when asked, drops the
copy after the PUT and keeps reporting `uploaded` with the size until the server confirms the upload and ends the
session; a `pack` or `upload` answered to a beat that said `uploaded` makes it pack again and upload anew (today's
server sends none). The job path's pack step is now `packWhenAsked`, shared by both paths and otherwise unchanged.
`hostd.ts` changed only in its header. The image, `boot.sh`, `boot-lib.sh` and the firewall are unchanged, and no
credential or host was added. A rebuilt image reaches a computer only when its disk is made again, so H1b reaches ended
plans' kept disks only if they were made from an image built after it. The server-side image floor is still not built;
when it is (H2a), it must exempt download-only starts. Tests here: `daemon.test.ts` 17 pass (8 new), `hostd.test.ts` 17
pass (1 new), `recording`, `source` and `image` (`21 pass, 3 skip`) unchanged; typecheck, `bun run build` and
`node --check` clean. The Docker job and the real-microVM check are CI and owner steps. `codium-deviations.md`
"Codium finish: H1 computer (15 Nov 2026)".

**Status, 15 Nov 2026 (Codium finish, H2a).** Closes "For later packages", "Server-side image floor", on the server side
only; the image, `boot.sh` and hostd are unchanged. Each computer now keeps the generation its daemon last reported in a
signed heartbeat (`hosted:generation:<account>` in `api/_lib/hosted-sessions.ts`, written in `recordHeartbeat` after
`requireDaemonBeat`), until the plan's disk days after that beat, the earliest the provider may delete the disk. With
`VECTOR_HOSTED_MIN_GENERATION` set, a job start passes over an included computer below it and is refused with 409
`HOSTED_REBUILD_REQUIRED` ("This cloud computer needs to be rebuilt.") when every included computer is below it, before
any lease, hold or provider call. A computer that never reported a generation, or whose report lapsed, passes.
Download-only starts (H1a), running sessions and their renewals are not checked. Nothing rebuilds a computer on its own:
deleting its disk (`eraseHostedComputer`) is the only rebuild. `GET /api/hosted/computers` marks such a computer
`rebuild: true` when it is included in a plan that has not ended. `boot.sh`'s own `check_disk_generation` is unchanged,
and per H1b's R4(d) it never acts on a resumed disk, so the server floor is the one that does. Tests:
`test/hosted-sessions-api.test.ts` "the image generation floor (H2a)" (10 cases), two cases in
`test/hosted-lifecycle.test.ts`, one in `test/hosted-jobs.test.ts` and the seeded hash in `test/account-delete.test.ts`,
run locally; the Valkey cases, the Hosted tests job and the Docker job are CI. Setting the floor is an owner step after
the image is rebuilt (`owner-actions/hosted-computer.md`, "The image floor"). `codium-deviations.md` "Codium finish: H2
generation floor (15 Nov 2026)".

**Status, 15 Nov 2026 (Codium finish, H2b).** The Dockerfile copies the CLI's three notice files from `notices/` in
the build context into `/usr/share/vector/` with mode 0644, right after `bin/vector`. Its final RUN makes the folder
root's with mode 0755. `.gitignore` adds `notices`. The image workflow fills `notices/` from the published release
(WP A58's `hosted-image.ts cli --notices`), and the CI Docker job fills it with stand-ins. `test/docker/in-image.mjs`
adds `/usr/share/vector` to the root-owned `find`, and checks the folder's mode, each file's owner and mode, and that
the agent can read each file. `test/image.test.ts` has 1 new case (22 pass, 3 skip). `boot.sh`, its base archive,
hostd and the firewall are unchanged. As with every image change, a computer gets the files only when its disk is made
from a newer image. `codium-deviations.md` "Codium finish: H2 image notices (15 Nov 2026)".

**Status, 21 Nov 2026 (v2 leftover P0, branch `hosted-download-billing`).** O2's hostd and daemon half
(`codium-deviations.md` "Codium finish: H1 computer (15 Nov 2026)", O2 and review finding F4). `packWork` now rejects
with `PackTooLarge` (exported from `daemon.ts`) once the packed output passes one upload's limit (5 GiB), after killing
the packer and removing the partial file; it waits for the file to be closed first, so no partial file is left. Any
other failure still rejects with an ordinary error. It takes an options object (`maxBytes`, `packer`, `dir`); the
default packer is today's `setpriv` + `tar` as the agent user, and the default folder `PACK_DIR`, so a test can stream
past the limit with a fake packer in a temporary folder. The daemon latches `packFailed: "too-large"` on
`PackTooLarge`, carries it in every later report and never packs again in the session (job and download paths alike);
other pack failures stay retryable. `boot.sh`, the image, the firewall and `BINARIES` are unchanged, and no image or
source pin moves (`test/image.test.ts`, `script/bake-snapshot.ts` and `test/bake-snapshot.test.ts` checked). This
reaches a computer only once the owner rebuilds the image and the computer's disk is made from it (R4(d)). Tests:
`daemon.test.ts` 18 pass (1 new), `hostd.test.ts` 19 pass (2 new), `source.test.ts`, `bake-snapshot.test.ts` and
`recording.test.ts` unchanged; typecheck and `bun run build` clean (no Node on the build machine, so `node --check` was
not run). The build record is `v2-p0/hosted-download-billing.md`.
