# hands-records-metadata: Hands docs link, step metadata and lane records

Branch `hands-records-metadata`, cut from origin/main `edbc4a8c3`. It covers six Vector v2 leftover items for Hands:
hands-user-guide-publish, D8-executed-count, D12.5-typed-handoff-reasons, HF-6-arm64-rows, HF-7-2-release-thread-credit
and hands-lead-rulings-D19-HF5. This file replaces the planned `hands-docs-link.md`, `hands-computer-metadata.md` and
`hands-ci-records.md`.

Hands stays off. No flag changes, `helperVersion` stays 1.0.15 (the native change is Windows-only fixture source), and
no generator runs: `ComputerPartMetadata` and `Computer.ToolInput` are not in `packages/sdk/openapi.json` or the
generated SDK types. `.github/workflows/computer-helper.yml`, `computer-workflow.test.ts`, `test.yml`,
`build-computer-helper.ts`, every `macos/` file, `identity.json` and `blocklist.json` are unchanged.

Test runs: the drafter did not hold the Bun turn, so no test was run while drafting. Each section names the test that
fails without its fix and the mutation to run; the verifier records the red run, the green run and the sha256 after
each restore under "Runs" below.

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

**Docs.** A dated note under D12 point 6 in `docs/vector/build/hands-deviations.md` closes its deferral.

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

**Docs.** A dated note under D12 point 5 in `docs/vector/build/hands-deviations.md` closes its carry.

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
  isolated ARM64 scenarios" in `computer-helper.yml`, cited by name because open PR #86 edits that file), because the
  listener row still fails by design of the ruling above.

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

**Docs.** `hands-deviations.md` ("HF-6 terms printed", and a pointer under the HF-6 diagnostic's point 7),
`hands-progress.md` ("HF-6 terms printed"; the "Observed digest: not yet" line and the HF-6 package's pending line
closed), and `hands-current-state.md` (line 8's digest, "Changed, awaiting CI", the HF-6 bullets and the
`continue-on-error` bullet cited by step name).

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
HF-7 (1) bullet gets the rate.

## 2026-11-23, hands-lead-rulings-D19-HF5: D19 item 8 and the HF-5 trigger ruled; the unpaused row stays blocked

**Docs only.** No code changes, so no failing test or mutation applies.

**Lead rulings (recorded, dated 22 November 2026, by the lead, v2 finish takeover).**

- **D19 item 8: option B, no witness.** Re-checked on main `edbc4a8c3`, and again on `c89a69bd1` on 2026-11-25 (same lines): every native begin sends `paused: true`
  (`packages/desktop/src/main/computer-session.ts:663`) and resets `run.inputAlive = undefined` (`:674`). `beforeStep`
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

## Overlap and base

- Open PRs re-read with `gh` on 23 November (#68, #73, #86 to #96): none touches a file this branch changes. That
  includes #73's full list and #86, which edits `.github/workflows/computer-helper.yml`, `test.yml` and the overlay
  smoke-repeat scripts; none is edited here. No VectorScope path is edited.
- The branch was cut from `edbc4a8c3`. Main changed none of its files since, so `origin/main` is merged in (a merge, no
  rebase) with no conflict.

## Lane pointers to fold back

None. Every pointer this branch needed went into the Hands lane docs it owns: `hands-deviations.md`,
`hands-progress.md`, `hands-current-state.md`, `hands-handoff.md` and `docs/vector/owner-actions/hands-release.md`.

## Owner items

- Publish the Hands user guide at /docs/vector-hands with the Hands release, and set `Hands.DOCS_PUBLISHED = true`
  together with the pin in `packages/web/test/docs-hands.test.ts` in the same change.
- The Windows 11 ARM64 device checklist covers the ARM64 listener row on real hardware (HF-6 ruling).

## Runs

The drafter did not hold the Bun turn and ran nothing. The verifier records, one file at a time from each package
folder:

- the red run on the base and the green run on the branch for each named test;
- the mutations named in each section, with the sha256 of each restored file;
- the native and isolated rows from this branch's PR CI run (HF-6).

Test files: `packages/app/src/components/settings-v2/computer-model.test.ts`, `packages/web/test/docs-hands.test.ts`,
`packages/engine/test/tool/computer.test.ts`, `packages/core/test/computer-schema.test.ts`,
`packages/session-ui/src/components/computer-labels.test.ts`, `packages/desktop/src/main/computer-session.test.ts` and
`packages/desktop/scripts/computer-helper-selftest.test.ts`.
