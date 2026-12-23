# U46: iOS Simulator pane

Board `canvas/Simulator.dc.html` (pane 531-836, data 838-1253). Spec `specs/4-places.md` 1.4, 3, 6.4. `app/`, `desktop/`, `engine/`, `session-ui/`, `schema/`, `core/` mean `packages/<name>/`.

**Read first:** the planning Mac has no Xcode, `simctl` or `xcodebuild`, so nothing here was run. Claims marked (P) must be proved by U46A on a macOS CI runner.

## 1. What the person sees and does

They open the pane from Panels, ⌥⌘5, ⌘K or `/simulator`, pick a device and app, press Build and run, then tap, drag and type on the picture. The toolbar rotates, goes Home and adds a screenshot to the chat; a drawer shows logs. Vector asks once before it uses the simulator, then the pane shows each step. Touching the picture takes control back.

## 2. What exists today

Only strings exist for this feature. Reuse:

| Need | Exists |
|---|---|
| Pane, glyph (may be a reactive function), shortcut | `definePanel` in `app/src/signature/registry/panels.ts`; example `panels/preview.panel.tsx` |
| Opening a pane | `pick` in `signature/header/panels-button.tsx` (`useSessionLayout`) |
| Commands | `defineCommand` in `signature/registry/commands.ts` |
| Icons `device-phone`, `rotate`, `home-button`, `camera` | `ui/src/signature/icons.ts` |
| Permission dock, and the region that picks it (only `bash` today) | `SignatureCommandDock` in `signature/composer/docks.tsx`; `SessionComposerRegion` in `app/src/pages/session/composer/session-composer-region.tsx` |
| Work line's `computer` text | `SessionWorkingStatus`, same folder |
| Preload accessor a test can fake | `browserAgentApi` in `app/src/features/browser-agent/types.ts` |
| Composer attachments | `usePrompt`, `ImageAttachmentPart` in `app/src/context/prompt.tsx` |
| Stop; local-engine test | `stopSession` in `app/src/features/background-tasks/stop-helpers.ts`; `ServerConnection.builtin` in `app/src/context/server.tsx` |
| Bridge with cancellation; start and stop | `startBrowserBridge`, `callerGone` in `desktop/src/main/browser-bridge.ts`; `desktop/src/main/index.ts` (about 433; `stopSidecars`) |
| Window check; clean child environment | `assertTrustedRenderer` in `desktop/src/main/ipc-security.ts`; `untrustedChildEnvironment` in `core/src/child-environment.ts` |
| Tool and client to imitate | `BrowserTool` in `engine/src/tool/browser.ts`; `BrowserBridge.command` in `browser-bridge.ts`; list in `registry.ts` (about 442) |
| Fence, Local policy, guest check | `WebFence.fenceScreen` in `core/src/research/fence.ts`; `Egress.policy` in `core/src/local-mode/egress.ts`; `FreeModelGuests` in `core/src/free-model-guests.ts` |
| Row grouping | `groupParts` in `session-ui/src/components/message-part-group.ts`; `ToolRegistry` in `message-part.tsx` |
| Board scenario | `withSimulator` in `app/e2e/tools/signature-scenarios/simulator.ts` |

## 3. States

Main is the desktop process; its `Snapshot` (4.3) feeds the pane. Rows and docks come from engine parts and asks.

| Tweak | Appears when | From |
|---|---|---|
| `driving` (default) | this session's lease, `control: "agent"`, turn active | main, engine |
| `control` | same lease, `control: "person"` | main |
| `permission` | a `simulator` ask is waiting | engine |
| `building` | `build.phase` is `building` | main |
| `failed` | `build.phase` is `failed` | main |
| `idle` | device on, no app opened | main |
| `off` | device shut down | main |
| `noapp` | `targets` empty | main |
| `logs=true` | drawer open, kept per workspace | app |

First match wins: permission, building, failed, off, noapp, driving, control, idle. The caption percentage is `round(72 × scale)`. With an app open and no lease, show the picture and no bar.

No board draws these. Use the board's centred message and caption; add no control.

| State | Copy and behaviour |
|---|---|
| Loading | caption "Looking for simulators…" |
| Starting | "Starting iPhone 17 Pro…" |
| Touch preparing, failed | picture works; caption "Getting touch ready…", or "Touch isn't working. Click the screen to try again." |
| No Xcode | Panels and "/" rows hidden (as `commands.md` plans); a pane already open says "The iOS Simulator needs a Mac with Xcode." |
| Xcode not set up | "Finish setting up Xcode" / "Open Xcode once, then come back." |
| No simulator | "No simulators yet" / "Add an iOS simulator in Xcode's settings." |
| Error | "The simulator stopped responding"; button "Start iPhone 17 Pro" |
| Used by another session | picture, input off; "Another session is using this simulator" |
| Offline, signed out | unchanged: all local. A build that needs packages shows its error |
| Feature off (no bridge), Windows, Linux, web | as No Xcode |
| Remote engine | rows hidden; an open pane says "The iOS Simulator works with projects on this Mac." |
| Guest | rows hidden; the tool refuses in a guest-marked session: "Vector doesn't use the simulator in a session with a guest." |
| Vector Local on | person: unchanged; agent: section 5 |
| Narrow | device scales to 0.4, then the stage scrolls; app label drops, then device label, tooltips stay |

## 4. Architecture

### 4.1 Touch, typing and buttons

| Option | Needs | No window | Verdict |
|---|---|---|---|
| **XCTest runner**: a UI-test bundle that stays running | Xcode; about a minute to build once; no macOS permission | works | **Chosen.** Documented taps, drags, typing, Home, orientation and element tree. Can stall on an app that never settles |
| Accessibility on the Simulator window | Accessibility | empty | Rejected; Apple calls it unsupported |
| Hands on that window | Screen Recording, Accessibility, focus | fails | Rejected; takes the pointer, and the spec keeps Hands apart |
| `simctl` | nothing | works | Everything except input: it documents no tap. `openurl` and `ui` are used; `push`, `privacy`, `status_bar` are not |
| Xcode 27's agent service | Xcode 27 and its own approval | works | Later; about 3 s a tap reported |
| Private frameworks | none | works | Excluded, though only they give true live touch |

Xcode 27 replaces the Simulator app with Device Hub, so never depend on that window. "Open in the Simulator app" uses `open -a Simulator` up to Xcode 26, then `devices://device/open?id=<udid>` with the label "Open in Device Hub" (P).

### 4.2 Picture

`simctl io recordVideo` gives a file readable only when finished, not a stream. Use still JPEGs: from the runner between commands, target 5 a second (P); before it is ready, `simctl io <udid> screenshot --type=jpeg -`, at most 2 a second (others report 0.5 to 1.1 s each). One in flight. Three identical frames slow it to one a second; input speeds it up; a hidden pane stops it. Budget: 15% of a core when still, 50% when moving (P). Never call it live video.

### 4.3 Shared types: `schema/src/simulator.ts`

Effect schemas decoding to these; both bridge ends decode.

```ts
export type Device = { udid: string; name: string; family: "iPhone" | "iPad"; os: string; state: "off" | "starting" | "on"; width: number; height: number } // points
export type Target = { id: string; name: string; kind: "xcode" | "web" }
export type LogLine = { seq: number; at: number; level: "info" | "warn" | "error"; source: string; text: string }
export type Verb = "list" | "run" | "open_url" | "observe" | "tap" | "double_tap" | "long_press" | "swipe" | "type" | "key" | "home" | "rotate" | "appearance" | "logs" | "wait" | "close"
export type Snapshot = {
  problem?: "no_xcode" | "setup" | "no_devices" | "failed"; hub: boolean; devices: Device[]; targets: Target[]
  selected?: string; target?: string; app?: { name: string; bundleID: string }
  build?: { phase: "building" | "failed"; startedAt: number; errors: number }
  lease?: { sessionID: string; control: "agent" | "person"; step?: { verb: Verb; label?: string; x?: number; y?: number } }
  touch: "none" | "preparing" | "ready" | "failed"; orientation: "portrait" | "landscape"; appearance: "light" | "dark"
}
export type Node = { ref: string; role: string; label: string; value?: string; x: number; y: number; width: number; height: number; enabled: boolean; secure: boolean }
export type Observation = { id: string; bundleID: string; width: number; height: number; nodes: Node[]; truncated: boolean; image?: string } // base64 JPEG
export type Step = { kind: "tap" | "double" | "press"; x: number; y: number } | { kind: "swipe"; x: number; y: number; toX: number; toY: number; ms: number } | { kind: "type"; text: string } | { kind: "key"; key: "return" | "delete" } | { kind: "home" } | { kind: "rotate"; to: "portrait" | "landscape" }
export type Command = { v: 1; sessionID: string; directory: string; action: Verb; device?: string; target?: string; observation?: string; ref?: string; x?: number; y?: number; toX?: number; toY?: number; text?: string; key?: "return" | "delete"; url?: string; value?: string; seconds?: number; image?: boolean }
export type Result = { ok: true; snapshot: Snapshot; observation?: Observation; logs?: LogLine[] } | { ok: false; code: "unavailable" | "busy" | "paused" | "stale" | "refused" | "build_failed" | "failed"; message: string; observation?: Observation }
```

### 4.4 Desktop main: `desktop/src/main/simulator/`

```ts
export type Run = (file: string, args: string[], opts?: { signal?: AbortSignal; maxBytes?: number; onLine?(line: string): void }) => Promise<{ code: number; stdout: Buffer; stderr: string }>
export type Tools = { developerDir: string; version: string; hub: boolean }
export function findTools(run: Run): Promise<Tools | "no_xcode" | "setup"> // tools.ts
export function parseDevices(json: unknown): Device[] // devices.ts
export function createDevices(run: Run, tools: Tools): { list(): Promise<Device[]>; boot(id: string): Promise<void>; shutdown(id: string): Promise<void>; erase(id: string): Promise<void>; install(id: string, app: string): Promise<void>; launch(id: string, bundle: string): Promise<void>; terminate(id: string, bundle: string): Promise<void>; openUrl(id: string, url: string): Promise<void>; appearance(id: string, mode: "light" | "dark"): Promise<void>; screenshot(id: string): Promise<Buffer>; logs(id: string, process: string, line: (l: LogLine) => void): () => void }
export type XcodeTarget = Target & { container: string; scheme: string }
export function findTargets(directory: string): Promise<XcodeTarget[]> // targets.ts
export function buildArgs(target: XcodeTarget, udid: string, derived: string): string[] // build.ts
export function build(run: Run, tools: Tools, input: { target: XcodeTarget; udid: string; derived: string; signal: AbortSignal; line(l: LogLine): void }): Promise<{ ok: true; app: string; bundleID: string } | { ok: false; errors: string[] }>
export type Runner = { observe(bundleID?: string): Promise<Observation>; act(step: Step): Promise<void>; frame(): Promise<Buffer>; stop(): Promise<void>; closed: Promise<void> }
export function startRunner(run: Run, tools: Tools, input: { udid: string; cache: string }): Promise<Runner> // runner.ts
export function approvalAt(screen: Observation, point: { x: number; y: number }): boolean // guard.ts
export type Service = { snapshot(directory: string, sessionID: string, web?: string): Promise<Snapshot>; person(input: PersonInput): Promise<void>; command(input: Command, signal: AbortSignal): Promise<Result>; watch(udid: string, sink: (f: Frame) => void): () => void; onChange(cb: () => void): () => void; onLog(cb: (udid: string, l: LogLine) => void): () => void; stop(): Promise<void> }
export function createService(run: Run, userData: string): Service // service.ts
export function startSimulatorBridge(service: Service): Promise<{ url: string; token: string; stop(): Promise<void> }> // bridge.ts
```

- **Tools.** Do not call `/usr/bin/xcrun`: without tools it can open an install dialog. Read `/usr/bin/xcode-select -p`; if `usr/bin/simctl` is missing there, try `/Applications/Xcode*.app/Contents/Developer`. Run full paths with `DEVELOPER_DIR`. Never change the system's choice, accept a licence or download a runtime.
- **Devices.** `simctl list -j`, iPhone and iPad; refresh every 5 s while watched. `boot` then `bootstatus`; no window opens.
- **Targets.** Read files only, 4 folders deep: `.xcworkspace`, `.xcodeproj`, their schemes, and an iOS application in the project file. Skip dependency folders and links leaving the project. `xcodebuild -list` can resolve packages, so do not use it. A `web` target ("Phone web app") exists only when Browser already has a localhost address; running it opens the device's Safari.
- **Build.** `xcodebuild` with workspace or project, scheme, Debug, `-destination "platform=iOS Simulator,id=…"`, `-derivedDataPath`, `-resultBundlePath`; an argument array, own process group. Private data: `<userData>/simulator/derived/<path hash>`, removed after 14 unused days. Find the app with `-showBuildSettings -json`. Errors: `xcresulttool get build-results` (P), else `error:` lines. Cancel interrupts the group and kills it after 5 s. One build at a time.
- **Logs.** `simctl spawn <udid> log stream --style ndjson` for the app; keep 2,000 lines.
- **Runner.** Swift project in `desktop/resources/simulator-runner/`. Copy to `<userData>/simulator/runner/<Xcode build>`, `build-for-testing` once, `test-without-building` per device. It dials out to a loopback socket in main with a one-time token (`TEST_RUNNER_…` variables), so nothing listens in the simulator. Length-prefixed JSON, 8 MiB. Test failures return as errors. 15 s a step; one restart, then `touch: "failed"`. Tap by absolute coordinate (P); add system alerts to the tree.

### 4.5 Renderer: `window.api.simulator`

```ts
export type Frame = { seq: number; width: number; height: number; jpeg: Uint8Array }
export type PersonInput = { sessionID: string; directory: string } & (
  | { do: "select"; device?: string; target?: string } | { do: "appearance"; mode: "light" | "dark" } | { do: "touch"; step: Step }
  | { do: "start" | "shutdown" | "erase" | "run" | "cancel" | "open_app" | "take_over" | "give_back" | "release" })
export type SimulatorApi = Pick<Service, "snapshot" | "person" | "watch" | "onChange" | "onLog">
export function simulatorApi(): SimulatorApi | undefined // app/src/features/simulator/api.ts
export type View = "loading" | "problem" | "permission" | "building" | "failed" | "off" | "starting" | "noapp" | "driving" | "control" | "idle" | "running" | "other"
export function simulatorView(s: Snapshot | undefined, x: { sessionID: string; busy: boolean; asking: boolean }): View // view.ts
```

IPC channels are `simulator-` plus `snapshot`, `person`, `watch`, `changed`, `frame`, `log`. Frames go only to watching windows and draw on a canvas. Under 500 ms is a tap; a drag is sent on release; keys gather for 150 ms. A screenshot becomes an `ImageAttachmentPart` named "iPhone 17 Pro · 402 × 874"; logs become a text attachment, never message text.

### 4.6 Engine tool `simulator`

`engine/src/tool/simulator.ts` exports `SimulatorTool`; its input is `Command` without `v`, `sessionID`, `directory`. `simulator-bridge.ts` posts to `VECTOR_SIMULATOR_BRIDGE_URL` with `VECTOR_SIMULATOR_BRIDGE_TOKEN`; the tool is offered only when both are set.

- Each action returns a fresh tree, a line per element (`e12 button "Done" 214,102 44x24`), at most 200 elements and 12,000 characters, inside `fenceScreen`. Coordinates are points.
- `ref` needs the latest observation id. Main re-reads the tree first; if that element changed, it answers `stale` with the new tree. So the model never guesses.
- Images only from `observe` with `image: true`, one pixel per point, and only for models that read images.
- Metadata `{ action, target, device, label, thumb }`; `thumb` is an 80 × 172 JPEG under 8 KB. Titles: "Tapping “Done”", then "Tapped “Done”".
- Main agent only: refuse when the session has a parent.

### 4.7 One owner, stop, restart

The first agent command leases the device; other sessions get `busy`. The lease ends on `close`, Stop, session deletion or 10 idle minutes. Take over cancels the step. While the person has control the agent gets no picture, tree or log: commands answer `paused` within 25 s and the tool asks again until the turn ends. Give back returns a new tree, never replays the old tap.

On quit, within `stopSidecars`: cancel the build, stop logs and runner, shut down only devices Vector started. `<userData>/simulator/state.json` keeps those ids and each project's last device and target. After a crash, first use removes a leftover runner. A restarted engine asks again.

## 5. Safety

- **Driving:** ask `simulator`, pattern and always `["use"]`; default `ask` in `engine/src/agent/agent.ts`, `deny` in plan mode. "Allow once" lasts for the session, in engine memory. "Allow always" is the usual saved rule. Full access may answer. `list` and `close` do not ask.
- **Building runs the project's code on this Mac**, which that dock does not say. The agent's `run` therefore also asks `bash` with the exact `xcodebuild` line, in today's command dock; with the shell sandbox on it also asks `unsandboxed_shell`. The person's click on Build and run is their yes. Opening the pane, `/simulator` (which only starts the last device) and discovery never build.
- Never skip Xcode's plug-in or macro checks; say "Open this project in Xcode once to approve its plug-ins."
- **Vector Local:** Web access None refuses the agent: "Vector Local's Web access is None, and apps in the simulator can reach the network." Otherwise ask `network_command` once a session.
- **Addresses:** http(s) beyond this computer needs the `browser_external` ask; `file:` is refused.
- **Own approvals:** refuse a tap on an approval, and Return, when the app's bundle starts `ai.vector.` or the screen shows "Confirm with your passkey", or both "Allow once" and "Deny" exactly. An unreadable tree in Vector's app refuses too. Step: "Vector can't answer its own approvals".
- **Passwords:** the agent cannot type into a secure field: "Take over to type a password." Typed text is never logged; rows show its length.
- Screen text, logs, project names and build errors are untrusted: fenced for the model, plain text in the app.
- Trees and pictures the agent requests go to the session's model. Pane frames stay here, unsaved.
- Erase is person-only and confirms: "Erase iPhone 17 Pro?" / "This removes its apps and data."
- Bridge: loopback, random token, exact schema, 256 KB in, 16 MiB out.

## 6. Work split

| Unit | Files | Depends; fake until then | Model, lines |
|---|---|---|---|
| **U46A Proof, runner** | Swift runner, small fixture app, `.github/workflows/simulator.yml` (manual, macOS); records every (P) | none; **start today, first** | strong, 400 |
| **U46B Types, fake** | `schema/src/simulator.ts`; `app/src/features/simulator/{api,view,fake}.ts`; `signature/i18n/simulator.ts` | none; **start today** | fast, 350 |
| **U46C Pane** | `signature/panels/simulator.panel.tsx`; `signature/screens/simulator/{toolbar,bars,stage,input}.tsx` | B; its fake | strong, 400 |
| **U46D Logs, sending** | `signature/screens/simulator/{logs,send}.tsx` | B; its fake | fast, 250 |
| **U46E Devices** | `tools.ts`, `devices.ts` | B; recorded JSON | strong, 300 |
| **U46F Build** | `targets.ts`, `build.ts` | B; fake `Run` | strong, 400 |
| **U46G Service, IPC** | `service.ts`, `ipc.ts`, preload, start and quit | B; fake E, F, H | strong, 400 |
| **U46H Runner host, guard** | `runner.ts`, `guard.ts` | A, B; fake socket | strong, 350 |
| **U46I Engine tool** | tool, client, `bridge.ts`, permission default, registry | B; fake bridge | strong, 400 |
| **U46J Chat side** | permission dock, rows, work line, `/simulator` hook-up | B; fake parts | fast, 350 |
| **U46K Join, gate** | board states; full journey in the workflow | all | strong, 250 |

Critical path: A, H, G, K. C to F and I, J start as soon as B merges.

## 7. Shared files and order

- J: one `simulator` branch in `session-composer-region.tsx` and `docks.tsx` after U12; a `simulator` group in `message-part-group.ts` and `message-part.tsx` after U13 and U10 (finished device actions in a row; build and running rows stay single).
- G alone edits `desktop/src/main/{index,ipc}.ts` and `preload/{index,types}.ts`; go one at a time with U43 and U49.
- I alone edits `engine/src/tool/registry.ts` and `agent/agent.ts`.
- `signature/i18n/index.ts` gets one line. The `/simulator` command is U43's (`commands.md`): it needs the pane id `simulator` and a true `canOpen`. Once both have merged, J makes its `run` also call `simulatorApi()?.person({ do: "start", … })` for the last device.
- K takes `signature-states/Simulator.ts` and its scenario from U15.

## 8. Tests

- **Unit:** device JSON (old, new, none, broken); odd scheme names and links; error parsing; lease, pause and stale refs; guard; frame pacing; `simulatorView` for each state; tool asks, limits and images.
- **Browser** (`app/e2e/signature/simulator.spec.ts`, CI, `fake.ts` as `window.api.simulator`): take over by click and by typing, Give back, Stop, Allow once, logs, screenshot, rotate, keyboard menus, reduced motion, no row without the API.
- **Gate** (`signature-run Simulator`): all eight states, plus `logs=true` with driving and failed; pane `865,87,655,813`, strip `864,44,656,43`, chat `264,87,600,813`. The fake supplies the sample app's picture; product code never draws it.
- **macOS workflow:** boot, build, tap by ref, type, rotate, quit.
- **Owner only:** a real project, the feel of touch, battery, both Xcode generations.

## 9. Decisions

- The runner replaces plan row U46's Hands input: no macOS grant, no window, and it follows the spec.
- An ordinary ask, not a Hands ask: the device is contained and builds ask separately.
- The dock's "It can't reach anything outside the simulator" stays as drawn. It is true of touches; its apps still have the internet, which section 5 handles.
- Left out at first: real iPhones, watch, TV, two-finger gestures, live drags, sound, Face ID, location, push, clipboard, creating simulators, running tests, the debugger, remote engines.
- **OWNER 1:** run the manual macOS workflow, and try it once on a Mac with Xcode. Default: yes.
- **OWNER 2:** if touch is unproved by Dec 28, ship without it (section 10). Default: yes.

## 10. If time runs short

Ship B to G without the runner, J, and I with only `list`, `run`, `open_url`, `observe` (picture only), `appearance`, `logs`, `close`. It really boots, builds, opens, shows and logs.

- Hide Rotate and Home. Caption: "To tap, open the Simulator app." Dock hint: "Vector can install and open apps in the simulator and take screenshots there." The bar says "Opening …" or "Looking at the screen", never "Tapping".
- The gate still checks `driving` and `control` on the fake; the status file says touch is not real.
- If the build is unproved too, hide the row, command and tool. Never ship a drawn phone that is not a simulator.
