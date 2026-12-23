# Cloud computer pane (U49)

Board `canvas/Codium.dc.html`, `view=watch` and `view=control`; spec `specs/5-app-map.md` section 3.5 and decision D11; plan row U49. Panes and file order: [shared.md](shared.md). U32 owns the board's other views. Behind `shell.signature`; shows only when the plan includes a cloud computer. A path that is not on `redesign` yet is NEW.

- **Claim** U49, or one step (section 6). It waits for nothing, U32 included.
- **By Dec 28:** U49.2, U49.4, then U49.1, U49.3, U49.5. If late, keep the first two and hide the pane.
- **Board lines** in `canvas/Codium.dc.html`: bar 467 to 482, pane 552 to 631, toast 681, words 1080 to 1088.
- **Check:** `bun e2e/tools/signature-run.ts Codium --state view=watch --region 865,87,655,813 --url ... --out ...` (264 px sidebar).

## 1. What the person sees and does

When a chat has work running on the cloud computer, a **Cloud computer** pane can open beside it. The pane shows that computer's screen, live. A bar says Vector is using it. **Take over** gives the person the mouse and keyboard; Vector waits. **Give back** returns them. **Stop** ends the run. **Files** downloads what the computer holds. A small bar above the message box offers the same actions.

## 2. What exists today

Paths are under `packages/app/src` unless they start with `packages/`.

| What | Where | Use |
|---|---|---|
| Status and requests | `features/cloud/hosted/hosted-composer.tsx`: `useHostedComputer(sessionID)`, type `HostedComputer` | One shared reader: every 15 s while a run is live, 60 s otherwise |
| Today's bar and dialogs | same file: `HostedBar`, `HostedRunButton`, `DialogRunOnCloudComputer`, `DialogHostedJobs` | The bar is restyled by a switch inside this file |
| Shapes and words | `features/cloud/hosted/hosted-model.ts`: `HostedSession`, `HostedStatus`, `sessionControls`, `stateLabel`, `takeoverLine`, `handoffLine`, `reasonLine`, `hostedErrorText`, `isLive`, `SIZE_LABELS`, `USING_LINE`, `CONTROL_LINE` | Reused |
| Request kinds and link checks | `features/cloud/hosted/hosted-requests.ts`: `HostedRequest`, `hostedRoute`, `viewerLinkAllowed`, `viewerOrigin` | Reused |
| Renderer platform | `context/platform.tsx`: `HostedPlatform` (`request`, `liveView`, `files`, `open`) | Gains an optional `pane` |
| Desktop client | `packages/desktop/src/main/hosted-client.ts`: `createHostedClient`, `LiveViewTarget`, `liveViewTarget`, `liveViewStep`, `liveViewPartition`, `liveViewWindowOptions` | Holds the account token; asks for the viewer link |
| Today's window | `packages/desktop/src/main/hosted-window.ts`: `openLiveViewWindow`, `liveViewRequests` | Kept as the fallback. Its protections are copied exactly |
| IPC | `packages/desktop/src/main/ipc.ts` (`hosted-request`, `hosted-live-view`, `hosted-files`, `hosted-open`); `packages/desktop/src/preload/index.ts` and `types.ts` (`HostedAPI`) | New channels sit beside these |
| Network guard | `packages/desktop/src/main/egress-filter.ts`: `egressFilter.register(session, step, { kind: "cloud-computer" })` | Vector Local blocks through it |
| Placing a native view | `pages/session/preview-panel.tsx` (`syncBrowserBounds`), `packages/desktop/src/main/browser-agent.ts` (`scaledBounds`, not exported) | Pattern to follow |
| Viewer page | `packages/hosted-computer/image/viewer.html`, `viewer.js` | Runs on the cloud computer. Needs no change |
| Pane registry | `signature/registry/panels.ts`: `definePanel`; `signature/session/panel-host.tsx` | One new file adds the chip and menu row |

Three facts decide the design:

1. **The viewer refuses to be framed by the app** (its `frame-ancestors` rule), so the pane must be an Electron `WebContentsView`, not an iframe.
2. **A viewer link works once and for five minutes**, and the page never reconnects. Every reconnect needs a new link.
3. **A run has no link to a chat.** `start` sends a prompt, a size and a time limit: no project, no chat id. The app must remember which chat started which run.

## 3. States

| State | Tweak | Data | Supplied by |
|---|---|---|---|
| Vector drives | `view=watch` | Linked run is `running` | Hosted status; screen from the native view |
| Person drives | `view=control` | Linked run is `takeover` | Same, with a control link |
| Stopped | after Stop | Linked run is `ended`, or gone from a successful status read | Status and the saved link |

Words on the board, kept: toolbar "Cloud computer", "Working · 4m" / "You have control · 4m" / "Ended · 4m", size "Standard", Files. Bar "Vector is using its cloud computer · …" with Take over and Stop; or "You have control of the cloud computer · Vector waits until you give it back" with Give back and Stop. Under the screen "3% of this month’s cloud computer hours used". Stopped: "The cloud computer stopped" / "You stopped it.", and the toast "Vector is saving the computer’s disk and stopping it." right after Stop.

**Where data is missing, stay honest:**
- The board names the current step ("Running the packaging dry run"). The service sends none. Show the run's `title` there; if it has none, end the line after "cloud computer".
- The board draws a ghost cursor. The service sends no pointer position. Do not draw one.
- `hoursUsed` is a share of the month. Show it only when present.
- Control is time-limited: the server ends it after at most 30 minutes. In control, replace the text under the screen with `takeoverLine(session)`.

| Not drawn | Behaviour and copy |
|---|---|
| `starting` | Plain dark screen: "Starting the computer" |
| Connecting | "Connecting…" |
| Connection lost | Three quiet retries, then "The live view closed. The computer is still working." and **Try again** |
| Offline | Status read fails: "Vector could not reach vectordev.ai. Check your connection and try again." and Try again |
| `wrapping` / `stopping` | "Saving its work before it stops" / "Stopping"; Take over hidden (`sessionControls`) |
| Vector needs the person | Bar text is `handoffLine(session.handoff)` with Take over as the primary button |
| Ended for another reason | "The cloud computer stopped" and `reasonLine` |
| Signed out | "Sign in to Vector to use your cloud computer." |
| Plan without it, or web build | No pane, menu row or bar |
| Vector Local on | "Vector Local keeps the cloud computer off on this computer. Allow it in Settings → Vector Local." |
| Guest in a shared session | Nothing: the link is saved only on the computer that started the run |
| Remote engine, any operating system | Works. The run belongs to the account, not the engine; the link key includes the server |
| Window under 768 px | No side panel exists. Watch and Take over open today's separate window |
| Dialog, menu or tour over the pane | Native view hidden; plain screen fill behind |

## 4. Architecture

```
pane (renderer) ── id, mode, bounds ──> main ── account token ──> vectordev.ai
                                          └── viewer link ──> WebContentsView ──> the computer
```

The renderer never receives the link, the address or a token.

```ts
// packages/desktop/src/main/hosted-pane.ts (main)
export type PaneBounds = { x: number; y: number; width: number; height: number }
export type PanePhase = "connecting" | "live" | "handed-back" | "ended" | "expired" | "lost"
export type HostedPaneState = { id: string; mode: "view" | "control"; phase: PanePhase }
/** Only the viewer page's own fixed sentences count; any other text is "lost". */
export function panePhase(status: string): PanePhase
export function createHostedPanes(deps: {
  create(target: LiveViewTarget): WebContentsView
  register(view: WebContentsView, origin: string): () => void
  changed(owner: WebContents, state: HostedPaneState): void
}): {
  open(owner: BrowserWindow, target: LiveViewTarget, bounds: PaneBounds): void
  place(owner: BrowserWindow, input: { id: string; bounds: PaneBounds; visible: boolean }): void
  close(owner: BrowserWindow, id: string): void
  closeAll(owner: BrowserWindow): void
}

// hosted-client.ts: liveView's link request moves into a helper both use
paneView(input: unknown, open: (target: LiveViewTarget) => void): Promise<HostedActionResult>

// context/platform.tsx, optional so older shells use the window
pane?: {
  open(input: { id: string; mode: "view" | "control"; bounds: PaneBounds }): Promise<HostedActionResultLike>
  place(input: { id: string; bounds: PaneBounds; visible: boolean }): void
  close(id: string): void
  onChange(listener: (state: HostedPaneState) => void): () => void
}

// features/cloud/hosted/hosted-link.ts (renderer)
export type HostedLink = { run: string; server: string; session: string; startedAt: number }
export function linkHostedRun(link: HostedLink): void
export function runFor(server: string | undefined, session: string | undefined): string | undefined

// features/cloud/hosted/hosted-pane-model.ts (renderer, pure)
export type PaneView =
  | { kind: "screen"; mode: "view" | "control" }
  | { kind: "message"; title: string; detail?: string; retry?: boolean }
export function paneContent(input: { session?: HostedSession; phase?: PanePhase; error?: string; tries: number }): PaneView
export function retryDelay(tries: number): number | undefined // 1 s, 2 s, 5 s, then none
export function covered(frame: DOMRect, layers: readonly DOMRect[]): boolean
export function hoursUsedLine(status: HostedStatus | undefined): string | undefined
```

`HostedActionResultLike` is the union `liveView` already returns in `platform.tsx`; name it there once.

**IPC.** `hosted-pane-open` (invoke), `hosted-pane-place` and `hosted-pane-close` (send), `hosted-pane-changed` (event). Main accepts them only from an app window's own top frame, as `handle()` does, checks the run id and that all bounds are finite, scales by the zoom factor, and clips to the window.

**The view.** One per window and run. Web preferences are those of `liveViewWindowOptions`: no preload, sandbox, own in-memory partition. Use the partition `<liveViewPartition(id)>-pane-<window id>`, so the pane, the separate window and a second app window on the same chat never clear or re-register each other's session. Permissions, pop-ups, downloads and navigation are refused exactly as in `hosted-window.ts`; move that hardening into one shared function there and call it from both. On `dom-ready`, `insertCSS` hides the viewer's header, padding and border, so only the screen shows. Call `setBorderRadius(8)`.

**Knowing the phase.** Main reads the text of `#status` in an isolated world every 2 seconds while the view is visible, and passes it through `panePhase`. Also map `did-fail-load` and `render-process-gone` to `lost`.

**Fitting.** The screen is 1280x800. The pane draws a frame in that shape inside padding 16 28 40, with the outline (solid while watching, dashed in control), and measures it with a `ResizeObserver`, window resize and side-panel drags. It sends bounds at most once a frame.

**Covering.** A native view paints over everything in the page. Hide it when any of these is true: `dialog.active`; `openSignatureOverlays().length > 0`; a menu, popover or tooltip in `document.body` overlaps the frame (watch `body` with a `MutationObserver` and test with `covered`); another pane is active; the page is hidden. Show it again on the next frame after all clear.

**Focus and keys.** Watching: the view must not hold focus. If it gets focus, main returns it to the app. In control: clicking the screen focuses it and every key, Escape included, goes to the cloud computer, except the side panel's shortcut (digit 0 in [shared.md](shared.md) 3), which main catches in `before-input-event` to return focus to Give back. Compare `input.code === "Digit0"`, never `input.key`: Option changes the character. Escape in the app never stops a run while the person has control.

**Take over.** Send `takeover`; only when it is accepted, open the pane with `mode: "control"`. If the view then fails to open, still show Give back. **Give back:** send `release`, refresh the status, reopen in `view`. When the phase is `handed-back`, or the status says `running` again, do the same without being asked. **Stop** in the pane acts at once, as drawn, and stops the run. In the bar above the message box it is two steps, Stop then "Stop now", as today.

**Joining `/cloud`.** U43 owns the command (`commands.md`), which opens `DialogRunOnCloudComputer`. When Start succeeds, that dialog calls `linkHostedRun` with the id from `decodeSessionAnswer`; U43A.3's `onStarted` prop then calls `openPanel(ctx, "cloud-computer")`. A run started elsewhere has no link: its bar still shows in every chat, as today, so nothing runs unseen, and Watch opens the separate window.

**Pane file.** `signature/panels/cloud-computer.panel.tsx`: id `cloud-computer`, order 60, no shortcut, `canOpen` when the chat has a linked live run. An open tab stays after the run ends, to show the stopped state.

**Bar.** Inside `hosted-composer.tsx`, `HostedBar` renders `SignatureHostedBar` when `useSignature()()` is true; `prompt-input.tsx` needs no edit. **Watch** is a toggle: pressed while the pane shows ("Hide the cloud computer"), and a second press closes the side panel. Otherwise its tooltip is "Watch the cloud computer beside the chat". While the person has control it reads "Open control", "Show the cloud computer beside the chat, with control". Under the bar, today's link "Done by Morning: jobs and reports" stays and opens the jobs dialog, U32's once merged. Above it, while the chat itself is idle, one quiet line: "4m · Codium · Using the cloud computer".

**Saved data and restart.** Links are stored in `Persist.global("hosted.links")`, at most 50, removed 30 days after they start. After a restart the run keeps going; the pane tab returns, the status is read, and a fresh link is requested. Closing or reloading the window closes its views and clears their storage; the run and any take-over continue.

## 5. Safety

- **Starting** always follows a yes in the dialog: it uses plan hours.
- **Take over, Give back and Stop** happen only on a click. A page, a message or the model cannot trigger them.
- **The screen is untrusted.** It cannot reach Vector’s code, files, clipboard or permissions, only its own address.
- **Leaves this computer:** in control, clicks and keys typed on that screen; at start, the prompt. Do not log keys, links or titles.
- **Passwords:** the person may type them on the cloud screen during control. Vector never fills them in.
- Limits are the server's (hours, sizes, control time). Show refusals through `hostedErrorText`.

## 6. Work split

| Unit | Work and files | Depends on | Fake until then | Model, size |
|---|---|---|---|---|
| U49.1 | Desktop: `hosted-pane.ts` with test, shared hardening in `hosted-window.ts`, `paneView` in `hosted-client.ts`, channels in `ipc.ts`, preload, `HostedPlatform.pane` | nothing | nothing | Strong, L (about 400 lines) |
| U49.2 | Renderer logic: `hosted-link.ts`, `hosted-pane-model.ts`, tests; the call in `DialogRunOnCloudComputer` | nothing | nothing | Fast, S (about 220 lines) |
| U49.3 | Pane: `signature/panels/cloud-computer.panel.tsx`, `signature/screens/cloud-computer/{pane.tsx,native-frame.ts,cloud.css}`, `signature/i18n/cloud.ts` | U49.1 types, U49.2 | A fake `platform.hosted.pane` that paints a still picture | Strong, L (about 400 lines) |
| U49.4 | Bar: `features/cloud/hosted/signature-hosted-bar.tsx`, the switch in `HostedBar` | U49.2 | Fixed `HostedSession` values | Fast, S (about 220 lines) |
| U49.5 | Board states, scenario `cloud`, browser spec | U49.3, U49.4 | nothing | Fast, S (about 250 lines) |

U49.1, U49.2 and U49.4 start now against the merged frame. U49.4 creates `signature-states/Codium.ts` unless U32 already has.

## 7. Shared files and order

| File | Order |
|---|---|
| `packages/desktop/src/main/ipc.ts`, `preload/index.ts`, `preload/types.ts` | Append beside the hosted lines, one merge at a time ([shared.md](shared.md) 6) |
| `context/platform.tsx` | Additive; one optional field |
| `features/cloud/hosted/hosted-composer.tsx` | U49.2 (one call), U49.4 (one switch) and U43A.3 (`onStarted`) go in now; U32 restyles afterwards |
| `signature/i18n/index.ts`, `signature/styles.css` | One appended line each |
| `signature/registry/panels.ts`, `signature/session/panel-host.tsx` | The strip chip shows an orbit while working. U07C adds it as `badge`'s `orbit` |
| `signature/composer/where-chips.tsx` | `HostChip` shows the cloud glyph and "Cloud computer" when the chat has a linked live run; U43A.3 owns the edit and calls `runFor` |

## 8. Tests

- **Unit:** `hosted-pane.test.ts` (fake views: hostile sender, other origin, bad bounds, zoom, window closed, each viewer sentence and an invented one); extend `hosted-client.test.ts` (no link or token in any result); `hosted-pane-model.test.ts` (every row of section 3); `hosted-link.test.ts` (limits, two servers with the same session id).
- **Browser spec** `packages/app/e2e/signature/cloud-computer.spec.ts`, with a fake `platform.hosted`: watch, take over refused and accepted, give back, control ending by itself, stop, three failed connections then Try again, view hidden under a menu, dialog and tour, Watch pressed and unpressed, two app windows on one chat, 700 px window uses the separate window.
- **Gate:** `e2e/tools/signature-states/Codium.ts` (shared with U32; one file, separate tweak entries). Mask the picture inside the screen, the transcript's sample rows, and the bar's step text.
- **Owner only:** a real run with a real account: watch, take over, type, give back, stop, files; a second monitor; sleep and wake.

## 9. Decisions

| Choice | Default and why |
|---|---|
| Embedding | Native view in main. The renderer never gets the link, unlike the plan row's first idea |
| Take over and Stop in the toolbar (spec) or bar (board) | The board: bar only |
| Transcript rows "Cloud computer · Started" | Not drawn. No such event reaches the chat, and a made-up row would be saved nowhere |
| Several live runs | A chat's pane shows its newest linked run |
| **Owner: control ends after 30 minutes** | Default: accept the server's limit and say so. The board says control never returns on a timer; changing that is server work |
| **Owner: what `/cloud` promises** | The spec's dialog says the project is copied and the session moves. Neither happens today. Default, shared with `commands.md`: call it a job, and open today's dialog |

## 10. If time runs short

Ship U49.2 and U49.4, with Watch and Take over opening today's separate window. The bar then matches the board. Hide the pane's menu row until U49.1 and U49.3 both land. Never pass a still picture off as live.
