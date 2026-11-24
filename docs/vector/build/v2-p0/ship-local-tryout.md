# ship-local-tryout: ship-json-tryout

Branch `ship-local-tryout`, cut from origin/main `f3db26e12`. It covers one Vector v2 leftover item, ship-json-tryout
(P2). Ship Desk stays unlisted: `VECTOR_SHIP_DESK` is unchanged, `vector ship` stays hidden from `vector --help` (H1),
and nothing here reaches anyone before the owner publishes a CLI release. No flag changes.

Files: `packages/engine/src/cli/cmd/ship.ts`, `packages/engine/test/cli/ship.test.ts` and this file. No new file beside
them. Overlap checked on 2026-11-23: no open PR (#68, #73, #86, #87, #89-#97) and no local wave-B or wave-C branch
touches any of the three.

## 2026-11-23, ship-json-tryout: `vector ship capture --local`

**The gap.** `.vector/ship.json` could only be tried through Ship Desk's hosted capture: `vector ship capture --pr <n>`
needs a capture ticket and a card from vectordev.ai, reads the file from the pull request's base commit, and uploads.
Someone writing the file had no way to see whether it was valid, or what its screenshots look like, before a Codium run
opened a pull request (the A49 notes list this under "Not done").

**The fix** (`ship.ts`). A new mode of the existing hidden command:
`vector ship capture --local [--keep <dir>] [--chrome <path>] [--no-sandbox]`.

- `--pr` is no longer `demandOption`. `.conflicts("local", ["pr", "ticket"])` refuses `--local` together with `--pr`
  or `--ticket` before the handler runs. With neither `--pr` nor `--local`, the handler's existing `--pr` refusal
  still answers (its text now also names `--local`), exit 1.
- `localCaptureProblem(env, exists)` runs first: `VECTOR_CAPTURE_TICKET` set at all is refused (that is Ship Desk's
  capture job, whose capture is `--pr`), then the capture job's own `captureEnvironmentProblem` (OIDC, a run token,
  `VECTOR_CLI_TOKEN`), because the repository's commands run in both modes.
- `localShipJson(dir)` reads `.vector/ship.json` from the working tree (`process.cwd()`) and checks it with
  `ShipDesk.parseShipJson`, the parser the server and the capture use. When it refuses, `shipJsonProblems(text)` names
  each problem on its own line: too large, not JSON, not one object, then `install`, `build`, `start`, `port` and
  `routes`, each checked alone with that same parser beside fields known to be good (so the lines cannot drift from
  the parser's verdict, and a file the parser accepts never gets a line). A missing file says to run from the
  repository's root. The command prints each line as an error and exits 1. Nothing has run at that point.
- Only then the platform check (Linux or macOS; on Windows the valid file is confirmed and the screenshots refused),
  the browser (`--chrome`, `CHROME_PATH` or Chrome on PATH, as before), the output folder (`--keep`, resolved, or a new
  `vector-ship-local-*` temporary folder) and a temporary Chrome profile that is removed afterwards.
- `captureLocal({ship, dir, out, runner, log})` says `LOCAL_NOTICE` (one line: the file's install, build and start
  commands run on this computer, Chrome shoots each route, nothing is uploaded), then reuses `shootSlot` for the
  "after" slot of the checkout with every route the file names: the same install and build limits, the same
  `childEnvironment` (no Vector ticket, token or secret), the same port wait, the same PNG checks, the app's process
  group stopped afterwards. It never builds a `CaptureApi` and takes no `send`.
- The command ends by printing the folder and one line per screenshot (`after-<n>.png` and its route). No screenshot
  at all is an error, exit 1. A failing install or build is an error, exit 1.
- The capture path (`--pr`) is unchanged apart from the refusal text above.

**Lead rulings** (from the branch spec, recorded here, plus two of this branch's own).

- Local mode never contacts vectordev.ai, never uploads, needs no ticket and refuses when a capture ticket is present,
  so the Actions capture job's guarantees (`captureEnvironmentProblem`, untouched) stay as they are.
- It runs the repository's own install, build and start commands on the person's computer, which is what they asked
  for; the command says so in one line (`LOCAL_NOTICE`) before anything runs.
- No new flag: the command is in the hidden `vector ship` group and reaches users only with a CLI release (owner).
- This branch's ruling 1, the safer option: local mode also applies `captureEnvironmentProblem`, which the spec did not
  ask for. The repository's commands run either way, so a job that can mint OIDC tokens or holds a run token or
  `VECTOR_CLI_TOKEN` is refused in both modes; a person with `VECTOR_CLI_TOKEN` exported is told to unset it for this
  command. `VECTOR_CAPTURE_TICKET` is refused when set at all, even empty, since an empty one still marks the capture
  job.
- This branch's ruling 2: "exactly one of `--pr` and `--local`" is a yargs `.conflicts` plus the handler's `--pr`
  refusal, not a yargs `.check`. A check that throws reaches index.ts's fail handler with an error object, which it
  rethrows to the top-level catch as "Unexpected error" with a stack; `.conflicts` fails with a message only, which
  index.ts prints as one error line and exits 1. The file is validated before the platform check, so a Windows user can
  still check the file.

**Spec departure, for the reviewer.** The spec's no-request case names "a send fake that throws on any call". The local
mode takes no `send` and builds no `CaptureApi`, so there is nothing to pass one to. The test replaces
`globalThis.fetch` instead: Ship Desk's `send` is `Egress.fetch("ship-desk", ...)`, whose default sender is the global
fetch, so any request at all (vectordev.ai, a storage link, anything else) lands in the fake, which records it and
throws. The test requires the record to stay empty.

**Tests** (`test/cli/ship.test.ts`, new describe "trying .vector/ship.json on this computer (--local)"; the file's
`ship()` yargs helper moved unchanged from the INV-P1 describe to file scope so both describes use it). The new tests
load the new exports with `await import(...)`, as the file's ticket tests already do, so on main they fail one by one
instead of the whole file failing to load.

- T1 "shoots each route of the working tree's file into the folder, and makes no request": a valid file in the working
  tree, the existing fake `Runner`, the global fetch replaced by the throwing fake. `localShipJson` returns the parsed
  file; `captureLocal` logs `LOCAL_NOTICE` first, then exactly the configured install, build and start in the checkout,
  one shot per route on port 4100 and the app's stop, with no git call (no base commit, no worktree). It writes
  `after-1.png` and `after-2.png` (PNG by signature) into the folder, the commands see `PORT=4100` and no ticket, and no
  request was made.
- T2 "an invalid file names each problem, exits non-zero and runs nothing": a file with an empty `install`, port 80 and a
  route with a host. `localShipJson` returns the three problem lines. `vector ship capture --local` run through yargs from
  the working tree (with a browser path that does not exist, so nothing could start even if a check were missing) prints
  exactly those three lines as errors and nothing else (no notice, no browser lookup) and sets exit code 1. A missing
  file gives the run-from-the-root line.
- T3 "each problem is the server's own parser's verdict, field by field": a valid file and a minimal one give no lines;
  nine invalid files (not JSON, an array, `null`, over 16 KB, `{}`, bad `build` and `start` and a string port, duplicate
  routes, no routes, a fractional port with a `//` route) give exactly their lines, and the server's parser refuses each.
- T4 "a capture ticket, a pull request or the capture job's own refusals stop it before anything runs": with a valid file,
  `--local` with `VECTOR_CAPTURE_TICKET` set prints only the ticket refusal and exits 1 (without it the command would go
  on to look for the missing browser); `--local --pr 12` and `--local --ticket <ticket>` are refused by yargs ("mutually
  exclusive"); `--local` with `ACTIONS_ID_TOKEN_REQUEST_URL` set prints only the OIDC refusal; `localCaptureProblem`
  answers as described; and with neither `--pr` nor `--local` the command still asks for `--pr` (off Windows).

Each command-level run clears the Ship Desk variables, runs from the test's temporary folder, and restores the folder,
the variables and the exit code, as the INV-P1 tests do.

**Evidence: not yet run.** The drafter held no Bun turn, so nothing was typechecked, formatted or run. The verifier
records the results here. From `packages/engine`, the file alone: `bun test --timeout 30000 test/cli/ship.test.ts`.

- Green, expected: every test passes (the 14 existing and T1-T4).
- Red-before: put main's `ship.ts` back with `git checkout origin/main -- packages/engine/src/cli/cmd/ship.ts`, tests
  unchanged; restore with `git checkout HEAD -- packages/engine/src/cli/cmd/ship.ts`. Expected: T1-T3 fail
  (`localShipJson` / `shipJsonProblems` is not a function), T4 fails on its first command (main's yargs: "Missing
  required argument: pr"), and the 14 existing tests pass.
- Mutations, each on the fixed file, then restored and its sha256 compared with the one below:
  - M1 (spec): route local mode through the capture API. In `captureLocal`, before `shootSlot`, add
    `await captureApi({ site: siteOrigin(undefined), ticket: "x" }).card(1).catch(() => undefined)`. Expected: T1 red
    (one request recorded, to `https://vectordev.ai/api/ops/uploads`).
  - M2 (spec): skip validation. In `localShipJson`, replace `ShipDesk.parseShipJson(text)` with
    `JSON.parse(text) as ShipDesk.ShipJson`. Expected: T2 red (a "valid" answer, and the command prints the browser
    error instead of the three problems).
  - M3: drop the `VECTOR_CAPTURE_TICKET` check in `localCaptureProblem`. Expected: T4 red (the browser error instead of
    the ticket refusal).
  - M4: drop `.conflicts("local", ["pr", "ticket"])`. Expected: T4 red (`--local --pr 12` resolves instead of
    rejecting).
- sha256 of the files as committed, to compare after each restore: `ship.ts`
  `2c540b015993a56e4531c8f71c1597ad6504aa8aafca16a2004c648da3c390d8`, `ship.test.ts`
  `17af326bff4780454803b4415d165c954e9c80dcc57bd0b8a23cb99852f4c2a0`. If prettier or a review changes either file, the
  verifier records the new sums.
- M1 assumes Vector Local is off in the test process (Egress's default, `LocalPolicy.OFF`); with it on, the capture
  API's request would be blocked before the fake sees it.

**Not run.** A real Chrome, a real app started from a real `.vector/ship.json`, and the real CLI binary (`vector ship
capture --local` through index.ts's fail handler) were not used: the runner is the existing fake, and the yargs runs
use the test's own fail handler. `nodeRunner`, `findChrome` and `shootSlot` are reused unchanged and were already only
read from code for the capture job (A49 notes, "Never exercised anywhere").

**What could go wrong.**

- The try-out runs the repository's own commands unisolated, as the capture job does; that is the point of it, and
  the notice says so first. A person who runs it in an untrusted checkout runs that checkout's code.
- `--keep <dir>` writes `after-<n>.png` into that folder and replaces files of the same name there. A shot Chrome wrote
  but that is not a usable PNG (or is over 5 MB) is logged and left in the folder.
- Routes are shot in the order the file names them; nothing is cut for a card's image count, since there is no card.
- `shipJsonProblems` names fields by re-running the server's parser on one field at a time. If the parser ever gains a
  rule across fields, a file can be refused with the fallback line ".vector/ship.json is not valid." until a line for
  it is added; it never accepts a file the parser refuses, because the verdict is always the parser's.

**Outside this branch's files, for the lead.** `packages/engine/test/spawn-inventory.test.ts` lists `ship.ts` as stance
`runner` with a why that names only the capture job. With `--local`, the same spawn sites (startShell and shoot; local
mode calls no git) also run as a person's own command on their computer, which is the `cli` stance's description.
The inventory test does not check stance-specific rules for either stance, so nothing fails; the why text could name
`--local` when someone next edits that file. `LocalSources`' `ship-desk` entry needs no change: local mode sends nothing
to vectordev.ai, and its only connection, the app on 127.0.0.1, is already allowed under Vector Local.

## Lane pointers to fold back

- `docs/vector/build/codium-a49-ship-desk-notes.md`, "Not done": the bullet "A local try-out mode for
  `.vector/ship.json`" is closed by this branch: `vector ship capture --local` (still hidden, no upload, no ticket).
  The CLI row of its summary table can add the mode in one clause.

## Owner items

None. `vector ship` stays hidden and ships only with an owner-published CLI release.
