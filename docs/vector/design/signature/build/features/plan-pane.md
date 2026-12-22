# Plan pane (U44, board `Plan.dc.html`)

Read with `build/plan.md` (rules, gate, file owners) and `specs/4-places.md` 1.2 (sizes, colours, spacing). Paths are repo-relative; `app/`, `engine/`, `core/`, `schema/`, `session-ui/` mean `packages/<name>/src/`. Tests under `test/` sit beside `src/`. NEW files do not exist yet.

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

- The registry has no badge or dot; the strip counts only Changes.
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
| Guest in a shared session | reads and comments as a guest may today; no Edit, Discard or Approve; footer "Only the owner can approve this plan." |
| Remote or older engine without the tools | plan stays prose; pane stays `empty` |
| Narrow window (under 1,100 px) | the pane does not open by itself; the dock offers "Open plan"; the footer wraps |
| A new version lands during an edit | keep the edit; Save shows "Vector changed this plan while you were editing." with "Cancel" |

## 4. Architecture

### Where the steps come from

**A new engine tool, `plan_write`.** `plan.md` hoped for no engine change; that cannot be honest. The todo tool stores bare strings with no ids, files or details, and guessing steps from prose breaks. `plan_write` does not block: it saves the plan and tells the model to end its turn. "Ready" is worked out from the conversation, so restarts, remote engines and second windows agree. A blocking question would replace the composer and be lost on restart.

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
  working: boolean }): View
export function markdown(plan: Plan): string
export function describeEdit(before: Plan, after: Plan): string
export function summary(view: View): Summary | undefined
```

`fold` walks messages in order: a `request` starts drafting; a completed `plan_write` or an `edit` replaces the plan; `approve` starts the run; `plan_step` moves a step; `discard` empties. Unreadable data is skipped, never thrown. Undo and fork need no extra code, because the parts go with their messages. No database change.

### Engine

NEW `engine/tool/plan-write.ts`:

- `plan_write({ title, goal, steps })`, plan agent only. Each step may carry an existing `id`; the engine assigns the missing ones. Result: `metadata.plan`, `metadata.file`, and output "Plan saved. Stop here; the person decides."
- `plan_step({ step, status, note? })`, build agent only. The output repeats the next step in full, so the work survives compaction.

Rules in `prompt.ts`, beside the existing `delete tools.<id>` lines:

- Offer `plan_write` only when the latest user message's marker is `request`. Signature adds the marker, so the CLI, older apps and flag-off see nothing new.
- Offer `plan_step` only while an approved plan is unfinished, and withhold `todowrite` then, so there is one tracker.
- Subagents get neither.

`reminders.ts` adds a short text (NEW `prompt/plan-write.txt`) after `PROMPT_PLAN` on marked messages, and on an approved run: "Call plan_step when you start and finish each step." `PROMPT_PLAN` itself does not change; its tests compare the text.

After a marked user message, `plan_write` or `plan_step`, one function refolds and writes `session.metadata.plan`:

```ts
// engine/session/plan-summary.ts (NEW)
export const sync: (sessionID: SessionID) => Effect.Effect<void, never, Session.Service>
```

Add `plan` to the engine-owned keys `setPublicMetadata` keeps, so no client can overwrite it.

**Plan file.** A readable copy, not the source. In a git project: `.vector/plans/<date>-<slug>.md`, plus `.vector/plans/.gitignore` containing `*` when that folder has none, so plans never appear in Changes. Otherwise Vector's data folder. `plan_write` and `edit` rewrite it. If its text differs from what Vector wrote when the person approves, the agent also receives the file's text and is told the file wins. Writing here does not reset workspace trust (`managedData` in `core/workspace-trust/workspace-trust.ts` lists `plans`).

### App

NEW `app/signature/plan/`:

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
| Approve and run | sets the mode chip, leaves Plan mode, sends `{ op: "approve" }` with the plan as hidden text |
| Stop | today's abort. While drafting with no earlier plan: `empty`. While running: `stopped` |
| Continue | "Continue the plan from step 3", `{ op: "continue" }`, in the current mode |
| Discard plan, New plan | `noReply` hidden `{ op: "discard" }`; finished work stays |

**Matching work to steps.** Only `plan_step` moves a step; never guess from file names. If the model skips one, starting step 4 marks earlier running steps done. If a run ends with steps left, the pane says "Stopped", never "Done".

**Typed approval.** After "ok, go" with Plan off, the engine treats a build-agent message straight after a ready plan as possible approval: it offers `plan_step`, and the first call starts the run.

**`/plan`** is built by U43 (`commands.md`). Alone it only sets the chip to Plan; `/plan fix the header` sends that text in Plan mode. From New session, Plan stays on for the draft, so its first message is the request. The pane opens when drafting starts.

**Opening by itself.** Once per plan request, in the visible session, at 1,100 px or wider. If the person closes it, it stays closed for that request. Opening a session whose plan is ready sets the chip to Plan, as the board draws.

**Streaming.** Without a change, drafting shows skeletons and then the whole plan. U44F adds steps one by one: for `plan_write` only, `processor.ts` parses partial input with `partial-json` (already an engine dependency) and updates the pending part at most every 300 ms.

## 5. Safety

- The plan agent still cannot edit; `plan_write` writes only its one file. Check the real path is inside `.vector/plans` and refuse symlinks.
- Approve never widens access quietly: "Run in" shows the mode, and Full access uses today's switch and its rules.
- Approval applies to one `version`. If a newer one exists, send nothing and show the new plan.
- Model text is drawn as plain text, never HTML. A step's path opens only inside the project.
- The engine enforces the guest rule: `edit`, `approve` and `discard` from a non-owner are refused (`RequestOwner.owner`).
- Decode every marker with the schema and `LIMITS`.

## 6. Work split

| Unit | Builds | Depends on | Can fake | Model, size | Start |
| --- | --- | --- | --- | --- | --- |
| U44A Plan data | `schema/session-plan.ts`, `core/session/plan.ts`, tests | none | messages | strong, 350 | today |
| U44B Pane badges | optional `badge?(ctx): { text?: string; dot?: boolean; label?: string } \| undefined` on `PanelDefinition`; drawn by strip and Panels menu; Changes moved onto it | none | badge values | fast, 150 | today |
| U44C Engine tools | `plan-write.ts`, `plan-summary.ts`, registry, `prompt.ts`, reminders, plan file | U44A | model calls | strong, 400 | after A |
| U44D Pane, reading | `panels/plan.panel.tsx`, `plan/plan-pane.tsx`, `plan-step.tsx`, `use-plan.ts`, `plan.css`, `i18n/plan.ts` | U44A types | all engine data | strong, 400 | today, with types from section 4 |
| U44E Actions | `plan-actions.ts`, comments, edit mode, options menu, `submit.ts` field, comment origin | A, C, D | requests | strong, 400 | after D |
| U44F Around the pane | docks, chat rows, sidebar and Live, header status, opening by itself, streaming | A, C, D | summary | strong, 400 (split off streaming if larger) | after C |
| U44G Gate | `signature-scenarios/plan.ts`, `signature-states/Plan.ts`, `e2e/signature/plan.spec.ts` | D, E, F | everything | fast, 350 | scenario today |

Panel entry: id `plan`, order 30, `mod+alt+3`, glyph `checklist`, `canOpen` = there is a session.

## 7. Shared files

| File | Change | Order |
| --- | --- | --- |
| `signature/registry/panels.ts`, `panel-host.tsx`, `panels-button.tsx` | `badge` | U44B only; before U45 |
| `components/prompt-input.tsx`, `slash-popover.tsx` | none here | U43 owns |
| `components/prompt-input/submit.ts` | one optional field, one helper call | after PR #189; no listed owner, so claim it in the status file |
| `context/prompt.tsx`, `utils/comment-note.ts`, `composer/box-rows.tsx` | `"plan"` comment origin | U44E |
| `pages/session/timeline/*`, `message-part.tsx` | register tool rows in `session-registrations.ts`; ask U10 for the Approved row's hook | after U10 |
| `composer/docks.tsx` | plan dock | after U34 |
| `engine/session/prompt.ts`, `reminders.ts`, `processor.ts`, `tool/registry.ts` | small blocks | the backend agent works here too: rebase first, separate commit |
| `signature/i18n/index.ts` | one import, one spread | append only |

## 8. Tests

- `core/test/session/plan.test.ts`: every state; two versions; edit; stop and continue; skipped `plan_step`; undo; bad data; `describeEdit` sentences.
- `engine/test/tool/plan-write.test.ts`: limits, ids kept, file and ignore file, symlink refused. `engine/test/session/plan-offer.test.ts`: tools absent with no marker, for subagents and for the CLI; `todowrite` withheld only during an approved run; guest refused. Existing `reminders.test.ts` passes unchanged.
- Browser spec (`mockVectorServer`, CI only): comment then send; edit, reorder, save; approve in Manual and Full access sends the right body; stop then Continue; `/plan` from New session; narrow window; flag off shows no pane.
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
| **Owner:** plan files in git | ignored by default | keeps Changes clean; the other choice is to commit plans with the code |

## 10. If time runs short

Smallest honest version: U44A, B, C, D and E's Approve, Stop and Continue. Then:

- No streaming: skeletons, then the whole plan.
- Hide Edit, "Comment on this step", "Earlier versions" and "Discard plan" until each works; "Keep planning" still focuses the composer.
- Leave out the sidebar and Live line.
- If U44C misses the date, do not register the pane at all. Plan mode keeps working as prose in the chat, as today.
