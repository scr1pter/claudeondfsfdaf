# Plan pane (U44, board `Plan.dc.html`)

Read with [shared.md](shared.md) (panes, permissions, file order) and `specs/4-places.md` 1.2 (sizes, colours, spacing). Paths are repo-relative; `app/`, `engine/`, `core/`, `schema/`, `session-ui/` mean `packages/<name>/src/`. Tests under `test/` sit beside `src/`. NEW files do not exist yet.

- **Claim** U44. It waits for nothing.
- **By Dec 28:** U44.1 to U44.8. Hide first if late: U44.6, then the sidebar line. **After Jan 1:** U44.9.
- **Board lines** in `canvas/Plan.dc.html`: docks 464 and 470, pane from 550, options menu 623, comment editor 687, "Run in" menu 737, words 1080 to 1213.
- **Check:** `bun e2e/tools/signature-run.ts Plan --state state=ready --region 865,87,655,813 --url ... --out ...`.

## 1. What the person sees and does

In Plan mode Vector writes numbered steps into a side pane and changes nothing. The person reads them, comments on a step, edits them, or presses **Approve and run**. While Vector works, each step shows whether it is waiting, running or done. If the person stops, the pane says where, and **Continue** picks up from there.

## 2. What exists today

**The spec is wrong about today.** `specs/4-places.md` 1.2 says Plan mode writes a file and then asks for approval. That is `PlanExitTool` (`engine/tool/plan.ts`), and `engine/tool/registry.ts` registers it only when `flags.experimentalPlanMode && flags.client === "cli"`. In the desktop app a plan is prose in the chat: no file, no steps, no approval.

| Piece | Where |
| --- | --- |
| Plan mode in the app | `usePlanMode`, `PlanModeProvider` in `app/context/plan-mode.tsx`; reset rule `shouldResetPlanMode` in `plan-mode-scope.ts` (survives New session to its first session) |
| Mode chip | `createComposerMode` in `app/components/prompt-input/chip-state.ts`: `manual`, `plan`, `full`, and `.set(mode)` |
| Sending | `sendFollowupDraft`, type `FollowupDraft` in `app/components/prompt-input/submit.ts`; `withResearchOptions` there puts metadata on a text part, which we copy |
| Comments | `FileContextItem` in `app/context/prompt.tsx`; `createCommentMetadata`, `formatCommentNote` in `app/utils/comment-note.ts`; `buildRequestParts` in `prompt-input/build-request-parts.ts` |
| Plan agent | `plan` in `engine/agent/agent.ts`: edits denied except plan files |
| Plan reminders | `SessionReminders.apply` in `engine/session/reminders.ts`, text `session/prompt/plan.txt` |
| Plan file path | `Session.plan(input, instance)` in `engine/session/session.ts` |
| Tool choice per request | `ToolRegistry.tools` (`engine/tool/registry.ts`), then the `delete tools.<id>` block in `engine/session/prompt.ts` |
| Todo list | `TodoWriteTool` in `engine/tool/todo.ts`; dock `SessionTodoDock` |
| Session metadata | `SubagentLifecycle.setPublicMetadata` in `engine/tool/subagent-lifecycle.ts`; changes reach every client as `session.updated` |
| Pane frame | `definePanel` in `app/signature/registry/panels.ts`; `SignaturePanelStrip` in `signature/session/panel-host.tsx`; `usePanelsMenu` in `signature/header/panels-button.tsx` |
| Docks, Live, tree | `signature/composer/docks.tsx`; `useLiveItems` in `signature/data/live-items.ts`; `signature/sidebar/tree/use-tree.ts` |

Three gaps:

- The registry has no badge or dot; the strip counts only Changes. U07B.2 adds both.
- `engine/session/processor.ts` drops `tool-input-delta`, so a tool's input cannot be watched as it is written.
- `platform.openPath` opens folders only, so files open in the side panel's file tab (`createOpenSessionFileTab`, `app/pages/session/helpers.ts`).

## 3. States

`fold` (section 4) returns `state`. Copy is exact.

| Board state | Appears when | Shows |
| --- | --- | --- |
| `empty` | no plan, or the last was discarded | "No plan yet" / "Choose Plan in the mode menu, or type /plan, and Vector writes the steps here before it changes anything." / button "Plan the next message", which sets the chip to Plan and focuses the composer |
| `drafting` | newest plan request has no saved plan and the session is working | chip "Drafting"; finished steps, then two skeleton steps; footer "Vector is writing the plan. Nothing changes until you approve." |
| `ready` | a saved plan is newer than any approval | chip "Ready for you"; meta "5 steps · touches 4 files · Codium Auto · Plan mode"; footer "Run in" + mode chip, "Keep planning", "Edit", "Approve and run" |
| `ready`, comments waiting | composer holds plan comments | "Keep planning" reads "Send 1 comment" or "Send N comments", tooltip "Vector revises the plan with your comments"; the step shows its count |
| `edit=true` | Edit pressed (ready only) | drag handles, "+ Add step", "+ file", remove; footer "Drag to reorder. Vector reads your edits before it starts.", "Cancel", "Save plan" |
| `running` | approved, unfinished, session working | chip "Running · 3 of 5"; step line "Editing pull-requests.tsx"; footer "Step 3 of 5 · 4m 12s", "Show in chat" |
| `done` | every step done or skipped | chip "Done"; "Also changed: …"; footer "Done · 5 of 5 steps · 6 files changed", "Review changes", "New plan" |
| `stopped` | approved, unfinished, session idle | chip "Stopped"; marker on the step; footer "Stopped at step 3 of 5", "New plan", "Continue" |

Sources: the plan comes from the `plan_write` part, step states from `plan_step` parts. "Editing …" is the newest running file tool. Elapsed runs from the approval message. "Files changed" counts distinct paths in completed `write`, `edit` and `apply_patch` parts since approval; "Also changed" is those the plan did not name. Changes made by shell commands are not in either.

**Sub-steps** follow their step: all done (struck through) when it is done, none while it waits. In a running step the first unfinished one has the orbit; `plan_step` may name the sub-step it has reached, otherwise the first keeps the orbit until the step ends.

**Other words.** Header: "Planning", "Needs you", "Working", "Ready", "Stopped". Work line while drafting: "Writing the plan". Changes pane with a plan and no edits yet: "Vector edits files after you approve the plan.", or for one file "{file} hasn’t changed yet. Vector edits it after you approve the plan." Comment editor: "What should change in this step?", "Cancel", "Add comment"; a saved comment has "Edit" and "Delete".

Around the pane:

- Strip chip: badge "2/5" while running, 6 px dot when ready. Panels menu: "Ready" and a dot.
- Dock, ready: "Plan ready · 5 steps · 4 files", "Open plan", "Approve and run". Dock, running: "2 of 5 steps done · {current step}", "Open plan".
- Chat rows: "Plan Ready for you · 5 steps · 4 files"; "Approved Run in Manual · 5 steps"; "Edited the plan: renamed step 3, removed step 4, added 1 step."; "Stopped by you at step 3 of 5 · nothing after it ran".
- Sidebar row and Live: "Plan ready for you", as needs-you.

States the board does not draw:

| Case | Behaviour |
| --- | --- |
| Loading | the skeleton steps, no footer |
| Plan is on a message page not loaded | fetch that one message by the summary's pointer |
| Drafting ends in an error or with prose only | back to `empty`; the chat shows the error or the text |
| Fetch or send fails | keep the pane; toast "Couldn’t send. Try again." Comments and edits stay |
| Offline | the plan stays readable; footer buttons off, tooltip "Vector is offline." |
| Signed out, or no model | today's composer notice; Approve off with the same reason |
| Signature flag off | no pane, no marker, no new tools |
| Wrong operating system | does not apply; the pane works everywhere |
| Vector Local on | works the same on a local model |
| Guest in a shared session | reads and comments as a guest may today; no Edit, Discard or Approve, and a typed "ok, go" starts nothing; footer "Only the owner can approve this plan." |
| Remote or older engine without the tools | plan stays prose; pane stays `empty` |
| Narrow window (under 1,100 px) | the pane does not open by itself; the dock offers "Open plan"; the footer wraps |
| A new version lands during an edit | keep the edit; Save shows "Vector changed this plan while you were editing." with "Cancel" |

## 4. Architecture

### Where the steps come from

**A new engine tool, `plan_write`.** units.md hopes for a client-side plan from the todo tool; that cannot be honest. The todo tool stores bare strings with no ids, files or details, and guessing steps from prose breaks. `plan_write` does not block: it saves the plan and tells the model to end its turn. "Ready" is worked out from the conversation, so restarts, remote engines and second windows agree. A blocking question would replace the composer and be lost on restart.

NEW `schema/session-plan.ts` (Effect Schema; shapes shown as types):

```ts
export type Step = { id: string; title: string; description: string
  files: { path: string; isNew: boolean }[]
  substeps: { text: string; command?: boolean }[] }
export type Plan = { version: string; title: string; goal: string; steps: Step[] }
export type StepStatus = "pending" | "running" | "done" | "skipped" | "failed"
/** metadata["vector.plan"] on a user text part. */
export type Op =
  | { op: "request" }
  | { op: "edit"; base: string; plan: Plan }
  | { op: "approve"; version: string; mode: "manual" | "full" }
  | { op: "continue"; step: string }
  | { op: "discard" }
/** session.metadata.plan, for screens that have not loaded the messages. */
export type Summary = { state: "ready" | "running" | "done"; version: string
  steps: number; files: number; done: number; messageID: string; file?: string }
export const LIMITS = { steps: 20, title: 120, text: 1_000, files: 20, substeps: 12 }
```

NEW `core/session/plan.ts`, pure, used by engine and app:

```ts
export type View = { state: "empty" | "drafting" | "ready" | "running" | "done" | "stopped"
  plan?: Plan; status: Record<string, StepStatus>; current?: string; file?: string
  approvedAt?: number; changed: string[]; versions: { version: string; messageID: string; at: number }[] }
export function fold(input: { messages: readonly { info: SessionV1.Info; parts: readonly SessionV1.Part[] }[]
  working: boolean; revertMessageID?: string }): View
export function markdown(plan: Plan): string
export function describeEdit(before: Plan, after: Plan): string
export function summary(view: View): Summary | undefined
```

`fold` walks messages in order: a `request` starts drafting; a completed `plan_write` or an `edit` replaces the plan; `approve` starts the run; `plan_step` moves a step; `discard` empties. Unreadable data is skipped, never thrown. No database change.

**Undo and fork.** Undo only sets `session.revert.messageID`; the messages stay until the next prompt. So `fold` skips everything from `revertMessageID` on, and the summary is synced on revert, unrevert and cleanup (`engine/session/revert.ts`). `Session.fork` copies the metadata and gives messages new ids: it must drop `metadata.plan`, as it drops `subagent.fork`, and sync again from the copied messages.

### Engine

NEW `engine/tool/plan-write.ts`:

- `plan_write({ title, goal, steps })`, plan agent only. Each step may carry an existing `id`; the engine assigns the missing ones. Result: `metadata.plan`, `metadata.file`, and output "Plan saved. Stop here; the person decides."
- `plan_step({ step, status, substep?, note? })`, build agent only. The output repeats the next step in full, so the work survives compaction.

Rules in `prompt.ts`, beside the existing `delete tools.<id>` lines:

- Offer `plan_write` only when the latest user message's marker is `request`. Signature adds the marker, so the CLI, older apps and flag-off see nothing new.
- Offer `plan_step` only while an approved plan is unfinished, and withhold `todowrite` then, so there is one tracker.
- Subagents get neither.
- Add both to `LOCAL_TOOLS` in `engine/session/memory.ts` (why: [shared.md](shared.md) 4).

`reminders.ts` adds a short text (NEW `prompt/plan-write.txt`) after `PROMPT_PLAN` on marked messages, and on an approved run: "Call plan_step when you start and finish each step." `PROMPT_PLAN` itself does not change; its tests compare the text.

After a marked user message, `plan_write`, `plan_step`, an undo or a fork, one function refolds and writes `session.metadata.plan`:

```ts
// engine/session/plan-summary.ts (NEW)
export const sync: (sessionID: SessionID) => Effect.Effect<void, never, Session.Service>
```

Add `plan` to the engine-owned keys `setPublicMetadata` keeps, so no client can overwrite it.

**Plan file.** A readable copy, never the source. In a git project: `.vector/plans/<date>-<slug>.md`, plus `.vector/plans/.gitignore` containing `*` when that folder has none, so plans never appear in Changes. Otherwise Vector's data folder. `plan_write` and `edit` rewrite it. Its first line says "A copy of the plan. Change the plan in Vector's Plan pane." Vector never reads it back: any command could change that file, and the steps that run must be the ones the person saw. Writing here does not reset workspace trust (`managedData` in `core/workspace-trust/workspace-trust.ts` lists `plans`).

### App

NEW `app/signature/screens/plan/`:

```ts
// use-plan.ts
export function usePlan(session: () => { id: string; directory: string } | undefined): {
  view: Accessor<View>; loading: Accessor<boolean>; comments: Accessor<Record<string, number>> }
// plan-actions.ts
export function usePlanActions(plan: ReturnType<typeof usePlan>): {
  approve(mode: "manual" | "full"): Promise<void>
  keepPlanning(): Promise<void>
  comment(step: Step, text: string): void
  save(plan: Plan): Promise<void>
  resume(): Promise<void>
  discard(): Promise<void>
}
```

`FollowupDraft` gains `plan?: Op`; `sendFollowupDraft` writes it on the message's first text part, as `withResearchOptions` does.

| Action | What is sent |
| --- | --- |
| Plan-mode message | normal send with `{ op: "request" }` |
| Comment | nothing yet: a composer chip "Plan · Step 3" (`commentOrigin: "plan"` plus `planStep`) |
| Send N comments | the composer's text and chips, in Plan mode; Vector writes a new version |
| Comment while running | goes with the next message, under today's steer or queue setting |
| Keep planning, no comments | nothing; focuses the composer in Plan mode |
| Save plan | a `noReply` prompt: visible "Edited the plan: …", hidden full plan, `{ op: "edit" }`. Costs no usage |
| Approve and run | sets the mode chip, leaves Plan mode, sends `{ op: "approve" }` with the plan as hidden text. Waiting comments go with it, each as a note on its step, and their chips clear once it is sent. If the send fails, everything stays |
| Run in | starts at Manual for every new version. The dock's button uses the choice made for this version, otherwise Manual; when that is Full access its tooltip says "Runs in Full access". The chat keeps this mode afterwards |
| Open plan file (icon), Open in editor | the same: the plan file in the side panel's file tab |
| Copy as Markdown | copies `markdown(plan)` |
| Show in chat | scrolls to the approval row |
| A step's file chip | opens Changes at that file, or the "hasn’t changed yet" text |
| Stop | today's abort. While drafting with no earlier plan: `empty`. While running: `stopped` |
| Continue | "Continue the plan from step 3", `{ op: "continue" }`, in the current mode |
| Discard plan, New plan | `noReply` hidden `{ op: "discard" }`; finished work stays |

**Matching work to steps.** Only `plan_step` moves a step; never guess from file names. If the model skips one, starting step 4 marks earlier running steps done. If a run ends with steps left, the pane says "Stopped", never "Done".

**Typed approval.** After "ok, go" with Plan off, the engine treats the owner's build-agent message straight after a ready plan as possible approval: it offers `plan_step`, and the first call starts the run. A message from a guest (`RequestOwner.owner` false) never counts: `plan_step` stays withheld and the plan stays ready. The message route itself is open to guests, so this check is needed.

**`/plan`** is built by U43 (`commands.md`). Alone it only sets the chip to Plan; `/plan fix the header` sends that text in Plan mode. From New session, Plan stays on for the draft, so its first message is the request. The pane opens when drafting starts.

**Opening by itself.** `ctx.openPanel("plan")` when drafting starts, by the rule in [shared.md](shared.md) 3. Opening a session whose plan is ready sets the chip to Plan, as the board draws.

**Streaming.** For `plan_write` in a planning turn only, `processor.ts` gives the partial input to a reader of half-written JSON (`core/src/session/plan-draft.ts`). Each time a title, a goal or a step is finished, everything finished so far goes out as one line in a `message.part.delta` with the field `draft`. Nothing of it is stored, so it cannot be approved or sent. The pane draws the newest line and two grey steps after it. A provider that sends no partial input shows the two grey steps until the plan is there.

## 5. Safety

- The plan agent still cannot edit; `plan_write` writes only its one file. Check the real path is inside `.vector/plans` and refuse symlinks.
- Approve never widens access quietly: "Run in" starts at Manual, both buttons say when it is Full access, and Full access uses today's switch and its rules. Manual asks before every edit and command since 24 December (`status/manual.md`); the run of an approved plan asks as the approval's mode says, its helpers too.
- Approval applies to one `version`. If a newer one exists, send nothing and show the new plan.
- Model text is drawn as plain text, never HTML. A step's path opens only inside the project.
- The engine enforces the guest rule: `edit`, `approve` and `discard` from a non-owner are refused (`RequestOwner.owner`).
- Decode every marker with the schema and `LIMITS`.

## 6. Work split

| Unit | Builds | Depends on | Can fake | Model, size | Start |
| --- | --- | --- | --- | --- | --- |
| U44.1 Plan data | `schema/session-plan.ts`, `core/session/plan.ts`, tests | none | messages | strong, 350 | now; types in the first hour |
| U44.2 Pane, reading | `panels/plan.panel.tsx`, `screens/plan/{plan-pane,plan-step}.tsx`, `use-plan.ts`, `plan.css`, `i18n/plan.ts`, `signature-scenarios/plan.ts`, `signature-states/Plan.ts` | U44.1 types; U07B.2 for the badge | all engine data | strong, 450 | now |
| U44.3 `plan_write` | the tool, when it is offered, reminders, plan file and ignore file, tool registry, `LOCAL_TOOLS` | U44.1 | model calls | strong, 300 | after U44.1 |
| U44.4 `plan_step` | the tool, `plan-summary.ts`, the engine-owned `plan` key, undo and fork, guest rule, typed approval | U44.3 | model calls | strong, 350 | after U44.3 |
| U44.5 Actions | `plan-actions.ts`: Approve, Run in, comments, Stop, Continue; options menu; `submit.ts` field; comment origin | U44.2 | requests | strong, 350 | after U44.2 |
| U44.6 Edit | edit mode, Discard, New plan, Earlier versions | U44.5 | requests | strong, 250 | after U44.5 |
| U44.7 Around the pane | two docks, chat rows, header words, work line, Changes text, the Live and tree line, opening by itself | U44.2; the summary from U44.4 | summary | strong, 300 | after U44.2 |
| U44.8 Specs and full gate | `e2e/signature/plan.spec.ts`, every state | U44.5 to U44.7 | everything | fast, 250 | last |
| U44.9 Streaming | partial input in `processor.ts`, steps one by one | U44.3 | model stream | strong, 150 | after Jan 1 |

Panel entry: id, order and key from [shared.md](shared.md) 3, glyph `checklist`, `canOpen` = there is a session.

## 7. Shared files

| File | Change | Order |
| --- | --- | --- |
| `signature/registry/panels.ts`, `panel-host.tsx`, `panels-button.tsx` | none here; use `badge` | U07B.2 only |
| `components/prompt-input.tsx`, `slash-popover.tsx` | none here | U43 owns |
| `components/prompt-input/submit.ts` | one optional field, one helper call | U44.5, then U43A.2 |
| `context/prompt.tsx`, `utils/comment-note.ts`, `composer/box-rows.tsx` | `"plan"` comment origin | U44.5 |
| `pages/session/timeline/*`, `message-part.tsx` | none: tool rows and the "Approved" row are registered by one line of your own in `pages/session/session-registrations.ts` | any time |
| `session-composer-region.tsx`, `composer/docks.tsx` | plan docks, own lines | any time ([shared.md](shared.md) 6) |
| sidebar and Live files | none: `provideLiveSource()` for a ready plan (key = session id), `provideLiveMarks()` for "Plan ready for you" | after U07B.2 |
| `engine/session/{revert,session,memory}.ts`, `tool/subagent-lifecycle.ts` | a few lines each | U44.3, U44.4 |
| `engine/session/prompt.ts`, `reminders.ts`, `processor.ts`, `tool/registry.ts` | small blocks | the backend agent works here too: rebase first, separate commit |
| `signature/i18n/index.ts` | one import, one spread | append only |

## 8. Tests

- `core/test/session/plan.test.ts`: every state; two versions; edit; stop and continue; skipped `plan_step`; undo, then redo; bad data; `describeEdit` sentences.
- `engine/test/tool/plan-write.test.ts`: limits, ids kept, file and ignore file, symlink refused. `engine/test/session/plan-offer.test.ts`: tools absent with no marker, for subagents and for the CLI; `todowrite` withheld only during an approved run; guest refused. A guest's "ok, go" gets no `plan_step`. A plan file changed on disk never reaches the agent. A fork before the plan has none; a fork after it points at its own messages. A session with both tools is not marked as outside content in the memory suite. Existing `reminders.test.ts` passes unchanged.
- Browser spec (`mockVectorServer`, CI only): comment then send; edit, reorder, save; approve in Manual and Full access sends the right body; approve with a comment waiting; a failed send keeps the comments; stop then Continue; `/plan` from New session; narrow window; flag off shows no pane.
- Gate: `ready`, `drafting`, `running`, `done`, `stopped`, `empty`, and `ready` with `edit=true`, at the board's size. Regions: strip, pane, dock, chat rows. Freeze the clock; mask only orbit animations.
- Owner only: one real plan on Codium, approved in Manual, stopped at a step and continued. Check that steps move without prompting.

## 9. Decisions

| Decision | Default | Why |
| --- | --- | --- |
| Source of steps | `plan_write` | the only source with ids, files and versions |
| Edits reach the agent | `noReply` message | visible in chat, no usage |
| Progress | `plan_step` only | an honest "Stopped" beats a guessed "Done" |
| Todo list during a plan | withheld | one tracker |
| Guests approving | no | approval changes the owner's files |
| "Earlier versions" | read-only view with "Back to latest" | restoring would be a control the board does not draw |
| Edits to the plan file | ignored | the approved steps must be the ones the person saw |
| **Owner:** plan files in git | ignored by default | keeps Changes clean; the other choice is to commit plans with the code |

## 10. If time runs short

Smallest honest version: U44.1 to U44.5. Then:

- Hide Edit, "Comment on this step", "Earlier versions" and "Discard plan" until each works; "Keep planning" still focuses the composer.
- Leave out the sidebar and Live line.
- If U44.3 or U44.4 misses the date, do not register the pane at all. Plan mode keeps working as prose in the chat, as today.
