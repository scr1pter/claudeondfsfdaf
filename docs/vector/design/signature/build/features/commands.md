# Commands and computer use (U43)

Board `Commands.dc.html`; specs `4-places.md` 3 and 6.6, `2-blend.md` 4.5. Paths start at `packages/app/src/` unless they name another package. **SF** = `signature/`. Panes, permissions and file order: [shared.md](shared.md). A path that is not on `redesign` yet is NEW.

- **Claim** U43A (the "/" menu), U43B (computer use).
- **Changed by the owner on Dec 23; this wins over the text below:** the command is `/computeragent`, and `/computer` is its short form. All of U43B ships, U43B.3 and U43B.4 included. No `/simulator`, no On-call. Once something is typed, matches from every other enabled command that ⌘K knows follow below the rows of the catalogue.
- **By Dec 28:** U43A.1 to U43A.5, U43B.1 and U43B.2. **After, if late:** U43B.3 (today's overlay is complete and safe), U43B.4.
- **Board lines:** "/" list 469, palette 595, first run 617, banner 641; chat rows 403 to 430; words 1040 to 1080.
- **Check:** `bun e2e/tools/signature-run.ts Commands --state state=menu --region 383,87,1137,813 --url ... --out ...`.

## 1. What the person sees and does

- `/` opens a grouped list: Use a computer, Plan and review, Your commands (if any), This session. Typing narrows it. ↑ ↓ wrap, Enter or Tab picks, Esc closes.
- `/computer` puts a Hands pill in the message. The first time, a dialog explains Hands and asks. After Send, the screen edges glow, a banner shows the step and Stop, and Vector's pointer is visible.
- `/cloud` offers a job for the cloud computer. `/browser` and `/simulator` open a pane beside the chat. `/plan` makes Vector write a plan first.
- ⌘K lists the same actions.

A row whose feature is absent is left out, never faked.

## 2. What exists today

| Need | Reuse |
|---|---|
| List, filter, pick | `components/prompt-input.tsx`: `slashCommands`, `handleSlashSelect`, `addPart`, `setupComputer`, `access` (`createComposerMode`); `useFilteredList` in `packages/ui/src/hooks/use-filtered-list.tsx` |
| Popover | `SF/composer/popover.tsx` `SignaturePromptPopover` (flat today), styles in `SF/composer/docks.css`; `components/prompt-input/slash-popover.tsx` |
| Registry | `SF/registry/commands.ts` `defineCommand`, `slashGroups`; `SF/frame/frame-root.tsx` registers all; `FrameContext.has/trigger` |
| Session commands | `pages/session/use-session-commands.tsx` `useSessionCommands`, `useSessionTaskCommands`; `use-composer-commands.tsx` `useComposerCommands` |
| Typed-command precedent | `workflowOpen` in `features/background-tasks/workflow-model.ts`, called by `handleSubmit` in `components/prompt-input/submit.ts` |
| Hands | `features/computer/`: `ComputerMention.featureOption`, `ComputerSendGate.readiness/needsSetup/check`, `openComputerSetup`, `showComputerOnboarding`, `createComputerOnboarding`; `showComputerRefusal` in `submit.ts` |
| Overlay | `features/computer/overlay-page.ts` (`glowView`, `bannerView`, `glowStripPage`, `bannerPage`, `cursorPage`), `overlay-layout.ts`; `packages/desktop/src/main/computer-overlay.ts` `createComputerOverlay`, made in `computer-startup.ts` |
| Cloud | `features/cloud/hosted/hosted-composer.tsx`: `useHostedComputer`, `DialogRunOnCloudComputer`, `HostedBar`; `hosted-model.ts` `computerShown`; `platform.hosted.request` |
| Engine commands | `packages/engine/src/command/index.ts`: `init`, `review`, `vectorscope` (experimental flag), then the user's commands, MCP prompts and skills |
| Fakes | `createFakeComputer`, installed by `entry.tsx` from `window.__vectorE2E.computer` (development only) |

Two facts shape this plan:

1. **No "move" exists.** `platform.hosted.request` can only `start` a new job from text. It copies neither project nor conversation, so the board's dialog would be untrue.
2. **⌥⌘2 is registered but cannot fire on a Mac**, because Option changes the character. U43A.2 repairs the key lookup ([shared.md](shared.md) 2, item 2) and adds no pane shortcut of its own.

### Every row

"Prompt" = the typed text becomes the message.

| Row · glyph | Words | Right side | Calls | Text after it | Left out when | ⌘K |
|---|---|---|---|---|---|---|
| **Use a computer** | | | | | | |
| `/computer` · hands | Let Vector use apps on your computer | "Off — set it up" until ready | New: `insertHands` | Prompt, after a Hands pill | Web, Linux, old OS, no helper in the build | Let Vector use your computer |
| `/cloud` · monitor | Run a job on your cloud computer (drawn words wait for U43C) | | New: `DialogRunOnCloudComputer` | Fills the job box | `shown()` is false | Run on your cloud computer |
| `/browser` · window | Open Vector’s controlled browser beside the current task | ⌥⌘2 | `vector.preview.open` | Opens, then prompt | No session | Toggle Browser |
| `/simulator` · device-phone | Run your iOS app in a simulator beside the chat | ⌥⌘5 | `panels.open.simulator` (exists once the pane does) | Opens, then prompt | Pane not merged, or `canOpen` false | Toggle iOS Simulator |
| **Plan and review** | | | | | | |
| `/plan` · checklist | Vector writes a plan for you to approve first | | New: `access.set("plan")` | Prompt, in Plan mode | Never; the pane follows with U44 | Plan first |
| `/vectorscope` · vectorscope | Review uncommitted changes with Vectorscope | Custom | Engine | Arguments | Engine does not list it | Review with Vectorscope |
| `/review` · review | Review the current changes | Skill | Engine | Arguments | Same | none |
| `/workflow` · task | Run a saved workflow | Workflow | `workflow.open` | A name, as today | No `workflows` capability | unchanged |

**This session.** All exist today. No glyph (the slot stays empty), badge or key; no text after them (section 4); left out when their command is disabled or, outside a session, not registered; ⌘K unchanged.

| Row | Words | Calls |
|---|---|---|
| `/compact` | Summarize the session to reduce context size | `session.compact` |
| `/fork` | Create a new session from a previous message | `session.fork` |
| `/share` | Review the public copy, publish, copy its link, or unshare | `session.share` |
| `/undo` | Restore the files and conversation to before the last request | `session.undo` |
| `/redo` | Restore the next code and conversation checkpoint | `session.redo` |
| `/new` | none | `session.new` |
| `/context` | Open only the session context window without switching to Codespace review. | `context.window.open` |
| `/terminal` | none | `terminal.toggle` |
| `/mcp` | Toggle MCPs | `mcp.toggle` |
| `/plugins` | Connect other tools to Vector | `plugins.open` |
| `/codespace` | Open the synced editor with files, review, and repository context. | `vector.codespace.open` |
| `/open` | Search files, commands, and sessions | `file.open` |
| `/model` | Select a different model | `model.choose` |
| `/init` (not drawn) | Set up AGENTS.md for this project | Engine; takes arguments |

`/agent` and `/workspace` are drawn but left out (map section 8, item 11): the new shell disables or lacks both. ⌘K also has "Toggle Plan", "Toggle Artifacts", "Toggle side panel" (U07B.2), "Open On-call" (U47A.2, after the release) and "Take the tour" (U48.3).

### The terminal interface

It has `/new`, `/fork`, `/compact`, `/share`, `/undo`, `/redo`, `/models`, `/mcps`, `/workflow` and every engine command, and plans through its plan agent. The other rows need a window and stay app only. U43 changes nothing there.

## 3. States

| State | Behaviour and copy | Data from |
|---|---|---|
| menu | Grouped, first row selected, scrolls after 320 px | Catalogue, command options, engine list |
| menu, typed | Rows matching the text, headings kept; none: "No commands match" | `rankSlash` |
| palette | Rows with glyphs; "use" finds the four computer rows, then sessions | U23's overlay |
| firstrun | "Let Vector use your apps" over the draft. **Turn on Vector Hands** goes on to permissions; **Not now** keeps the draft and pill | `createComputerOnboarding` |
| running, screen | Glow (72 to 100%, 2.8 s), banner with Esc, Take over, Stop, and a click ring | `Computer.ComputerState` |
| running, alongside | Glow at 60%, 4.2 s; banner without Take over; pointer tagged "Vector"; Vector's window 1180 wide at the left | Same, `mode: "background"` |
| paused | Glow still at 38%; "Paused — you have control", Resume, Stop | Same |
| cloud | Until U43C: today's job dialog, then the cloud bar; no move dialog, "Don’t ask again", moved line or moved sidebar row | `useHostedComputer` |

U19 owns the Tasks card and U49.4 the cloud bar.

**While `/computer` runs, in the app (U43B.2).** Three drawn parts have no Signature form yet:

- **The Hands row in the chat** (board 415 to 430). `ComputerRunCard` in `packages/session-ui/src/components/computer-tool.tsx` gets a Signature look: orbit, "Vector Hands", the current step ("Typing in Codium bugs · Notes"), "9 actions" at the right, and under it the last two pictures, 96 x 60, each named after its step. Paused: "Paused · you have control". Stopped: "Stopped by you · 3 of 5 bugs typed" (the step count only when the run gives one) with the elapsed time at the right. A click expands today's step list.
- **The Hands pill in the sent message** (board 403): 20 px tall, tinted, with the hands glyph. Today it is only coloured text.
- **The hands glyph on the Live row**: `provideLiveMarks` with kind `hands` ([shared.md](shared.md) 2).

**States no board draws**

| Case | Behaviour |
|---|---|
| Hands readiness loading | Nothing at the right; no false "Off" |
| Engine list loading, or offline | App rows only, until the list arrives |
| Company off, administrator, Vector Local web access None | Row stays with its `computer.availability.*` sentence at the right; picking it shows that as a toast and inserts nothing |
| Engine on another computer | Same, `computer.availability.engine` |
| Guest in a shared session | `/computer` reads "Only the owner of this computer can let Vector use it."; `/cloud` is left out |
| Signed out, or plan without a cloud computer | `/cloud` is left out |
| Vector Local on and blocking `cloud-computer` | `/cloud` stays with "Off in Vector Local" (`OFF_STATE`); picking it sends nothing |
| Cloud status fails or is on hold | Dialog opens with `accessLine` or `hostedErrorText`; Start is off |
| Hands busy elsewhere | Queues as today: "Waiting for the computer" |
| Terminal mode | No menu; `/` is ordinary text |
| Narrow window | Words truncate; the right side never does |

## 4. Architecture

**Catalogue (pure, renderer).** One file owns order, words and glyphs; behaviour stays where each command is registered.

```ts
// signature/commands/slash-catalogue.ts
export type SlashGroupID = "computer" | "plan" | "yours" | "session"
export type SlashText = "prompt" | "open" | "stays" | "engine"
export type SlashEntry = {
  trigger: string
  source: { app: string } | { engine: string } // CommandOption id or engine name
  group: SlashGroupID
  words?: VxsKey
  glyph?: string                               // icons.ts name
  badge?: VxsKey
  text: SlashText
}
export const slashCatalogue: readonly SlashEntry[]
export function paletteGlyph(commandID: string): string | undefined

// signature/commands/slash-model.ts
export type SlashRow = SlashCommand & {        // SlashCommand from slash-popover.tsx
  group: SlashGroupID; glyph?: string; badge?: string; note?: string; blocked?: boolean; text: SlashText
}
export function slashRows(input: {
  entries: readonly SlashEntry[]
  options: readonly CommandOption[]            // enabled only
  engine: readonly { name: string; description?: string; source?: string }[]
  notes: Readonly<Record<string, { text: string; blocked: boolean } | undefined>>
  t(key: VxsKey): string
}): SlashRow[]
export function rankSlash(rows: readonly SlashRow[], query: string): SlashRow[]
export type SlashSend =
  | { kind: "pass" }                           // send as today
  | { kind: "run"; row: SlashRow; text: string }
  | { kind: "stays"; trigger: string; why: "text" | "absent" }
export function slashSend(input: {
  text: string; mode: "normal" | "shell"; rows: readonly SlashRow[]; entries: readonly SlashEntry[]
}): SlashSend
```

- **Which rows.** An `app` entry shows only if an enabled `CommandOption` has its id, an `engine` entry only if the engine lists it, so the menu can ship early. Other enabled options with a `slash` join the end of This session, except `agent` and `workspace`.
- **Clashes.** The engine's name wins, as `workflowOpen` already does. A user's own `/plan` or `/cloud` replaces Vector's row and sits in Your commands; Vector's stays in ⌘K. `/review`, `/vectorscope` and `/init` count as Vector's only while their description equals the engine's default; otherwise they are the user's. One constant holds the three defaults; a test compares it with the engine file.
- **Your commands** keeps the engine's order. Badges: source `skill` Skill, `mcp` MCP, others Custom.
- **Ranking.** No text: catalogue order. With text: triggers starting with it, then containing it, then description words starting with it. Groups keep their order, and headings appear once. `/computer` also matches `Hands.MENTION_KEYWORDS`. Under the flag, `useFilteredList` gets these ranked rows with its own matching off.

**Composer actions.** Commands cannot reach the editor, so the composer on screen registers itself, like `registerModelPickerOpener`:

```ts
// signature/commands/composer-actions.ts
export type ComposerActions = {
  insertHands(): void                 // one pill, keeps the draft, opens setup if needed
  setPlan(): void
  openCloud(text?: string): void
  insertCommand(trigger: string): void
  shown(id: "computer" | "cloud"): boolean
}
export function registerComposerActions(actions: ComposerActions): () => void
export function composerActions(): ComposerActions | undefined // reactive, newest wins
```

`SF/commands/composer.command.ts` defines `vxs.computer`, `vxs.cloud`, `vxs.plan` and `vxs.vectorscope`, all off without a composer on screen (On-call, for example). Panes keep the commands `panels.open.<id>`; the catalogue names them and adds none.

**Typed text.** A wrapper in `prompt-input.tsx` runs `slashSend` before `handleSubmit`:

1. `/computer open Xcode and run the tests`: the draft becomes `[Hands pill] open Xcode and run the tests`, then is submitted. If `ComputerSendGate.check` finds Hands not ready, nothing is sent, the draft stays and setup opens. The person then presses Send.
2. `/computer` alone, or picked: pill, caret after it. Nothing starts.
3. `/plan add dark mode`: Plan mode on, then the rest is sent. Alone: mode only, until the chip changes it.
4. `/cloud run the slow tests`: the dialog opens with the text; the draft clears only after Start succeeds.
5. `/browser` or `/simulator` with text: the pane opens, the rest is sent.
6. `/compact` alone runs it. Today, sent with the list closed, it reaches the model as plain text. `/compact now` sends nothing, keeps the draft and says "/compact doesn’t take extra words."
7. A catalogue command left out of the menu also sends nothing: "/simulator isn’t available here."

Attachments stay in the draft unless a message is sent.

**First-run dialog.** `SF/screens/commands/hands-setup.tsx` exports `showHandsSetup(dialog, options: ComputerOnboardingOptions)`: a Signature view over the unchanged controller. `showComputerOnboarding` in `features/computer/onboarding.tsx` picks it, because Settings calls that function directly. It is a plain function, so it reads the flag with `readSignatureMirror()`, not `useSignature()`. U43B.1 builds all three steps: step 1 is this board, steps 2 and 3 are Settings-More's `hands-setup` and `hands-try`. U39A only opens it. `prefs.consentedAt` already stores the ask once.

**The other two doors to the cloud.** The host chip's menu ("Move to Cloud computer…", `where-chips.tsx`) and the session row's menu (`sidebar/menus/row.tsx`) open the same job dialog, and the row's even drops the session. Until U43C, the host menu says "Run a job on Cloud computer…" and the row's item is hidden (U43A.3).

**Overlay skin and alongside (desktop main).** Main does not know the flag, so add the channel `computer-appearance` to `Computer.IPC_CHANNELS` and an optional `appearance?(skin: "classic" | "signature"): Promise<void>` to `ComputerPlatform`. The frame sends it on mount; main keeps it in memory, `classic` by default. `glowStripPage`, `bannerPage` and `cursorPage` take an optional skin; without it their output is byte-identical.

```ts
// packages/desktop/src/main/alongside-layout.ts (pure)
export function alongsideBounds(input: {
  window: Rect; target: Rect; workArea: Rect; normal: boolean // not full screen, maximized, minimized
}): Rect | undefined
// packages/desktop/src/main/alongside.ts
export function createAlongside(deps: {
  window(): BrowserWindow | undefined          // last focused
  target(state: Computer.ComputerState): Promise<Rect | undefined> // in screen points
  workArea(target: Rect): Rect
  skin(): "classic" | "signature"
  saved: { read(): Saved | undefined; write(value: Saved | undefined): void }
}): { state(state: Computer.ComputerState): void; restore(): void; dispose(): void }
export type Saved = { windowID: string; before: Rect; docked: Rect }
```

`alongsideBounds` returns `x = workArea.x + 40`, width `min(window.width, 1180)`, same y and height. It returns nothing when the work area is under 1480 wide or the window does not cover the target on the same display. `computer-startup.ts` calls `state()` from its `controller.subscribe`. It docks once per run, on the first `working` in background mode with a target, and restores on done, stopped, handoff or quit, only if the bounds still equal `docked`. `Saved` is written before docking; `createMainWindow` uses and clears it, so neither a crash nor `electron-window-state` keeps the narrow size. The controlled app never moves.

## 5. Safety

- No command starts Hands, a cloud job or a build by itself. Hands keeps its consent, system permission, per-app ask and ask before anything irreversible. A cloud job always needs Start.
- Names and descriptions of user commands, skills and MCP prompts are untrusted: plain text, one line, 200 characters at most, never a glyph, group or note.
- Overlay pages keep their strict content policy. Stop is in every active phase; the Esc chip shows only when `escStops` is true. `computer-appearance` keeps the trusted-renderer check and accepts two literals.
- What leaves the computer: the message and the allowed apps' screens, to the chosen model; the `/cloud` job text, to Vector's cloud.

## 6. Work split

| Unit | Contents; main files | Needs | Can fake | Model, size |
|---|---|---|---|---|
| **U43A.1** Catalogue and grouped menu | `slash-catalogue.ts`, `slash-model.ts`, `SF/i18n/commands.ts`, `signature-states/Commands.ts` (`menu`); popover, `docks.css`, `slashCommands` | **Start now** | Engine list | Strong, M (350 lines) |
| **U43A.2** Behaviour and typed text | `composer-actions.ts`, `composer.command.ts`, the submit wrapper, the ⌥⌘ keys | U43A.1 | Hands, hosted answers | Strong, M (400) |
| **U43B.1** First-run dialog, three steps | `SF/screens/commands/hands-setup.tsx`, its CSS, one line in `features/computer/onboarding.tsx` | **Start now** | `createFakeComputer` | Fast, M (350) |
| **U43B.2** Running, in the chat | Signature form of `ComputerRunCard`, the pill, the Live mark | **Start now**; the mark after U07B.2 | Recorded parts | Strong, M (300) |
| **U43A.4** ⌘K rows | Glyphs through `paletteGlyph`, titles | U43A.2, U23 | Commands | Fast, S (100) |
| **U43B.3** Overlay skin | `overlay-page.ts`, `computer-overlay.ts`, the channel | **Start now** | State snapshots | Strong, M (300) |
| **U43B.4** Alongside window | `alongside-layout.ts`, `alongside.ts`, hooks in `computer-startup.ts`, `windows.ts` | U43B.3 (channel) | Windows, clock, target | Strong, M (300) |
| **U43A.3** `/cloud` | `openCloud`, Vector Local state, draft kept until Start, `onStarted`, the two other doors; the host chip once U49.2 is in | U43A.2 | `platform.hosted` | Fast, S (180) |
| **U43A.5** Specs and full gate | `commands.spec.ts`, the other states. `menu`, `firstrun` and `palette` need nothing else; `running` needs U19's card, `cloud` U49.4's bar | U43A.1 to 3, U43B.1, U43B.2 | All | Fast, M (300) |
| **U43C** Real move of a session (not in v2) | Hosted service, engine, dialog, sidebar | Owner yes; own plan | none | Strong, L |

Merge order: U43A.1, U43B.1 and U43B.2 in any order, U43A.2, U43A.3, U43A.4 after U23, U43A.5; U43B.3 and U43B.4 when there is time.

## 7. Shared files

| File | Rule |
|---|---|
| `prompt-input.tsx`, `submit.ts` | U43 goes first and waits for no pull request: it touches the "/" list and a submit wrapper, M2A the Send button and a notice. Full order in [shared.md](shared.md) 6 |
| `slash-popover.tsx`, `SF/composer/popover.tsx` | U43A only |
| `dialog-select-file.tsx` | U23's; U43A.4 makes one small change after it merges |
| `context/command.tsx` | U43A.2's key lookup, U23's own lines |
| `SF/i18n/index.ts`, `SF/styles.css` | One appended line each |
| `packages/schema/src/computer.ts` | U43B.3 adds one channel and one optional method |
| `packages/desktop/src/main/windows.ts` | U43B.4 only |
| `hosted-composer.tsx` | U43A.3 adds the optional `onStarted` now. U32 restyles later |
| `SF/composer/where-chips.tsx`, `SF/sidebar/menus/row.tsx` | U43A.3: `HostChip` reads U49.2's `runFor`; the two menu items. A second agent reviews |

## 8. Tests

- **Unit:** `slash-model.test.ts` (groups, clashes, ranking, text kinds; `/usr/bin` passes through), `composer-actions.test.ts`, `alongside-layout.test.ts`, `alongside.test.ts` (moved by hand, quit, crash), and skin cases in `overlay-page.test.ts` proving the classic pages did not change. Use `Hands.NAME` in code; `brand-guard.test.ts` rejects the written name.
- **Browser, `e2e/signature/commands.spec.ts`:** headings; `/co` then Enter; "No commands match"; a user's `/plan` winning; `/computer` with and without text, off and ready; Not now keeping the draft; `/plan x` sending in Plan mode; `/compact now` sending nothing; `/cloud` absent, then opening; `/simulator` absent without its pane. Update the row test in `composer.spec.ts`.
- **Gate:** the five states and `mode=alongside`. Mask the `/cloud` words, the host menu's item, the `/agent` and `/workspace` rows and the desktop outside the window. Skip the move dialog and moved row; say so in the status file. Render the glow, banner and pointer pages in headless Chrome.
- **Only the owner can check,** on a Mac build with the Hands helper: permissions, glow, Esc, Take over, and the window docking and returning.

## 9. Decisions

| Choice | Default and why |
|---|---|
| **`/cloud` before a real move (owner)** | `/cloud` and the host menu offer a job and open today's dialog, and the session row's "Move to Cloud computer…" is hidden: the drawn words promise a copy that does not happen |
| **When the real move comes (owner)** | After v2, as U43C with its own plan: a pushed branch plus a summary; uncommitted work stays behind |
| "Don’t ask again" | Left out: each job uses plan hours |
| Catalogue beside `defineCommand` | Moving the existing session commands would touch the old shell |
| Your commands above This session | They would sit below 14 rows |
| `/init` | Kept: it works today |
| Extra words after `/undo` and similar | Keep the draft: running it would lose words |
| Alongside docking | On, as drawn |

## 10. If time runs short

Ship U43A.1 to U43A.3 and U43B.1: the whole menu, `/computer`, `/plan`, `/cloud` and the first ask work. Drop U43B.4 first (the window simply stays), then U43B.3 (today's overlay is complete and safe), then U43A.4's glyphs, then U43B.2 (today's card is true, only plainer). `/simulator` appears by itself when U46A merges.
