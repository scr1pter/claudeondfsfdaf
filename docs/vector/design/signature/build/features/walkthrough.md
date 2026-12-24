# Walkthrough (U48)

Board `canvas/Walkthrough.dc.html`; spec `specs/4-places.md` section 4; plan row U48. File order: [shared.md](shared.md). Everything here is behind `shell.signature`. With the flag off, today's spotlight tour stays exactly as it is. A path that is not on `redesign` yet is NEW.

- **Claim** U48. It waits for nothing.
- **By Dec 28:** all three steps. Drop the automatic start first.
- **Board lines:** cards 505 to 521; geometry table 815 to 826.
- **Check:** `bun e2e/tools/signature-run.ts Walkthrough --state step=1 --url ... --out ...` (whole window).

## 1. What the person sees and does

After Vector finishes its first reply in a session, the window dims and a small welcome card asks to show four places. Start walks through four stops: the message box, the sidebar, the header tools, and Search. Each stop lights one place through a hole in the dimmed layer and explains it in one or two short sentences. Next, Back and four dots move between stops. Escape skips. It takes about 30 seconds, and it does not come back by itself after Done or Skip. Help › Take the tour replays it.

The tour only points. It never opens a panel, runs anything or sends anything.

## 2. What exists today

Paths are under `packages/app/src` unless they start with `packages/`.

| What | Where | Use |
|---|---|---|
| Overlay registry | `signature/registry/overlays.ts`: `defineOverlay`, `OverlayProps`; `signature/registry/load.glob.ts` loads `signature/overlays/*.overlay.tsx` | Adding the file registers the overlay. The folder does not exist yet |
| Overlay stack | `signature/frame/overlays.tsx`: `openSignatureOverlay`, `closeSignatureOverlay`, `openSignatureOverlays`, `SignatureOverlays` | Drawn inside the frame, not in a portal |
| Frame context | `signature/frame/frame-context.ts`: `useFrameContext()`; type `FrameContext` in `signature/registry/context.ts` | `ctx.overlays.open`, `ctx.sidebar`, `ctx.platform.os`, `ctx.t` |
| Sidebar state | `signature/frame/stores.tsx`: `useShellSidebar()` | `mode()`, `column()`, `setMode()`. `setMode` is saved to disk |
| Commands | `signature/registry/commands.ts`: `defineCommand`; files in `signature/commands/` | The ⌘K row |
| Key suspension | `context/command.tsx`: `useCommand().keybinds(false)` and `keybinds(true)` (counted), `suspended()` | Stops app shortcuts during the tour |
| Saved progress | `features/onboarding/onboarding-progress.ts`: `readOnboardingFlags`, `setOnboardingFlag`, `successfulActivationFromSession`, `OnboardingFlags` (localStorage key `vector.onboarding.v1`) | Gains one flag, `tour-signature` |
| Rectangle helpers | `features/onboarding/spotlight-geometry.ts`: `SpotRect`, `padRect`, `rectsDiffer` | Reused. `placeCard` is not: its gap and clamping differ from the board |
| Old tour | `features/onboarding/spotlight-tour.tsx`: `SpotlightTour`; steps in `spotlight-steps.ts` | Not drawn under the flag (`pages/layout-new.tsx`). Do not edit; U55 removes it |
| Help row | `signature/sidebar/footer/help-menu.tsx` | Already says "Take the tour", but calls `ctx.bridge.open.tour()`, which opens the old, undrawn tour |
| Session facts | `components/session/use-session-header-state.ts`: `useSessionHeaderState()` returns `session`, `working` and others | Tells when a reply settles |
| Buttons | `packages/ui/src/signature/recipes/button`: `VxsButton` | Skip, Start, Back, Next |
| Native browser views | `window.api.runBrowserAgent({ contextId: "modal", command: "setVisible", visible })`, as `pages/layout-new.tsx` calls it for dialogs | A native view paints over the page, so it would cover the tour |

**There are no `tour-composer`, `tour-sidebar`, `tour-header` or `tour-search` attributes today.** U48.2 finds the first three from markers that exist. U07B.2 adds `tour-search`; until it merges, use the Search row in `[data-vxs-part="sidebar-verbs"]`.

## 3. States

| State | Tweak | Appears when | Supplied by |
|---|---|---|---|
| Welcome | `step=welcome` | The overlay opens with no `step` | Overlay store |
| Stop 1, message box | `step=1` | Start, or its dot | `[data-vxs-prompt]`: the union of the box `[data-vxs-composer="box"]` and the chip row under it |
| Stop 2, sidebar | `step=2` | Next | Union of `[data-vxs-part="live"]` and `[data-vxs-part="sidebar-scroller"]`; the second alone when Live is absent |
| Stop 3, header | `step=3` | Next | Union of the visible `[data-vxs-header] [data-vxs-tool]` elements and the Tasks button. Only when the Changes button is visible: New session keeps Terminal alone, and lighting it while talking about Changes would be wrong |
| Stop 4, Search | `step=4` | Next | `[data-tour="tour-search"]` |
| Replay | `step=replay` | Help menu open, no overlay | `help-menu.tsx`, already built |

| Not drawn | Behaviour |
|---|---|
| Sidebar hidden or a rail | The tour shows the expanded sidebar when Start is pressed and puts the old mode back at the end, by any exit |
| Target missing (New session has no Tasks or Changes; Home has no message box) | The stop stays, with the same words. The card is centred on the stage and there is no hole. Dots still say 4 |
| Target partly off screen | The hole is cut at 2 px inside the window edge (the board's x=2) |
| Window under 768 px wide, or under 480 px tall | Does not start by itself. Replay works; a card that cannot fit beside its hole is centred at the bottom, without an arrow |
| No project, no session | Never starts by itself. Replay works with centred cards |
| A dialog, another overlay, or a permission or question waiting | Does not start by itself; it waits for the next finished reply |
| First reply failed or was stopped | Not a finished reply; waits |
| Subagent session | Never starts there |
| Signed out, offline, Vector Local on, remote engine, any operating system | No difference: the tour uses no network or account |
| Guest in a shared session | Same as anyone: it explains the person's own window |
| Saved flags unreadable or storage full | Shows at most once per run of the app (an in-memory flag as well) |
| Reduced motion | The hole and card jump |
| Web build | Same; Ctrl+K wherever the system is not macOS |

## 4. Architecture

All of it runs in the renderer. No engine, main-process or network code.

```ts
// signature/screens/walkthrough/stops.ts
export type StopId = "welcome" | 1 | 2 | 3 | 4
export type Stop = {
  id: Exclude<StopId, "welcome">
  title: VxsKey
  body: VxsKey
  side: "above" | "right" | "below"
  align: "center" | "start" | "end"
}
export const STOPS: readonly Stop[]
export function nextStop(id: StopId): StopId | "done"
export function previousStop(id: StopId): StopId // stop 1 stays on stop 1

// signature/screens/walkthrough/targets.ts
export type Target = { rect: SpotRect; radius: number }
/** Unions the visible parts. Undefined when nothing is connected, sized and inside the window. */
export function findTarget(id: Stop["id"], root?: ParentNode): Target | undefined

// signature/screens/walkthrough/geometry.ts (pure)
export type Size = { width: number; height: number }
export type Placement = {
  card: { left: number; top: number }
  arrow?: { side: "top" | "bottom" | "left"; offset: number }
}
export function holeFor(target: Target, viewport: Size): Target // 6 px out, radius + 4, clamped to 2 px
export function placeCoach(input: {
  hole?: SpotRect; card: Size; stage: SpotRect; viewport: Size; side: Stop["side"]; align: Stop["align"]
}): Placement

// signature/screens/walkthrough/auto-start.tsx
export function shouldStart(input: {
  wasWorking: boolean; working: boolean; succeeded: boolean; seen: boolean; child: boolean
  busy: boolean; draft: boolean; visible: boolean; viewport: Size
}): boolean
export function WalkthroughAutoStart(): null

// signature/overlays/walkthrough.overlay.tsx
export default defineOverlay({ id: "walkthrough", component: Walkthrough })
type WalkthroughProps = OverlayProps<{ step?: StopId; source?: "auto" | "replay" }>
```

**Opening.** `ctx.overlays.open("walkthrough", { source })`. On mount the overlay: remembers `document.activeElement` and the sidebar mode; calls `command.keybinds(false)`; sends `setVisible: false` for native browser views; and focuses Start. The matching `onCleanup` reverses each one, so every exit restores the window.

**Sidebar restore.** `setMode` also saves `collapsed`. Restore the exact earlier mode. Also write `{ mode }` to `localStorage` key `vector.walkthrough.sidebar` before changing it. `feeds/walkthrough.feed.ts` restores and clears that entry when a window starts, in case one was reloaded, closed or quit mid-tour.

**Following the target.** While a stop shows, a `requestAnimationFrame` loop calls `findTarget`, compares with `rectsDiffer`, and updates only on change. Expanding the sidebar moves the stage, so measure stop 1 after two frames.

**Drawing.** One fixed SVG over the window: a mask with a rounded hole, scrim `rgba(10,9,13,0.55)`, and a 1.5 px `rgba(182,159,247,0.80)` ring. Under it, a transparent full-window blocker takes every click and wheel event; clicking it does nothing. The board's layers 70 (scrim), 71 (ring) and 72 (card) are 220 to 222 in the app: today's Editor, sheets and Getting started lie as high as 210. The card is 280 wide, 12 px from the hole, with a 10 px arrow kept 20 px from its corners. Copy exact sizes and tokens from spec section 4. Hole and card move together over 280 ms `cubic-bezier(0.22,1,0.36,1)`.

**Board geometry for the unit test**, at 1520x900 and the old 264 px sidebar. Keep these as fixed inputs of the pure functions, add one case at 383 px, and let the gate read positions from the board, which is being redrawn at 383:

| Stop | Hole x, y, w, h, r | Card | Arrow |
|---|---|---|---|
| 1 | 526, 796, 732, 94, 18 | left 752, bottom 116 | bottom edge, 135 |
| 2 | 2, 232, 260, 624, 14 | left 274, top 469 | left edge, 69 |
| 3 | 1201, 4, 313, 36, 10 | right 6, top 52 | top edge, 118 |
| 4 | 2, 72, 260, 40, 11 | left 274, top 18 | left edge, 69 |

**Keyboard.** One capture-phase `keydown` listener on `window`: → next; ← back; Enter next, unless a button other than Next or Start has focus, which then acts normally; Escape skip; Tab and Shift+Tab cycle inside the card. Any other key is stopped, except ones that belong to the system (⌘Q, ⌘H, ⌘M, Alt+F4 and screen-reader keys must pass: do not call `preventDefault` when Ctrl and Alt are both held, or for those four).

**Screen readers.** The card is `role="dialog"`, `aria-modal="true"`, label "Tour, welcome" or "Tour, step 2 of 4", described by its sentence. After each move, focus goes to Next, so the new label is read. The dots are a group named "Tour steps"; each is a button "Go to step N", with `aria-current="step"` on the current one. The SVG is `aria-hidden`. Focus returns to the earlier element at the end, or to the message box if that element is gone.

**When it starts.** `WalkthroughAutoStart` is mounted by `SignatureHeader` when `kind === "session"`, where session contexts are available. It watches the open session go from working to not working, runs `successfulActivationFromSession` on its messages, waits 600 ms, and checks `shouldStart`. `draft` is true while the message box has text, so the tour never takes the keyboard from someone typing. Do not listen for the `taskCompleted` flag: `setOnboardingFlag` sends no event when the flag is already set, so people who already use Vector would never see the tour.

**Saving.** Done and Skip call `setOnboardingFlag("tour-signature")`. Closing the app mid-tour saves nothing, so it is offered again after the next finished reply. Replay does not change the flag.

## 5. Safety

No permission is asked. Nothing leaves the computer. The tour reads element positions only and never shows session text. The blocker stops clicks on what lies beneath, so a person cannot approve or send something by accident. If a permission or question arrives during the tour, the tour closes as if skipped, but without saving the flag: the ask must be visible and answerable.

## 6. Work split

| Unit | Work and files | Depends on | Fake until then | Model, size |
|---|---|---|---|---|
| U48.1 | `signature/screens/walkthrough/{stops,targets,geometry}.ts` with tests; `signature/i18n/walkthrough.ts` and its line in `i18n/index.ts` | nothing | nothing | Fast, S (about 220 lines) |
| U48.2 | `signature/overlays/walkthrough.overlay.tsx`, `signature/screens/walkthrough/walkthrough.css` and its line in `signature/styles.css`; `signature-states/Walkthrough.ts` | U48.1 signatures | Fixed rectangles from the table above | Strong, M (about 380 lines) |
| U48.3 | `signature/screens/walkthrough/auto-start.tsx` with a test; one line in `signature/header/index.tsx`; the flag in `onboarding-progress.ts`; `signature/commands/walkthrough.command.ts`; the Help row; board states and browser spec | U48.2's overlay id | A blank overlay with the same id | Fast, M (about 300 lines) |

U48.1 and U48.2 start now, U48.3 on a blank overlay. The first commit of U48.1 is its types.

Copy (`vxs.walkthrough.*`), exactly as the board except the word "repositories" in stop 2 (the owner's rule). The ⌘K row and the Help row both say "Take the tour".
- Welcome: "A quick tour of Vector" / "Four places you’ll use most. It takes 30 seconds." / "Replay it any time from Help." / Skip / Start.
- 1: "Ask for anything" / "Type what you want and press Enter. By default, Vector asks before changing files." Until Manual asked, the app said "Choose Plan to see the steps first." instead ([status](../status/manual.md)).
- 2: "Your work lives here" / "Sessions sit under their repositories. Live shows what’s running and what needs you."
- 3: "See what Vector did" / "Changes lists edited files. The panel button opens the plan, browser and more."
- 4: "Find anything" / "Press ⌘K to search sessions, files and settings. Type / in the chat for commands." ("Ctrl+K" on Windows and Linux.)

## 7. Shared files and order

| File | Edit | Order |
|---|---|---|
| `signature/i18n/index.ts`, `signature/styles.css` | One appended line each | Any time; keep both sides in a merge |
| `signature/header/index.tsx` | One mounted component | Any time; a second agent reviews |
| `signature/sidebar/footer/help-menu.tsx` | The row calls `ctx.overlays.open("walkthrough", { source: "replay" })` | Any time; one `onSelect` line. U36 edits other rows |
| `features/onboarding/onboarding-progress.ts` | One optional key, `"tour-signature"?: boolean` | U36 also reads it; the key is additive |

Do not edit `pages/layout-new.tsx` (U07, then U55). More › Getting started opens today's Getting started panel, whose own replay link still calls the old tour. U36 owns that panel and should call the same overlay.

## 8. Tests

- **Unit:** `geometry.test.ts` (the four board rows, clamping, no hole, too small to fit), `stops.test.ts` (order, ends), `auto-start.test.ts` (every false reason in `shouldStart`; an existing user with `taskCompleted` already set).
- **Browser spec** `packages/app/e2e/signature/walkthrough.spec.ts`: starts after a faked reply settles and not on load; Skip and Done both keep it away after a reload; Tab stays inside; Escape restores focus and a hidden sidebar; ⌘N does nothing meanwhile; a permission request closes it; replay from Help on New session shows centred cards; exactly one hide and one show call reach a fake `window.api.runBrowserAgent`.
- **Gate:** `e2e/tools/signature-states/Walkthrough.ts`, scenario `base` with `Chat`'s session, one entry per tweak. Reach a stop with `click` actions from the replay row. Compare the whole window; mask only what Chat's own states mask. For `replay`, the Help menu is in a portal, so check its copy in the spec.
- **Owner only:** VoiceOver reads each step; the real browser pane disappears and returns.

## 9. Decisions

| Choice | Default and why |
|---|---|
| A stop whose target is missing | Keep it, centred. Skipping would make "step 2 of 4" untrue |
| Rail counts as hidden | Yes. Stops 2 and 4 describe the expanded sidebar |
| Starting while someone types | Wait. Taking the keyboard mid-sentence is worse than a late tour |
| Click on the dimmed area | Nothing. The board draws no such exit, and an accidental click would end the tour for good |
| Where the start check lives | Session header, not the frame, because session data is not available in the frame |
| **Owner: "By default, Vector asks before changing files"** | Not shipped. With default settings the engine allows edits and most commands, and asks only for things like web fetches and files outside the project. Default: the true sentence above. The other choice is to make Manual really ask before edits and commands, an engine change with its own unit. The mode menu's "Ask before editing files or running commands" has the same problem today. **Decided on 23 December: Manual asks**, see [status](../status/manual.md) |

## 10. If time runs short

Ship U48.1, U48.2 and the Help row. Leave out the automatic start (part of U48.3) before anything drawn: replay from Help is then the only way in. The moving transition can also become a jump. Do not ship a tour that opens the old steps under the new design.
