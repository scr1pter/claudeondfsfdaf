# cl-hands-records: Hands docs link, step metadata and lane records

Branch `cl-hands-records`, cut from origin/main `c89a69bd1` on 2026-11-25. It carries the six Hands items first drafted
on the local branch `hands-records-metadata` (cut from `edbc4a8c3`, never pushed, entry
`v2-p0/hands-records-metadata.md`, which this file replaces): OWNER-35 hands-user-guide-publish (agent half: hide the
link), D8-executed-count, D12.5-typed-handoff-reasons, HF-6-arm64-rows, HF-7-2-release-thread-credit and
hands-lead-rulings-D19-HF5. The dated sections below keep the draft's reasoning; "2026-11-25: assembled on
cl-hands-records" at the end records what changed in the assembly. The draft itself replaced the planned
`hands-docs-link.md`, `hands-computer-metadata.md` and `hands-ci-records.md`.

Hands stays off. No flag changes, `helperVersion` stays 1.0.15 (the native change is Windows-only fixture source), and
no generator runs: `ComputerPartMetadata` and `Computer.ToolInput` are not in `packages/sdk/openapi.json` or the
generated SDK types. `.github/workflows/computer-helper.yml`, `computer-workflow.test.ts`, `test.yml`,
`build-computer-helper.ts`, every `macos/` file, `identity.json` and `blocklist.json` are unchanged.

`docs/vector/build/hands-deviations.md` is not edited on this branch: open Codex PR #160 touches it. Every deviation
note the draft wrote there waits under "Lane pointers to fold back" below, and the other lane docs link to it there.

Test runs: neither the drafter nor the assembler held the Bun turn, so no test, typecheck or generator ran. Each section
names the test that fails without its fix and the mutation to run; the Bun-turn holder records the red run, the green
run and the sha256 after each restore (see "Runs" below).

## 2026-11-21, hands-user-guide-publish: the Settings docs link stays hidden while the guide is a draft

**Problem.** `packages/app/src/components/settings-v2/computer.tsx` always rendered a button opening
`https://vectordev.ai/docs/${Hands.DOCS}`. That page is an unrouted draft (`packages/web/src/drafts/docs/vector-hands.astro`,
pinned unpublished by `packages/web/test/docs-hands.test.ts`), and the Computer tab shows on every desktop, so the
link opened a 404.

**Lead ruling (recorded).** Hide the link behind `Hands.DOCS_PUBLISHED = false`. Publishing the guide is the owner's,
with the Hands release.

**Change.**

- `packages/schema/src/hands.ts`: `export const DOCS_PUBLISHED: boolean = false` next to `DOCS`. Typed `boolean` so
  publishing is a one-word change and nothing narrows on the literal.
- `packages/app/src/components/settings-v2/computer-model.ts`: `docsLink(published = Hands.DOCS_PUBLISHED)` returns
  `https://vectordev.ai/docs/${Hands.DOCS}` when published, else `undefined`. Imports `Hands` from
  `@vectordevai/schema/hands` (no imports of its own, so no cycle).
- `computer.tsx`: the `computer-actions` block is wrapped in `<Show when={ComputerSettings.docsLink()}>{(url) => …}</Show>`
  and opens `url()`, the pattern `everywhere.tsx` uses for its jobs link. No i18n change: `computer.settings.docs`
  stays, still read by the hidden button.

**Tests (fail without, pass with).**

- `packages/app/src/components/settings-v2/computer-model.test.ts`, "docs link > Settings links to the Hands guide only
  once vectordev.ai serves it": `docsLink(false)` is `undefined`, `docsLink(true)` is the URL, `Hands.DOCS_PUBLISHED`
  is `false` and `docsLink()` is `undefined`. Red before: `docsLink` does not exist (TypeError) and
  `Hands.DOCS_PUBLISHED` is `undefined`.
- `packages/web/test/docs-hands.test.ts`, "the unreleased feature's page stays out of the published docs until Hands
  ships": adds `expect(Hands.DOCS_PUBLISHED).toBe(false)`, so publishing the page, which must change this test, also
  flips the constant and brings the link back. Red before: `undefined`.
- Mutation: make `docsLink` ignore `published` (always return the URL). The model test goes red on `docsLink(false)`.

**Docs.** Pointers in `docs/vector/build/hands-handoff.md` (header) and `docs/vector/owner-actions/hands-release.md`
(user guide bullet: publishing the page also means setting `DOCS_PUBLISHED = true`).

**Owner item.** Approve and publish the guide at /docs/vector-hands with the Hands release, and set
`Hands.DOCS_PUBLISHED = true` (and the docs-hands pin) in the same change.

## 2026-11-23, D8-executed-count: the engine writes the executed-step count and each executed step's app

**Problem.** A computer part's metadata did not say how many of its steps ran. The run card's header therefore
counted a paused, handed-off, stopped or refused call as 0 (`computerRun` in
`packages/session-ui/src/components/computer-labels.ts`, "its metadata does not say how many steps ran"), and every step
of such a batch read "May not have run", even when the desktop had confirmed some of them. D12 point 6 in
`hands-deviations.md` deferred the engine change to D19 and D22, which never took it.

**Lead ruling (recorded).** Build both halves of the open item, "executed-step count and per-step app". The per-step app
is a flat, closed `stepApps` list of `{ index, app: { key, name } }` (at most `LIMITS.batchSteps` entries, indices below
`LIMITS.batchSteps`, strictly ascending, keys that `parseAppKey` accepts, names in the `Safe(256)` alphabet), not a
field inside the audit log's per-step shape, because the part metadata is what the run card reads and the audit log is
not. A step gets an entry only when Vector knows its app: the app it approved for that step (`approve` at that step
index), or the only app in `allowedApps` while that list holds one app (the desktop pends any step that targets an app
outside it). A step after a pending app widened `allowedApps`, a program launch and an action with no app (`list_apps`,
`zoom`, `cursor_position` without `app`) get none. Never from model text.

**Change.**

- `packages/schema/src/computer.ts`: `ComputerPartMetadata` gains `executed` (a whole number from 0 to
  `LIMITS.batchSteps`) and `stepApps` (above, through a private `StepApp` struct). Neither is in
  `packages/sdk/openapi.json` or the generated SDK types (grep count 0), so no generator runs.
- `packages/engine/src/tool/computer.ts`: `progress` moves from inside the serialized block to the tool call's scope.
  `approve` records the app it checked for the current step index (`stepApps.approved`). Every place that raises
  `progress.done` also records that step's app (`ran`): each completed index of an `act` (the approved app for that
  index, else the single allowed app), `open_app`/`focus_window`, and the single-action path in `executeActions`. A
  final `Effect.tap`, after both catches and the interrupt handler, writes `metadata.executed = progress.done` and
  `metadata.stepApps` when it is not empty.
  - Every exit that returns a part passes that tap: the success channel (a completed call, a resumed pause, a
    resumed handoff, and the suppressed `BATCH_FAILURE` call, which returns through `result`), the first catch (every
    `Refusal` and bridge error, so a declined pointer wait, a stop, a block, a refused step and a batch that failed
    after some steps), and the second catch (a failed audit record). An interrupted call returns no part from the tool.
    The handoff action never raises `progress.done`, so it records 0. The tests below cover paused, handoff, refused,
    suppressed, failed and completed exits.
- `computer-labels.ts`: `computerRun` counts `executed` when the part has a whole number from 0 to its step count,
  whatever ended the call. Otherwise it keeps the old rule (a part stored before D8, or a malformed count). A handoff
  action still counts nothing. `computerSteps` marks the first `executed` steps done and the rest as not run: Failed when
  the call failed, else "May not have run" (the remaining steps may have run partly when an `act` failed, which the audit
  log records as `unconfirmed`). Each batch step is labeled in its recorded app (`stepApps`), falling back to the
  part's app, and the header lists recorded step apps in order before the part's own app. The comments that said the
  engine records no executed count are updated. The typed-text preview and the screenshot ring still need a clean end
  (no code, pause or handoff), unchanged.
- Notification: unchanged. `computer-notify.ts:57` reports `holder.actions`, which only `didStep` raises, once per
  desktop-confirmed step (`computer-executor.ts:914`, after `done++` in the `act` loop, and `:579`, `:1127`, `:1144` for
  a program launch, `open_app` and `focus_window`), so it already counts executed steps.

**Tests (fail without, pass with).**

- `packages/engine/test/tool/computer.test.ts`:
  - "a batch paused after two of its three steps records that two ran": `executed: 2`, `stepApps` for steps 0 and 1 in
    Notes, the metadata decodes as `Computer.ComputerPartMetadata`.
  - "a completed single action records one executed step and a failed one none": 1 with Notes, then 0 with no
    `stepApps`.
  - "a single observe or open action records one executed step and the app Vector checked for it": screenshot and
    `open_app` 1 with Notes, `list_apps` 1 with no app.
  - "a batch that crosses into a second app records each executed step's checked app": a pending app gate moves step 1
    into Sheets; `executed: 3`, `stepApps` Notes for 0 and Sheets for 1, none for 2 (both apps allowed by then).
  - Existing tests extended: "declining a pending batch action suppresses its suffix and later calls in the same turn"
    (the refused first call records 1; the suppressed call's exact metadata now ends `executed: 0`) and "an explicit
    handoff waits for Continue and captures the user's changes" (`executed: 0`).
  - Red before: `executed` and `stepApps` are absent.
- `packages/core/test/computer-schema.test.ts`, "part metadata bounds the executed count and the executed steps' apps":
  accepts 0, 1 and 10 and a full 10-entry list; refuses -1, 1.5, 11, a string, an index of 10 or -1, out-of-order or
  repeated indices, an unparsed or program key, a bidi name, an extra field and a missing app. Red before: the strict
  decode refuses both fields.
- `packages/session-ui/src/components/computer-labels.test.ts`:
  - "an executed count marks the steps that ran done and the rest as not run" (paused, stopped, failed, denied,
    handed-off and complete batches, malformed counts, a single paused click with 1 and 0).
  - "a batch step names the app the engine recorded for it, falling back to the call's app".
  - "a call counts the steps the engine recorded as run, whatever ended it".
  - "the header lists each executed step's recorded app in order before the call's own app".
  - New variants in "the first step is done exactly when the header counts the call".
  - Red before: the renderer ignores both fields.
- `packages/desktop/src/main/computer-session.test.ts`, "a batch paused after two of its three steps raises
  holder.actions by two": a pin, green before and after, because the desktop needed no change. Its mutation: make
  `didStep` add 0 (`computer-session.ts:972`), and the pin goes red.
- Mutations: engine, write `metadata.executed = 0` in the final tap (the paused and single-action engine tests go red);
  renderer, make `executed()` return `undefined` (the new labels tests go red).

**Not changed.** `packages/app/e2e/regression/hands-journey.spec.ts`: its parts are seeded, not engine-produced, and
carry no `executed`, so the renderer reads them by the old rule and its "4 actions" header holds (the spec's rule: change
it only if its seeded parts gain `executed`). Aligning those seeded parts with the engine's new shape would change that
header, needs a CI browser run, and is left as a follow-up. No i18n key is added.

**Docs.** A dated note under D12 point 6 in `docs/vector/build/hands-deviations.md` closes its deferral. Dropped
2026-11-25: open PR #160 touches `hands-deviations.md`, so the note is under "Lane pointers to fold back".

## 2026-11-23, D12.5-typed-handoff-reasons: the model's handoff records a closed reason

**Problem.** The model's `handoff` action always recorded `other` (`packages/engine/src/tool/computer.ts`, `perform`:
`handoff("other", input.reason, input.app)`), because `Computer.ToolInput` had only the free-text `reason`. The closed
`Computer.HandoffReason` list and its renderer and banner copy existed, but no model path could produce `sign_in`,
`captcha`, `payment_details` or the other reasons. D12 point 5 in `hands-deviations.md` carried this to the App UI phase
review.

**Change.**

- `packages/schema/src/computer.ts`: `ToolInput` gains `handoffReason: optional(HandoffReason)`, a flat optional
  literal like the input's other optionals, so OpenAI strict mode is unaffected. `ToolStep` does not get it (a batch
  cannot hold a handoff). `ToolInput` is not in `packages/sdk/openapi.json` (grep count 0), and `HandoffReason` reaches
  openapi only through the question metadata, which is unchanged, so no generator runs.
- `packages/engine/src/tool/computer.ts`: the model's handoff calls `handoff(input.handoffReason ?? "other", …)`.
  `parameters()` spreads `ToolInput.fields`, so the field reaches the model and the tool's own decode. The free-text
  `reason` still goes only into the question (INV-T5); the part, the question metadata and the desktop's `handoff`
  command carry only the closed literal.
- `packages/engine/src/tool/computer.txt`: one sentence asks for `handoffReason` and names its values.
- No renderer, banner or i18n change: every reason already has copy (`ui.tool.computer.handoff.*` and the desktop's
  `ComputerMainCopy.handoff`).

**Tests (fail without, pass with).**

- `packages/engine/test/tool/computer.test.ts`, "an explicit handoff records the model's closed reason, and other when it
  gives none": `handoffReason: "sign_in"` is stored as `metadata.handoff.reason`, is the question metadata's reason and is
  sent on both desktop `handoff` commands, and the free text stays out of the part. An omitted reason records `other`.
  `parameters(...)` accepts every listed reason and refuses free text and an unknown word. Red before: the decode drops the
  unknown field, so the part records `other`, and `Schema.is` ignores the excess field and accepts the unknown word.
- `packages/core/test/computer-schema.test.ts`, "tool input carries a closed handoff reason": `ToolInput` accepts every
  reason and refuses free text, an unknown word, an empty string, upper case and a number. A batch step and `ToolStep`
  refuse the field. Red before: the strict decode refuses the field.
- Mutation: hard-code `"other"` again in `perform`. The engine test goes red on `sign_in`.

**Docs.** A dated note under D12 point 5 in `docs/vector/build/hands-deviations.md` closes its carry. Dropped
2026-11-25: open PR #160 touches `hands-deviations.md`, so the note is under "Lane pointers to fold back".

## 2026-11-23, HF-6-arm64-rows: record PR #62's printed terms; fixture-only topmost fix for the affinity row

**Evidence (read with `gh` on 23 November).** PR #62 (`hands-native-diag`, merged as `f92ad134c`) `test.yml` run
44968700872, head `094952048` at merge ref `8bfcaa6` (into main `e0f5477ab`):

- windows-arm64-test job `137072777397`: core 30/0/1; isolated 35/3/10 with
  `capture-affinity-exclusion` at `affinity-plan-current-hit-foreign` / `unknown`, `input-listener-health` at
  `input-health-unavailable-context` / `unknown`, and the aggregate `privileged` row.
- windows-build job `137062668630`: core 30/0/1, isolated 37/0/11, isolated overlay Stop passed.
- Identity lines for x64 and ARM64 at `1.0.15` with the same `sourceDigest`
  `21bc7d1ace650f4243316e53290d1724c8d64d440972c31c7c344da8446629ca`.

**Lead rulings (recorded).**

- Affinity: the HF-6 outcome table's fixture-only fix (excluded window topmost) with a fixture regression. Built.
- Listener: `input-health-unavailable-context` needs closed invalidation metadata from the listener, a shipping W9 change
  to `user_input.cpp`. Not built. The ARM64 listener row is an unidentified hosted-runner fact of the context-rotation
  class, not a release gate; the owner's Windows 11 ARM64 device checklist covers real hardware.
- `continue-on-error` stays on the isolated steps ("Run explicitly isolated Windows scenarios" and "Run explicitly
  isolated ARM64 scenarios" in `computer-helper.yml`, cited by name because PR #86, merged since, and later PRs edit
  that file and move its lines), because the listener row still fails by design of the ruling above.

**Change.** `packages/desktop/native/computer-helper/windows/src/privileged_target.cpp`: `show_excluded` uses
`SetWindowPos(excluded, HWND_TOPMOST, …)` (was `HWND_TOP`, flags unchanged), and the excluded patch is created with
`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST`. An owned window made topmost leaves its owner's z-order alone, so
`GetWindow(excluded, GW_OWNER) == main` in the plan still holds. Only the `computer-test-target` test executable
(`tests/privileged_target.cpp`, never shipped) runs this fixture. `helperVersion` stays `1.0.15` (Windows-only fixture
source, lane policy); the Windows source digest moves. No budget, predicate, retry, exit code, workflow, `macos/`,
`identity.json` or `blocklist.json` change.

**Test (fails without, passes with).** `packages/desktop/scripts/computer-helper-selftest.test.ts`, "the isolated target
keeps its excluded patch topmost": the `show_excluded` `SetWindowPos` uses `HWND_TOPMOST`, the excluded
`CreateWindowExW` has exactly `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST` and stays an owned `WS_POPUP` of the
main window, and no other topmost token appears in the target. Red before: main has `HWND_TOP` and no `WS_EX_TOPMOST`.
Mutation: drop either token (red).

**CI proof (owed, CI only).** The branch's PR run must show x64 isolated still 37/0/11 and the ARM64
`capture-affinity-exclusion` row passing, or printing a new closed term. A new term is recorded and work stops; that
term's row of the table decides. The drafter cannot push, so the lead's PR opener owns this run.

**Since the draft (2026-11-25).** #172's own notes say its runs still reproduced the two optional ARM64 capture and
listener diagnostics on main. This branch's change is a fixture-only fix for the `hit-foreign` affinity term; it does
not touch the listener row, and only this branch's PR run can show its effect. No source digest or measured-input pin
covers `privileged_target.cpp`: the Windows `sourceDigest` is computed at build time (`build-computer-helper.ts`) and
only printed by the workflow, and the checked-in identity lock (`macos/identity.lock.json`, `checkIdentityLock`) is
macOS-only, so nothing needs a regeneration.

**Docs.** `hands-deviations.md` ("HF-6 terms printed", and a pointer under the HF-6 diagnostic's point 7),
`hands-progress.md` ("HF-6 terms printed"; the "Observed digest: not yet" line and the HF-6 package's pending line
closed), and `hands-current-state.md` (line 8's digest, "Changed, awaiting CI", the HF-6 bullets and the
`continue-on-error` bullet cited by step name). Dropped 2026-11-25: the two `hands-deviations.md` edits (open PR #160
touches that file); their text is under "Lane pointers to fold back", and the progress and current-state links point
there.

## 2026-11-23, HF-7-2-release-thread-credit: HF-7 (2) credited at 70 clean isolated Stops

**Docs only.** No code changes, so no failing test or mutation applies.

**The wait is cleared.** The spec held the credit on main `e0f5477ab` (#64 merge), run 44968517209, job
`137077338784`, still running on 22 November. Read with `gh` on 23 November, its isolated Windows overlay Stop printed
`"stage":"uia-root-element","cause":"core_failure:no_ui_tree"` with `"actor":"retired"`, exit 1. That is the HF-7 (1)
class, with no code 10, 11, 13 or 14 (no `up-release-*`, `up-pump-stalled`, `up-not-released`, callback or `observe-up`
line).

**Tally.** Every `test.yml` run from 2026-11-20T05:15Z (#46) to 22 November whose windows-build job ran the isolated
Stop step: 77 Stops, 70 passed and 7 failed. 5 skipped and 2 cancelled steps are excluded, and runs after 22 November
are not counted.

- The 7 failures are 3 `uia-runtime-id`, 3 `uia-root-element` and 1 `post` / `core_failure:changed`.
- Split at #64: 71 Stops before (65 passed, 6 failed) and 6 with the guardian changes (5 passed, 1 failed).
- A correction to the spec's split: two pull-request runs created after #64 merged (PR #62's run 44968700872 and
  `hosted-download-billing`'s run 44970414855) tested merge refs built on `e0f5477ab` (`8bfcaa6`, `75d8d96`, read from
  their checkout logs). They count on the guardian side.

**Lead ruling (recorded).** Credited: 70 clean Stops, no code 10, 11, 13 or 14. This bounds those codes below about 0.042
at 95% (1 − 0.05^(1/70)). A recurrence reopens it.

**Correction recorded.** The HF-7 (1) rate in this window is 6 of 77 (about 7.8%), not 5 of 77. It is R6's input, and R6
is Codex PR #86 (`hands-stop-measure`, merged), whose files this branch does not edit.

**Later evidence (2026-11-25, `cl-hands-records`).** Runs after 22 November (#164, #172, #174 and the Stop-root commits
on main) are not part of the credit tally. Main's dated 24 and 25 November entries in `hands-deviations.md` record their
Stop failures as `uia-root-element`, `uia-runtime-id` and `uia-root-wrap` (HF-7 (1)'s class) and `post` /
`core_failure:changed`, and name no `observe-up` stage and no code 10, 11, 13 or 14. They are later evidence only; the
credit and the 6 of 77 rate stand.

**Docs.** In `hands-deviations.md`: "HF-7 (2) release-thread credit", after the 20 November release-thread entry, and a
pointer on that entry's crediting bullet. In `hands-progress.md`: the same title, with the per-run tables, and the
"Not done here: HF-7 (2) later samples" bullet closed. In `hands-current-state.md`: the HF-7 (2) bullet credited, and the
HF-7 (1) bullet gets the rate. Dropped 2026-11-25: the two `hands-deviations.md` edits (open PR #160 touches that file);
their text is under "Lane pointers to fold back", and the progress and current-state links point there.

## 2026-11-23, hands-lead-rulings-D19-HF5: D19 item 8 and the HF-5 trigger ruled; the unpaused row stays blocked

**Docs only.** No code changes, so no failing test or mutation applies.

**Lead rulings (recorded, dated 22 November 2026, by the lead, v2 finish takeover).**

- **D19 item 8: option B, no witness.** Re-checked on main `edbc4a8c3`, and again on `c89a69bd1` on 2026-11-25 (same
  lines): every native begin sends `paused: true` (`packages/desktop/src/main/computer-session.ts:663`) and resets
  `run.inputAlive = undefined` (`:674`). `beforeStep`
  pauses with `detection` and refuses foreground work unless `userInput.detect` is advertised and
  `run.inputAlive === true` (`:749-755`, condition `:751`). A correction to the refresh note: the begin's `paused: true`
  is at `:663`, not `:664`. Option A (`user_input.cpp`) is not built. The item is closed.
- **HF-5 detection trigger: moot.** HF-5's settle forces the verdict through `setup_reset`, so the hosted-runner
  trigger decides no row, and the product pauses until `inputAlive === true`.
- **HF-5-unpaused-row stays blocked.** It needs a hosted runner that can confirm input detection; PR #62's ARM64
  `input-health-unavailable-context` fits that limit. It is recorded under a new "Blocked" heading in
  `hands-current-state.md`.

**Docs.** `hands-deviations.md` ("Lead rulings, 22 November 2026", plus one line under the D19 item 8 proposal and
under HF-6 diagnostic point 8). `hands-current-state.md` (both removed from "Not identified or not built"; the
"Blocked" section; the header's update line). `hands-progress.md` ("Lead rulings (22 November 2026)" and a dated
sentence in the post-merge state). A dated status line in `hands-handoff.md`'s header covers this branch's items.
Dropped 2026-11-25: the three `hands-deviations.md` edits (open PR #160 touches that file); their text is under "Lane
pointers to fold back", and the progress and current-state links point there.

## Lane pointers to fold back

`docs/vector/build/hands-deviations.md` is held by open Codex PR #160 (`estimate-cache-fence`, live
`gh pr diff 160 --name-only` on 2026-11-25), so this branch leaves it unedited and keeps the draft's deviation text here.
Its other lane docs (`hands-progress.md`, `hands-current-state.md`, `hands-handoff.md` and
`docs/vector/owner-actions/hands-release.md`) are edited on the branch and link to the blocks below. To fold back once
#160 no longer holds the file: move each block to the place named, rewrite `../hands-deviations.md#<anchor>` as
`#<anchor>`, `../hands-progress.md` as `./hands-progress.md` and `./cl-hands-records.md` as `./v2-p0/cl-hands-records.md`,
and repoint the progress and current-state links that name these headings from this file to `./hands-deviations.md`.
The three headings keep the draft's titles, so their anchors stay the same.

1. **D12 point 6** (append to the point, D8-executed-count): "23 November 2026: closed on branch `cl-hands-records`
   (D8-executed-count). The engine writes `metadata.executed` and `metadata.stepApps` on every part, the run card counts
   them and falls back to this rule for parts stored without them, and `holder.actions` needed no change because only
   `didStep` raises it; the journey's seeded parts carry no `executed`, so its "4 actions" header is unchanged
   ([record](./cl-hands-records.md))."
2. **D12 point 5** (append to the point, D12.5-typed-handoff-reasons): "23 November 2026: closed on branch
   `cl-hands-records` (D12.5-typed-handoff-reasons). `Computer.ToolInput` has an optional closed `handoffReason`, which
   the model's handoff records (absent reads `other`), and the free-text `reason` still reaches only the question
   ([record](./cl-hands-records.md))."
3. **HF-6 diagnostic, point 7** (append): "22 November 2026: printed by PR #62's run; recorded, with the fixture fix and
   the listener ruling, in [HF-6 terms printed](#hf-6-terms-printed--fixture-topmost-fix-and-the-listener-ruling-22-november-2026)."
4. **HF-6 diagnostic, point 8** (append): "22 November 2026: ruled moot ([lead rulings](#lead-rulings-22-november-2026))."
5. **D19 item 8 proposal, point 3** (append): "22 November 2026: B ruled, and the item is closed
   ([lead rulings](#lead-rulings-22-november-2026))."
6. **Release-thread entry (20 November), item 4 "Crediting"** (append): "22 November 2026: credited at 70 clean Stops
   ([HF-7 (2) release-thread credit](#hf-7-2-release-thread-credit--credited-at-70-clean-stops-22-november-2026))."
7. The three sections below: "HF-7 (2) release-thread credit" right after the 20 November release-thread entry, and
   "HF-6 terms printed" and "Lead rulings, 22 November 2026" after the HF-6 diagnostic and the D19 item 8 proposal, in
   that order.

### HF-7 (2) release-thread credit — credited at 70 clean Stops (22 November 2026)

Drafted 23 November 2026 (item HF-7-2-release-thread-credit); assembled on branch `cl-hands-records` on 25 November.
This is a docs-only record. No code changes, so no failing test applies.

1. **Rule.** Item 4 of the entry above ("Crediting"): a passing run credits the release thread only if no code 10, 11,
   13 or 14 recurs. Clean runs bound the rate; they do not prove a mechanism.
2. **Window.** Every `test.yml` run created at or after 2026-11-20T05:15Z (the #46 merge, `6a771354`) whose windows-build
   job ran "Run actual isolated medium-token Windows overlay Stop", through run 44970414855 on 22 November. The logs were
   read with `gh` on 22 and 23 November. That gives 77 Stops: 70 passed and 7 failed. 5 skipped and 2 cancelled Stop
   steps are excluded. Runs after 22 November are not part of this tally. The per-run table is in
   [hands-progress.md](../hands-progress.md#hf-7-2-release-thread-credit-22-november-2026).
3. **Failures.** None of the 7 printed code 10, 11, 13 or 14: no `up-release-*`, `up-pump-stalled`, `up-not-released`,
   callback or `observe-up` stage in any failed log.
   - 6 are HF-7 (1)'s class: 3 `uia-runtime-id` and 3 `uia-root-element`, all `core_failure:no_ui_tree`.
   - 1 is `post` / `core_failure:changed` (`review-pipeline-live`).
   - The last one read was main `e0f5477ab` (#64 merge), run 44968517209, job `137077338784`, read on 23 November. It
     printed `"stage":"uia-root-element","cause":"core_failure:no_ui_tree","uia":{"lookup":"first","call":"root","actor":"retired","expiry":"caller-wait","hresult":"unobserved"}`,
     exit 1. That is the HF-7 (1) class and not a release-thread code, so it does not reopen the credit.
4. **Split at #64.** The tally is split at the `hands-stop-guardian` guardian changes (#64, `e0f5477ab`). Those runs are
   the PR heads `faa15a4d9`, `3aa529022` and `b3009398b`, main `e0f5477ab`, and two pull-request runs whose merge refs
   were built on `e0f5477ab` (`8bfcaa6` for PR #62 and `75d8d96` for `hosted-download-billing`). Before the split there
   are 71 Stops: 65 passed and 6 failed. With the guardian changes there are 6 Stops: 5 passed and 1 failed (the
   `uia-root-element` above). Neither side printed a release-thread code.
5. **Verdict (lead, 22 November 2026): credited.** HF-7 (2)'s `observe-up` is closed as addressed by the release thread,
   on 70 clean Stops with no code 10, 11, 13 or 14. By the entry's arithmetic (1 − 0.05^(1/70)), 70 clean runs bound the
   rate of those codes below about 0.042 at 95%. A recurrence of any of those codes reopens it.
6. **HF-7 (1) rate, for R6.** In the same window, 6 of 77 Stops (about 7.8%) failed at a `uia-*` stage. R6
   (`windows-stop-repeat`, the 12-job Stop-only fan-out) is Codex PR #86 (`hands-stop-measure`, merged); this rate is
   its input, and this branch does not edit its files. HF-7 (1)'s cause stays unidentified.
7. **Later evidence (25 November 2026).** Runs after 22 November (#164, #172, #174 and the Stop-root commits on main) are
   not part of the credit tally. The 24 and 25 November entries in this file record their Stop failures as
   `uia-root-element`, `uia-runtime-id` and `uia-root-wrap` (HF-7 (1)'s class) and `post` / `core_failure:changed`, and
   name no `observe-up` stage and no code 10, 11, 13 or 14. They are later evidence only and change neither the credit
   nor the 6 of 77 rate.
8. **No credit** beyond this row: no release, signing, device or qualification credit.

### HF-6 terms printed — fixture topmost fix and the listener ruling (22 November 2026)

Drafted 23 November 2026 (item HF-6-arm64-rows) from main `edbc4a8c3`; assembled on branch `cl-hands-records` from
`c89a69bd1` on 25 November. #62 (`hands-native-diag`) merged as `f92ad134c`. Its own `test.yml` run printed the closed
terms that [the HF-6 diagnostic](../hands-deviations.md#hf-6-diagnostic--closed-first-stale-affinity-terms-and-listener-health-classes-21-november-2026)
asked for, which no doc recorded until now.

1. **Evidence.** PR #62 run [44968700872](https://github.com/scr1pter/claudeondfsfdaf/actions/runs/44968700872), head
   `094952048`, checked out as the merge ref `8bfcaa6` (PR head into main `e0f5477ab`), 22 November 2026. Read with `gh`
   on 23 November.
   - windows-arm64-test job `137072777397`: core 30/0/1; isolated "35 passed, 10 skipped, 3 failed":
     `FAILED privileged.capture-affinity-exclusion: assertion_failed [stage=affinity-plan-current-hit-foreign, nativeCode=unknown]`,
     `FAILED privileged.input-listener-health: assertion_failed [stage=input-health-unavailable-context, nativeCode=unknown]`
     and the aggregate `FAILED privileged: native-check-failed`.
   - windows-build job `137062668630` (x64): core 30/0/1, isolated 37/0/11, and the isolated overlay Stop passed
     (`"stop":{"ok":true}`, exit 0).
   - Identity: `vector-helper-identity platform=win32 arch=x64 version=1.0.15 sourceDigest=21bc7d1ace650f4243316e53290d1724c8d64d440972c31c7c344da8446629ca`
     (02:51:44Z) and the same line with `arch=arm64` and the same digest (03:02:20Z). Both print the toolchain
     `cmake version 4.5.0`, `msvc:19.52.37029`, `vc-tools:14.52.37025`, `windows-sdk:10.0.26100.0`. The digests match.
2. **Affinity row: fixture-only fix (built).** Point 5's table reads `affinity-*-hit-foreign` as "a window that is neither
   fixture window is the root at the sample point" and allows a fixture-only fix with a fixture regression.
   `packages/desktop/native/computer-helper/windows/src/privileged_target.cpp` now shows the excluded patch with
   `SetWindowPos(excluded, HWND_TOPMOST, …)` (was `HWND_TOP`; flags unchanged) and creates it with
   `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST`. Making an owned window topmost does not change its owner's
   z-order, so the plan's owner check (`GetWindow(excluded, GW_OWNER) == main`) still holds. Only the
   `computer-test-target` test executable (`tests/privileged_target.cpp`, which never ships) runs this fixture. No
   budget, predicate, retry, exit code or `continue-on-error` changes.
   - Regression: `scripts/computer-helper-selftest.test.ts`, "the isolated target keeps its excluded patch topmost",
     requires `HWND_TOPMOST` in the `show_excluded` `SetWindowPos` and exactly `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW |
     WS_EX_TOPMOST` on the excluded `CreateWindowExW`, still an owned `WS_POPUP` of the main window, with no other topmost
     token in the target. It is red on main's text.
   - CI proof, owed by this branch's PR run (MSVC, CI only): x64 isolated still 37/0/11, and ARM64
     `capture-affinity-exclusion` passing or printing a new closed term. A new term is recorded here and work stops; its
     row of the table decides.
   - #172's notes (25 November) say its runs still reproduced the two optional ARM64 capture and listener diagnostics on
     main. This is a fixture-only fix for the `hit-foreign` term and leaves the listener row as ruled in point 3.
3. **Listener row: lead ruling.** `input-health-unavailable-context` is "a `fail_locked` ran after a native context
   rotation (P1, P4 or P5)", which point 5 says stays unidentified without closed invalidation metadata from the
   listener, a shipping W9 change to `user_input.cpp`. Ruling: not built. The ARM64 listener row is recorded as an
   unidentified hosted-runner fact of the context-rotation class, not a release gate. The owner's Windows 11 ARM64 device
   checklist covers real hardware.
4. **`continue-on-error`: kept** on both isolated steps of `.github/workflows/computer-helper.yml` ("Run explicitly
   isolated Windows scenarios" and "Run explicitly isolated ARM64 scenarios"), because the listener row still fails by
   design of ruling 3. This branch does not edit that workflow; the steps are cited by name because #86
   (`hands-stop-measure`, merged) and later PRs edit the file and move its lines.
5. **Identity.** `helperVersion` stays `1.0.15`: Windows-only fixture source, the lane's policy (HF-1, HF-8). No
   `macos/`, `identity.json` or `blocklist.json` change. `privileged_target.cpp` is part of `computer-core`, so the
   Windows source digest moves from the one above.
6. **No credit.** No release, signing, device or qualification credit.

### Lead rulings, 22 November 2026

By the lead (v2 finish takeover). Drafted 23 November 2026 (item hands-lead-rulings-D19-HF5); assembled on branch
`cl-hands-records` on 25 November. This is a docs-only record. No code changes, so no failing test applies.

1. **D19 item 8 (begin barrier): option B, no witness.** [The proposal](../hands-deviations.md#d19-item-8--begin-barrier-option-b-proposed-for-the-lead-21-november-2026)
   holds on main `edbc4a8c3`, with the line numbers re-checked there and again on `c89a69bd1` on 25 November.
   - Every native begin sends `paused: true` (`packages/desktop/src/main/computer-session.ts:663`) and resets
     `run.inputAlive = undefined` (`:674`).
   - Before any foreground step, `beforeStep` pauses with `detection` and throws `paused` unless `userInput.detect` is
     advertised and `run.inputAlive === true` (`:749-755`, condition at `:751`).
   - So a begin without a fresh alive witness never admits foreground work, which is the property item 8 protects.
   - Option A, a begin-time `probe_missing` refusal from `UserInputService::session_changed`, would be a shipping W9
     change to `user_input.cpp`. It is not built. D19 item 8 is closed.
2. **HF-5 detection trigger: moot.** HF-5's settle forces the verdict through `setup_reset`, so the hosted-runner trigger
   of the detection loss decides no row, and the product pauses until `inputAlive === true` (ruling 1). There is no
   `user_input.cpp` change. [HF-6 diagnostic point 8](../hands-deviations.md#hf-6-diagnostic--closed-first-stale-affinity-terms-and-listener-health-classes-21-november-2026)
   asked for this ruling.
3. **HF-5 unpaused row: stays blocked.** The follow-up from the HF-5 sign-off is an isolated row that runs a
   session-bound request unpaused. It needs a hosted runner that can confirm input detection. PR #62's ARM64 run printed
   `input-health-unavailable-context` for row 16, which fits that runner limit, and nothing in main changes it. It
   unblocks only on a runner, or the owner's device checklist, that reaches `inputAlive === true`.
4. **Also ruled on 22 November**, each recorded in its own entry: HF-6's listener row and the isolated steps'
   `continue-on-error` ([HF-6 terms printed](#hf-6-terms-printed--fixture-topmost-fix-and-the-listener-ruling-22-november-2026)),
   and HF-7 (2)'s credit ([HF-7 (2) release-thread credit](#hf-7-2-release-thread-credit--credited-at-70-clean-stops-22-november-2026)).

## 2026-11-25: assembled on cl-hands-records

Assembled from the local draft branch `hands-records-metadata` onto origin/main `c89a69bd1` (#152 the newest merge
at planning time). Since the draft base `edbc4a8c3`, main changed only `docs/vector/build/hands-deviations.md` among
the branch files (#172, #174 and the Stop-root commits `8ac513a94`, `f6c4d0970`, `9feefb17c`). After `c89a69bd1`,
origin/main moved to `dbeb06661` (#169 and #117); `git diff c89a69bd1 dbeb06661` names none of the branch files, so
the branch stays on `c89a69bd1` with no merge or rebase.

**Commits** (in order; one item each):

| Item | Draft | Branch commit | How |
| --- | --- | --- | --- |
| OWNER-35 hands-user-guide-publish (agent half) | `4b76850f4` | `1d37682a8` | whole pick |
| D8-executed-count | `99fcb3e2f` | `bfdcbc208` | partial: `hands-deviations.md` dropped |
| D12.5-typed-handoff-reasons | `cdcffb362` | `4d524778c` | partial: `hands-deviations.md` dropped |
| HF-6-arm64-rows | `762b17294` | `fc75e8f3f` | partial: `hands-deviations.md` dropped, links repointed |
| HF-7-2-release-thread-credit | `3dea9a0f2` | `4cfcd3644` | partial: `hands-deviations.md` dropped, links repointed, #86 marked merged, later-evidence line |
| hands-lead-rulings-D19-HF5 | `2f616a579` | `a57d4c056` | partial: `hands-deviations.md` dropped, links repointed, line numbers re-checked |
| this entry | | the assembly commit | rename from `hands-records-metadata.md`, this section |

**Dropped hunks and why.** Every dropped hunk is in `docs/vector/build/hands-deviations.md`, which open Codex PR #160
touches (its live file list on 2026-11-25; the planning-time list did not show it). Per the binding rules this branch
does not edit a file an open PR touches, so all eight deviation edits (two appended notes, three dated pointers, three
sections) are under "Lane pointers to fold back" above. The code, tests and the other lane docs are unaffected. In
`hands-current-state.md` and `hands-progress.md` the links that named those sections now point at this file. One
conflict from the drop (HF-7-2's pick against the HF-6 link change in `hands-current-state.md`) was resolved by hand,
keeping the repointed HF-6 link and the draft's HF-7 lines. Branch references in the lane docs now name
`cl-hands-records` instead of the never-pushed `hands-records-metadata`.

**Checks made without Bun.**

- Open PRs re-read live (`gh pr list --state open`, then `gh pr diff <n> --name-only` for each, on 2026-11-25: 44 at
  the first read, 42 at the last, #68 and Codex's drafts): only #160 touches a branch file (`hands-deviations.md`, left
  unedited). No open PR touches any other file this branch edits; `.github/workflows/computer-helper.yml` and
  `computer-workflow.test.ts` (cl-ci-headroom's) are not edited.
- Codex coverage: no Codex PR, open or merged, covers OWNER-35's link, D8, D12.5, HF-6's topmost fixture, the HF-7 (2)
  credit or the D19 and HF-5 rulings (#86, #164, #172 and #174 are the Hands-adjacent ones; none does these).
- `ComputerPartMetadata` and `Computer.ToolInput` appear in no generated file (`packages/sdk`, `packages/client`), so no
  generator is owed. The only whole-object metadata assertion in `packages/engine/test/tool/computer.test.ts` is the
  one D8 updates. No other test runs the computer tool except `test/computer/availability.test.ts` (its
  `parameters()` case is unaffected by an extra optional field). `handoffReason` does not match the hidden-mode word
  list in `computer-prefs-shape.test.ts`.
- HF-6: no source digest or measured-input pin covers `privileged_target.cpp` (see the HF-6 section above).
- D8's per-step app is built (`stepApps`), so the item closes as written.
- Every import and helper the drafts use exists at `c89a69bd1`: `Hands` in `@vectordevai/schema/hands`,
  `NonNegativeInt` and `optional` in `packages/schema/src/schema`, `AppKey`, `Safe`, `HandoffReason` (above `ToolInput`)
  and `LIMITS.batchSteps` in `schema/src/computer.ts`, `parameters` exported from `engine/src/tool/computer.ts`,
  `allowedApps`, `approved` and `displayName` in scope where `ran` reads them, `bridge.calls()` and
  `desktop.questionAnswers` in the engine test harness, and `desktopDirectory` and `readFile` in the self-test file.
- Second read of the assembled code (2026-11-25), each against its source on the branch:
  - Types. The engine's `metadata` is `ComputerPartMetadata` with `-readonly`, so `executed` and `stepApps` assign.
    `AppKey` is a filtered `Schema.String` and `NonNegativeInt` an unbranded `Schema.Int`, so the engine's
    `{ key: string }` entries and `progress.done` fit. `HandoffReason` is declared above `ToolInput`, and `StepApp`
    after `AppKey`, `Safe` and `LIMITS`.
  - Engine. `progress` has one declaration (now at the call's scope) and no shadowing. The final `Effect.tap` runs
    after both catches and before the native-context map, which spreads the same `metadata` object.
  - The handoff command carries `reason` on both phases (`start` and `end`), which the D12.5 test's two `sign_in`
    values expect. `parameters()` spreads `ToolInput.fields`.
  - Other tests that read these shapes stay green. `computer-prefs-shape.test.ts`'s hidden-mode pattern does not match
    `handoffReason`. `hands-brand.test.ts` does not list `Hands` exports. `en.test.ts` keeps `computer.settings.docs`,
    which the hidden button still reads. No e2e spec clicks the docs button ("How Vector Hands works"). No test pins
    `computer.txt`. Only the macOS identity lock pins a source digest, and no test names `HWND_TOP` or the old style
    set.
  - Line references re-checked on the branch: `computer-notify.ts:57`; `computer-executor.ts:579`, `:914`, `:1127` and
    `:1144`; `computer-session.ts:663`, `:674`, `:751` and `:972`.
  - Codex coverage re-checked in the index of every PR since #76 (files and bodies): none touches a branch file or
    names `handoffReason`, an executed count, `DOCS_PUBLISHED`, `HWND_TOPMOST`, HF-7 (2), D19 item 8 or HF-5.
- Follow-up for the hosted-computer lane (not this branch's files): hostd's own parser
  (`packages/hosted-computer/src/actions.ts`, "the same model-facing input as the local computer-use tool") refuses
  unknown fields and does not list `handoffReason`, and its `handoff` action records `other`
  (`packages/hosted-computer/src/computer.ts`). No code in the repository sends the engine's tool input to hostd's
  `/v1/computer` today, so nothing breaks. Whoever wires that path should add the optional closed field to
  `INPUT_FIELDS` and record it there.

**Lead rulings (dated 2026-11-25 unless older).**

- OWNER-35: hide the Settings docs link behind `Hands.DOCS_PUBLISHED = false`.
- D8: build the per-step app too (closes the item as written).
- HF-6: fixture-only topmost fix; the listener row is an unidentified hosted-runner fact, not a release gate;
  `continue-on-error` stays on the isolated steps (22 November 2026).
- HF-7-2: credited at 70 clean isolated Stops (22 November 2026); later runs are evidence only.
- D19 item 8: option B, no witness. HF-5 detection trigger: moot (22 November 2026). HF-5-unpaused-row stays blocked.
- `hands-deviations.md` held by #160: leave it unedited and carry its text here (the safest option that keeps every
  item complete).

## Owner items

- Publish the Hands user guide at /docs/vector-hands with the Hands release, and set `Hands.DOCS_PUBLISHED = true`
  together with the pin in `packages/web/test/docs-hands.test.ts` and `computer-model.test.ts` in the same change.
- The Windows 11 ARM64 device checklist covers the ARM64 listener row on real hardware (HF-6 ruling).

## Runs

Owed to the Bun-turn holder; nothing ran on this branch. One file at a time, `bun test --timeout 30000 <test file>`
from the package folder. Red-before means undoing only the named item's change to the named source file (the test
file stays the branch's), then restoring the file from the branch; record the sha256 of the source file after each
restore. A file only one item changes is restored from origin/main (`git checkout origin/main -- <file>`). D8 and
D12.5 share `packages/schema/src/computer.ts` and `packages/engine/src/tool/computer.ts`, so for those reverse-apply
only that item's commit: `git show <commit> -- <file> | git apply -R` (D8 `bfdcbc208`, D12.5 `4d524778c`).

| Item | Test file (package) | Case | Red-before: undo in | Mutation |
| --- | --- | --- | --- | --- |
| OWNER-35 | `src/components/settings-v2/computer-model.test.ts` (packages/app) | "docs link > Settings links to the Hands guide only once vectordev.ai serves it" | `packages/app/src/components/settings-v2/computer-model.ts` (origin/main) | `docsLink` ignores `published` |
| OWNER-35 | `test/docs-hands.test.ts` (packages/web) | "the unreleased feature's page stays out of the published docs until Hands ships" | `packages/schema/src/hands.ts` (origin/main) | none (a constant pin) |
| D8 | `test/tool/computer.test.ts` (packages/engine) | "a batch paused after two of its three steps records that two ran", "a completed single action records one executed step and a failed one none", "a single observe or open action records one executed step and the app Vector checked for it", "a batch that crosses into a second app records each executed step's checked app", "declining a pending batch action suppresses its suffix and later calls in the same turn", "an explicit handoff waits for Continue and captures the user's changes" | `packages/engine/src/tool/computer.ts` (reverse-apply `bfdcbc208`) | write `metadata.executed = 0` in the final tap |
| D8 | `test/computer-schema.test.ts` (packages/core) | "part metadata bounds the executed count and the executed steps' apps" | `packages/schema/src/computer.ts` (reverse-apply `bfdcbc208`) | drop the ascending-order filter (the out-of-order and repeated cases go red) |
| D8 | `src/components/computer-labels.test.ts` (packages/session-ui) | "an executed count marks the steps that ran done and the rest as not run", "a batch step names the app the engine recorded for it, falling back to the call's app", "a call counts the steps the engine recorded as run, whatever ended it", "the header lists each executed step's recorded app in order before the call's own app" | `packages/session-ui/src/components/computer-labels.ts` (origin/main) | `executed()` returns `undefined` |
| D8 | `src/main/computer-session.test.ts` (packages/desktop) | "a batch paused after two of its three steps raises holder.actions by two" | none: a pin, green before and after | `didStep` adds 0 to `holder.actions` in `computer-session.ts` |
| D12.5 | `test/tool/computer.test.ts` (packages/engine) | "an explicit handoff records the model's closed reason, and other when it gives none" | `packages/schema/src/computer.ts` and `packages/engine/src/tool/computer.ts` (reverse-apply `4d524778c` on both) | hard-code `"other"` in `perform` (the `sign_in` expectations go red) |
| D12.5 | `test/computer-schema.test.ts` (packages/core) | "tool input carries a closed handoff reason" | `packages/schema/src/computer.ts` (reverse-apply `4d524778c`) | none beyond the red-before |
| HF-6 | `scripts/computer-helper-selftest.test.ts` (packages/desktop) | "the isolated target keeps its excluded patch topmost" | `packages/desktop/native/computer-helper/windows/src/privileged_target.cpp` (origin/main) | drop `HWND_TOPMOST` or `WS_EX_TOPMOST` |

Also owed: the full files above green on the branch; typecheck of schema, engine, app, session-ui and desktop;
`test/no-personal-paths.test.ts` from the repo root (this entry and the edited lane docs); the HF-6 fixture proof from
this branch's PR `computer-helper` Windows run (x64 isolated 37/0/11, ARM64 affinity row passing or a new closed term);
push and a non-draft PR. HF-7-2 and D19/HF-5 are docs only; no red-before test applies.
