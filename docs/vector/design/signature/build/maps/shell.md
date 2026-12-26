# Shell map: today's app frame, sidebar, settings store and shortcuts

Read-only survey of `branch redesign` at `2fb72ad6a` (same as `origin/main`), written 2026-12-08 for the architect and the builders of Vector Signature (`shell.signature`). All paths are relative to the repo root. Line numbers are of that commit. Nothing was run or built; every statement comes from reading the files named.

Files read: `packages/app/src/{app.tsx, entry.tsx, index.ts}`, `pages/{layout.tsx, layout-new.tsx, directory-layout.tsx, home.tsx, new-session.tsx, session.tsx (frames only)}`, `pages/layout/*`, `components/{titlebar.tsx, titlebar.css, native-window-chrome*, workspace-navigation.tsx}`, `components/session/{session-header.tsx, session-new-design-view.tsx, session-new-view.tsx}`, `context/{layout, settings, global, command, tabs, server, notification}.tsx`, `utils/persist.ts`, `desktop-menu.ts`, `vector-premium.css`, plus `packages/desktop/src/{main/windows.ts, renderer/index.tsx}`.

## 0. The five things to know first

1. **There is one live frame today, and it is `pages/layout-new.tsx` (7,623 lines, one component, `NewLayout`, line 591).** `settings.general.newLayoutDesigns` is hard-wired to `true` (`context/settings.tsx:331`, `createMemo(() => true)`; its setter always stores `true`, line 540). The older frame `pages/layout.tsx` (`LegacyLayout`, project rail plus project/session panel) is still wired to the `/:dir` routes but is only reached by old-style URLs, and the session routes beneath it redirect straight out (section 1.3).
2. **Today's sidebar is not a project/session tree.** It is `components/workspace-navigation.tsx` (`WorkspaceNavigation`, 1,043 lines): an Agent|Editor switch, Home and Search, an "Agents" list (the main agent plus isolated agent workspaces of the open repository), Repository tools, Connections, a Help menu and an account footer. Projects, past sessions and servers are listed on the Home page (`pages/home.tsx`), not in the sidebar. There is no Pinned, no host group, no Live strip, no More menu and no verbs section anywhere in the shipped sidebar (section 3).
3. **The sidebar is hidden on Home.** `navUnlocked()` (`layout-new.tsx:3270`) is false on `/`, `/code`, `/work` and `/cloud`, so the sidebar is `display:none` there and Home carries its own buttons. The boards show the sidebar on every screen, so the Signature frame must not reuse that gate.
4. **`shell.signature` does not exist.** There is no `shell` or `experimental` group in the client settings (`settings.v3`). The only `experimental` object is the engine's own config (`serverSync().globalConfig()?.experimental`, used for Vectorscope). A new group is a four-line change in `context/settings.tsx` (section 5).
5. **Seams.** The cheapest safe swap point is inside `NewAppLayout` (`app.tsx:573-582`) or, one level lower, at three places inside `NewLayout` (`Titlebar` line 4050, `WorkspaceNavigation` line 6853, the main-stage left padding line 4060). Do **not** put the flag in the keyed `Show` at `app.tsx:840`: it remounts the router, tabs and the follow-up queue (section 8).

## 1. Route tree

### 1.1 Where routes are declared

`app.tsx:869-896`, function `Routes()`, rendered as the children of the router built in `AppInterface` (`app.tsx:787-867`). Web (`entry.tsx:228-241`) uses `@solidjs/router` `Router`; desktop (`packages/desktop/src/renderer/index.tsx:134-140, 429-431`) passes `router={DesktopMemoryRouter}`, a `MemoryRouter` whose last URL is saved per window in `localStorage` key `vector.desktop.window.<windowID>.last-active-url` and restored at launch.

### 1.2 Route table (order as declared)

| Path | Component | File:line | What it renders |
|---|---|---|---|
| `/:dir` (layout route, wrapper `LegacyServerLayout`) | `DirectoryLayout` | `app.tsx:874-875`; `pages/directory-layout.tsx:142` | Decodes the base64 directory (`decodeDirectory`, line 136), shows an error toast and goes to `/` if invalid, else mounts `SDKProvider` + `DirectoryDataProvider` (line 18). |
| `/:dir/` | `<Navigate href="session">` | `app.tsx:876` | Redirect to `/:dir/session`. |
| `/:dir/session/:id?` | `SessionRoute` | `app.tsx:75-105, 877` | With an `:id`: redirect to `/server/:serverKey/session/:id` (`app.tsx:83-93`). Without: creates a draft via `tabs.newDraft` (`app.tsx:97-102`) and renders `SessionPage` (`pages/session.tsx:153`). |
| `/` | `NewHome` | `app.tsx:881`; `pages/home.tsx:252` | Home: heading, repository deck, usage pulse, automations, recent sessions with search (section 3.4). |
| `/code`, `/work`, `/canvas` | `<Navigate href="/">` | `app.tsx:882-883, 885` | Retired routes. |
| `/cloud` | `CloudHome` | `app.tsx:884`; `features/cloud/cloud-home.tsx:15` | Repository chooser, then `CloudConsole` (`features/cloud/cloud-console.tsx`, 2,072 lines). **See the note in 1.4: this is the deploy console the owner said was deleted.** |
| `/parallel-workspaces`, `/parallel-workspaces/swarm/:swarmId`, `/parallel-workspaces/:workspaceId` | `() => null` | `app.tsx:886-888` | Nothing: `NewLayout` draws the agent-workspace screen itself when `parallelWorkspaceIDFromRoute()` is set (`layout-new.tsx:4065-4137`, helper at 1165). |
| `/parallel-workspaces/:workspaceId/server/:serverKey/session/:id` | `TargetSessionRoute` | `app.tsx:889, 107-136` | A session of an isolated agent workspace. |
| `/:dir/session/:id` (second declaration, new-layout only) | `LegacyTargetSessionRoute` | `app.tsx:890, 898-917` | Redirect to `sessionHref(...)`. |
| `/new-session` (`?draftId=`) | `DraftRoute` | `app.tsx:892, 159-198` | Finds the `DraftTab` in `tabs.store`, else redirects to `/`. `ResolvedDraftRoute` mounts server, SDK, directory and prompt providers and renders lazy `pages/new-session.tsx` (the "What should we build?" screen). |
| `/server/:serverKey/session/:id` | `TargetSessionRoute` | `app.tsx:893` | The real session page: `ServerSDKProvider` + `ServerSyncProvider` for the named server, then `TargetSessionRouteContent` (`pages/session.tsx:165`) -> `SessionRouteErrorBoundary` -> `ResolvedTargetSessionRoute`. |

Session URL helpers: `sessionHref(server, id)` and `legacySessionServer` in `utils/session-route.ts`; draft URL `draftHref` and `tabHref` in `context/tabs.tsx:34-37`.

### 1.3 Notes on the table

- Both `/:dir/session/:id` declarations end in a redirect when `newLayoutDesigns()` is true, which is always. So the legacy frame only ever paints for `/:dir/session` (no id) for the moment before `tabs.newDraft` moves the window to `/new-session`, and for the `/:dir` error path.
- `/:dir` is a one-segment catch-all. `layout-new.tsx:1113` tests for `/browser-agent` and `:1116` for `/cloud`, but only `/cloud` has a route; `/browser-agent` would fall into `/:dir`, fail to decode, toast and go home. That branch is dead.
- `layout-new.tsx:5586` is `<Show when={false && ...}>` and `:7342` (Engineering Console `<aside>`, opened by `toolsOpen()`) has no `setToolsOpen(true)` caller in the file. Both are dead surfaces still mounted in the JSX.
- Drafts and sessions are tabs: `context/tabs.tsx` (`SessionTab`, `DraftTab`, `Persist.window("tabs")`, line 63). The tab strip components `components/titlebar-tab-strip.tsx`, `titlebar-tab-nav.tsx`, `titlebar-tab-popover.tsx` are **not imported anywhere** (grep shows only each other). The tab store is live (Home opens sessions through it, shortcuts below move between tabs) but nothing draws a strip.

### 1.4 Owner ruling D1 retired: the deploy console is removed

The console, its `/cloud` page and Home's button are gone from the code. What follows is how it stood when this map was drawn.

The owner's ruling says the Vector Cloud deploy console was deleted. At `2fb72ad6a` it is not: `/cloud` is routed (`app.tsx:884`), `features/cloud/` holds the console (sections: overview, deployments, logs, observability, domains, environment, database, authentication, storage, functions, data-logs, security, connections, settings; `features/cloud/cloud-handoff.ts:10-25`), Home has a "Vector Cloud" button (`pages/home.tsx:772-796`, `navigate(cloudHref(...))`), `navUnlocked` lists `/cloud` (`layout-new.tsx:3270-3274`), and `layout-new.tsx:1116` has `cloudRoute()`. The Signature frame must not add a Deploy row; removing the code is a separate cleanup the architect should assign (the cloud computer, cloud workspaces and cloud agents live elsewhere: `features/cloud/hosted/`, `features/cloud/ops/`).

### 1.5 Provider tree from the window down

Outside the router (shared by web and desktop):

```
PlatformProvider                      (entry.tsx:230 | desktop renderer/index.tsx:480)
 AppBaseProviders                     (app.tsx:632-668)
  MetaProvider > Font > ThemeProvider > LanguageProvider > UiI18nBridge
   LaunchAttach, ErrorBoundary(ErrorPage)
    QueryProvider > WslServersProvider > DialogProvider > MarkedProvider > FileComponentProvider
     AppInterface                     (app.tsx:787)
      ServerProvider                  context/server.tsx:356  (persisted "server": server list, open projects per server)
       GlobalProvider                 context/global.tsx:15   (per-server contexts: sdk + sync + projects)
        SettingsProvider              context/settings.tsx:317 (gate:false)
         VectorThemeSync (forces theme "vector-modern" + dark), LaunchSettingsMirror, ComputerMotionMirror
         ConnectionGate               app.tsx:670  (health check, splash, "unreachable" page)
          <Show when={newLayoutDesigns().toString()} keyed>      <- app.tsx:840: flipping the flag remounts everything below
           Router(root = ...)         app.tsx:843-857
            TabsProvider > NotificationProvider > FollowupQueueProvider
             ServerShell              app.tsx:819  (QueryProvider > SharedProviders)
              SharedProviders         app.tsx:509: BodyDesignClass, PlanModeProvider > ProjectTrustProvider > CommandProvider
                                      (DesktopCommands, CodiumBrainConsent, HighlightsProvider) ; props.children = desktop's <Inner/>
              NewAppLayout            app.tsx:573
               SelectedServerProviders      ServerKey (keyed on server.key) > ServerSDKProvider > ServerSyncProvider
                ServerScopedProviders       app.tsx:555: PermissionProvider > LayoutProvider (context/layout.tsx) > ModelsProvider
                 NewLayout (the frame)      pages/layout-new.tsx:591
                  <main data-vector-main-stage> <Suspense>{route component}</Suspense>
                 LaunchReadyProbe           features/launch/launch-handoff.tsx (signals shell/settings/engine/data to the launch screen)
```

Route components add their own providers under `NewLayout`'s `<main>`: sessions add `ServerSDKProvider`/`ServerSyncProvider` for the target server (`app.tsx:107-136`); drafts add `DraftServerScopedProviders` (Permission, Models), `SDKProvider(directory)`, `DirectoryDataProvider`, `DraftProviders` (File, Prompt, Comments) (`app.tsx:175-198, 584-602`). Home and Cloud use the selected-server providers directly.

`BodyDesignClass` (`app.tsx:490-505`) writes `body[data-new-layout]` and body classes `text-12-regular`/`font-(family-name:--font-family-text)`/`text-[13px]`/`font-[440]` from the flag.

## 2. How the window frame is composed (desktop and web)

### 2.1 Electron window (main process)

`packages/desktop/src/main/windows.ts:176-215` (`createMainWindow`): 1280x800 default, saved bounds per window id; **macOS** `titleBarStyle: "hidden"`, `trafficLightPosition: { x: 12, y: 14 }` (lines 203-206), so the native traffic lights float over the web content; **Windows** `frame: false`, `titleBarStyle: "hidden"`, `titleBarOverlay: overlay({ mode })` (lines 208-213, native caption buttons, themed by `window.api.setTitlebar` from `ThemeProvider.onThemeApplied`, `app.tsx:637-639`); Linux uses the OS frame. `backgroundColor` is set from the theme. The window options are fixed at creation, and the flag lives in the renderer's storage, so **the native frame cannot differ between old and Signature frames**; the web side has to fit the same traffic-light position.

### 2.2 The DOM stack, outside in

```
html[data-vector-native-chrome="macos|windows"]  (set by NativeWindowChrome; style --vector-native-chrome-height: 40px/zoom)
 body[data-new-layout]
  #root
   div[data-vector-shell]                          layout-new.tsx:4040  flex column, bg #1d1d1f, relative, select-none
     style: --vector-navigation-width, padding-top env(safe-area-inset-top)
    div[data-vector-pointer-glow]                  4049  (decor; JS moves --vector-pointer-x/y on the shell, 3236-3253)
    Titlebar  <header data-slot="titlebar-v2" class="h-0">        4050 -> components/titlebar.tsx:54
      NativeWindowChrome -> <Portal> div[data-vector-native-window-chrome]  (fixed, 40px, z-index max, bg var(--vx-sidebar))
                              div[data-vector-native-window-drag] (app-region: drag; left 84px/zoom on macOS, right 138px/zoom on Windows)
      Switch: v2 branch renders only three empty slot divs (#vector-titlebar-center, #vector-titlebar-right, and on Windows the caption spacer)
    PromptTrustBanner                              4051
    main[data-vector-main-stage]                   4055  padding-left = var(--vector-navigation-effective-width) when sidebar shown
      Suspense > route component  (or the agent-workspace screen for /parallel-workspaces/:id)
    SpotlightTour, OnboardingProgress              4139, 4147
    overlays (section 7.3)
    WorkspaceNavigation  <nav data-vector-navigation class="fixed inset-y-0 left-0 z-50">   6853
    floating "Show Vector sidebar" button          7316
    ToastRegion v2                                 7620
```

### 2.3 Title bar and traffic-light area, exactly

- `Titlebar` (`components/titlebar.tsx`) picks `useV2Titlebar()` = `newLayoutDesigns()` (line 65) = always true. In v2 mode the header is `h-0` (`v2TitlebarHeight = 0`, line 50) with `overflow-visible`; its only content is `<div id="vector-titlebar-center" class="hidden"/>` and `<div id="vector-titlebar-right" class="hidden"/>` (lines 406-414) plus, on Windows with the Tauri decorum bar (dead under Electron), `data-tauri-decorum-tb`. The old 40px title bar with sidebar toggle, back/forward, a centre slot and a right slot is the `<Match when>` fallback at lines 417-546 and is **never rendered** now.
- Because the real header is 0px tall, the visible title strip is the **`NativeWindowChrome` portal**: `components/native-window-chrome.tsx` (47 lines), layout rule `components/native-window-chrome-layout.ts` (enabled only for `platform==="desktop"` and os macOS or Windows; height `40/zoom` on macOS, `40/min(zoom,1)` on Windows; left inset `84/zoom` on macOS, right inset `138/zoom` on Windows). It sets `html[data-vector-native-chrome]` and `--vector-native-chrome-height` and renders a fixed 40px strip painted `var(--vx-sidebar, #211e26)` at `z-index: 2147483647` with a `data-tauri-drag-region` / `app-region: drag` child (`components/native-window-chrome.css:1-20`). Mouse-down and double-click on it call `startDragging` / `toggleMaximize` handlers from `Titlebar` (lines 173-195), which only act when a Tauri window object exists (it does not under Electron), so dragging is the CSS `app-region` rule.
- The same CSS file then shifts the app below the strip: `html[data-vector-native-chrome] [data-vector-shell] { padding-top: max(var(--vector-native-chrome-height), env(safe-area-inset-top)) !important }`, `[data-vector-navigation] { top: var(--vector-native-chrome-height) !important; padding-top: 0 !important }`, the floating toggle, the editor/pull-request/launcher overlays and every `dialog-v2` (lines 22-48). So on desktop macOS and Windows **the top 40px of the window is a solid strip, the sidebar starts under it, and the traffic lights sit inside the strip's left 84px**. On web and Linux there is no strip and no padding (`NativeWindowChrome` returns nothing).
- `WorkspaceNavigation` also reserves `padding-top: 48px` on macOS (`workspace-navigation.tsx:207`) and `floating toggle top 59px` (`layout-new.tsx:7321`), but the native-chrome CSS overrides the first to 0 and moves the second, so those 48/59px values only apply when the strip is absent (they are leftovers from before the strip).
- Zoom: `platform.webviewZoom()` (desktop webview zoom) divides the strip height and left inset so the lights stay clear (`titlebar.tsx:74-83`).
- The board's window (`build/maps/board-frame.md` section 2) puts the lights at left 16, top 16 inside the sidebar's top row (78px left padding), with no separate strip. That is a design decision the frame lane has to make against 2.1's fixed native position (12,14) and 2.3's solid strip (see section 8, seam 4).

### 2.4 CSS that governs the frame

All in `packages/app/src/vector-premium.css` (4,373 lines, imported by `app.tsx:2`) and `components/native-window-chrome.css`:

- Tokens: `--vx-canvas #19171d`, `--vx-stage #1d1a21`, `--vx-sidebar #24212a`, `--vx-line`, `--vx-purple #9274ec`, `--vx-workspace-font`, etc. (lines 13-51; a light set at 61-81 that is never used because `VectorThemeSync` forces dark, `app.tsx:621-630`).
- `[data-vector-shell]` (229-239, 265-268), `[data-vector-main-stage]` (253-263), `[data-vector-navigation]` (270-298, `!important` width/background), nav top/footer/items (300-480), resizer (281-298).
- `--vector-navigation-effective-width: var(--vector-navigation-width, 320px)`; below 820px it becomes `min(width, 260px)` (line 2392). Home removes the stage padding below 820px (2396).
- About 60 more rules under `[data-vector-shell]` (1423-1790) restyle the composer, prompt dock, follow-up dock and code blocks. **A new frame root that does not carry `data-vector-shell` loses all of those**, which is probably what a 1:1 redesign wants, but builders must know it before they wonder why the composer changed.
- `index.css` (1,795 lines) and `product-suite.css` (204) are also global.

## 3. Everything the sidebar renders today

### 3.1 Main path: `WorkspaceNavigation`

Mounted at `pages/layout-new.tsx:6853-6928`. Props are the whole contract (type at `workspace-navigation.tsx:69-122`). It is a `position: fixed; inset-y-0; left-0; z-50` `<nav data-vector-navigation>` (line 202), width from props, `display:none` when `visible` is false.

| # | Item | Rendered at | Click handler (prop -> layout-new.tsx) | Fed by |
|---|---|---|---|---|
| 1 | Agent \| Editor segmented switch (`data-vector-mode-switch`) | `workspace-navigation.tsx:211-236` | `onModeChange` -> `openAgentMode` (3112); choosing Editor calls `onCodeEditor` -> `vectorspace` (3098) which opens the editor panel through the session command `vector.codespace.open` | `workspaceMode` signal (`layout-new.tsx:652`), reset to "agent" off task routes (3232), set by the `WORKSPACE_MODE_CHANGED_EVENT` window event (`utils/workspace-mode`) |
| 2 | Hide sidebar button (aria "Hide Vector sidebar") | `237-264` | `onHide` -> `setNavigationVisible(false)` (6877-6879) | `navigationVisible` signal (649) |
| 3 | Home | `269-280` (`data-vector-nav-home`) | `onHome`: closes panels, `navigate("/")` (6880-6886) | route |
| 4 | Search, hint "⌘P" (hard-coded text) | `281-293` | `onFind`: toast "Open a repository first" unless on a task route with `file.open` registered, else `command.show()` (6907-6917) | `taskRoute()` (3216), `command.options` |
| 5 | "Agents" heading with "+" (`data-tour="nav-new-workspace"`) | `296-311` | `onNewWorkspace` -> `openParallelWorkspaces` (1960) opens the agent launcher overlay | `parallelComposerOpen` |
| 6 | Repository heading (collapsible; project name, count) | `312-359` | `onToggleTree` -> `workspaceTreeOpen` (653) | `projectDisplayName()` (3538) from `activeTaskScope().projectPath`; count = `items.length + 1` |
| 7 | Main agent row (title of the open task or "Main agent", branch) | `363-389` | `onOpenMain` -> `openMainAgent` (2487) | `mainAgentLabel()` (1330) from `serverSync().session.get(id).title`; `mainBranch()` (1336) from `serverSync().child(path)[0].vcs.branch` |
| 8 | One row per isolated agent workspace: name, status dot, runtime label ("N files", "shared"), +/- diff stats, Review button, Close button (two-step), drag to reorder | `390-499` | `onOpenWorkspace`=`openAgentByID`, `onReviewWorkspace`=`openAgentReviewByID`, `onRemoveWorkspace`=`confirmTwice(remove-...)`, `onMoveWorkspace`=`moveAgentWorkspace` (1298) | `workspaceNavigationItems()` memo (2666-2700) from `agentTabRecords()` (1317) over `parallelRecords()`; live status from `liveAgentStatus` (1308: pending permission or question -> "waiting for approval", `session_working` -> "running"); records are polled from `window.api.parallelWorkspaces` (desktop main) |
| 9 | Empty line "Launch an isolated workspace to run another agent without touching main." | `501-506` | none | `items.length === 0` |
| 10 | Group "Repository tools": **Agent Dashboard** (`data-tour="nav-agent-dashboard"`) | `510-558` | `onAgentDashboard` opens `AgentDashboard` overlay (6896-6900, mounted at 7041) | `parallelRecords()`, `teamConversations` |
| 11 | **Coordinated runs** (only when at least one run exists; "N running" or total) | `559-583` | `onCoordinatedRuns` -> `openOrchestration` | `swarmRuns()` from `window.api.swarmOrchestrator` |
| 12 | **Browser** (`data-tour="nav-browser"`) | `586-613` | `onBrowser` -> `openPreviewPanel` (3118) -> session command `vector.preview.open` | route gate `requireSidePanelRoute` |
| 13 | Group "Connections": **Vectorscope** (`data-tour="nav-pull-requests"`, labelled Vectorscope, handler named onPullRequests) | `616-632` | `onPullRequests` -> `setPullRequestsOpen(true)` -> `PullRequests` overlay (6934) | engine config `experimental.vectorscope`, `serverSync().capabilities()` |
| 14 | **MCP** (`data-tour="nav-mcp"`) | `634-646` | `onMcp` -> `openMcpDialog` (3136) | `resolveActiveProjectPath()`; dialog `DialogSelectMcp` in an `SDKProvider(directory)` |
| 15 | **Plugins** (`data-tour="nav-plugins"`) | `647-659` | `onPlugins` -> `openPluginsDialog` (3159) | same |
| 16 | **Help menu** popover (opens above the footer, `data-vector-help-menu`): Settings (with the `settings.open` keybind), Docs, Best practices, Changelog (all open `https://vectordev.ai/docs...` links), Send feedback (`DialogReportBug`), Diagnostics (exports logs on desktop, else opens `HelpPanel`), Open debug tools (desktop, `view.toggleDevTools`), footer "Vector v<version>" | `663-784` | `onSettings`, `onReportBug`, `onGettingStarted`; `platform.openLink`, `platform.exportDebugLogs`, `platform.runDesktopMenuAction` | `platform.version`, `command.keybind("settings.open")` |
| 17 | Update confirm dialog ("Restart to update", warns when agents are running) | `786-825` | `onUpdate` | `updateAction` (`components/updater-action.tsx`; created in layout-new, provided to children at 4068) |
| 18 | Footer: **account chip** (avatar or initial, first name, plan, "Founding" pill; or "Sign in to Vector" / "Finish signing in in your browser"; or plain "Vector workspace" when `platform.vectorAccount` is absent) | `827-925` | `onAccount` -> `openAccountSettings` (3527) opens Settings at Account | `platform.vectorAccount.status()/onChange/codium()` and `accountChip()` (`vector-account.ts:87`), plan refreshed on focus (at most once a minute) and by `onCodiumChange` |
| 19 | Footer: **Help** icon button (`data-tour="nav-getting-started"`) | `920-945` | toggles the Help menu (16) | `helpOpen` local signal |
| 20 | Footer: **Update** button (only while an update is downloaded or installing) | `945-987` | `onUpdate` via `createUpdateRestart` | `props.update` |
| 21 | Footer: **Settings** gear (hidden when Update is showing and the account bridge exists, since the chip then opens Settings) | `989-1000` | `onSettings` -> `openSettings` (3496) opens `settings-v2/dialog-settings-v2` | none |
| 22 | Drag handle on the right edge (`role="separator"`, keyboard resize: arrows 12px, Shift 32px, Home/End min/max, double click resets) | `1003-1040` | `onResizeStart`, `onResize`, `onResetWidth` | section 4 |

Not in today's sidebar: projects list, past sessions, groups or sections, pinned items, live/running strip, notifications count, servers, More menu, New session verb. (The unseen/permission indicators for sessions exist only in the legacy sidebar and on Home rows, 3.3 and 3.4.)

Spotlight tour anchors that point at the sidebar (`features/onboarding/spotlight-steps.ts:257-332`): `[data-tour="nav-new-workspace|nav-browser|nav-pull-requests|nav-mcp|nav-plugins|nav-github|nav-gitlab"]`, `[aria-label="Coordinate agents"]`, `[data-vector-workspace-list] [data-vector-workspace-row]`, `[data-vector-mode-switch] button:last-child`, and `[data-vector-navigation]` (line 217). E2E specs use `data-vector-nav-home`, `data-vector-mode-switch`, `data-vector-floating-sidebar-toggle`, `data-vector-native-window-chrome` (`packages/app/e2e/regression/*.spec.ts`).

### 3.2 Floating "Show Vector sidebar" button

`layout-new.tsx:7316-7340`: shown when `navUnlocked() && !navigationVisible() && !parallelWorkspacesRoute()`, fixed at left 12 and top 59 (macOS) or 11, moved below the native strip by CSS (`native-window-chrome.css:17-19`). Click -> `setNavigationVisible(true)`. The same signal is toggled by the command `vector.navigation.toggle` (registered `layout-new.tsx:926-929`, no keybind; also triggered from `pages/session/session-side-panel.tsx:4161`).

### 3.3 Legacy sidebar (`pages/layout.tsx`, reachable only through `/:dir/...` URLs)

`LegacyLayout` (`layout.tsx:85`) renders `<Titlebar/>` (line 2019) and a two-part sidebar: `SidebarContent` (`pages/layout/sidebar-shell.tsx:11`, a 64px project rail plus a panel).

- Rail (`sidebar-shell.tsx:52-104`): sortable project tiles (`SortableProject`, `pages/layout/sidebar-project.tsx:272`; context menu Edit, Enable/Disable workspaces, Clear notifications, Close; hover preview panel with "Recent sessions" and "View all sessions"), "+" Open project (tooltip with the `project.open` keybind), then at the bottom Settings gear and Help.
- Panel (`SidebarPanel`, `layout.tsx:1686`): per project, local workspace plus sandbox workspaces (`pages/layout/sidebar-workspace.tsx`: header with Rename/Reset/Delete menu and New session, session list with "Load more") and session rows (`pages/layout/sidebar-items.tsx:144`): title, indent for child sessions, and a leading indicator that is a spinner while `session_working`, an amber dot for a pending permission, a red dot for an unseen error, a blue dot for unseen activity. A "Getting started" card with "Connect provider" appears for an empty sidebar (`layout.tsx:1960-1985`).
- Feeds: `layout.projects.list()` (`context/layout.tsx:512-521`, enriched server project list), `serverSync().child(directory)` session stores, `notification.session.unseenCount/unseenHasError` and `notification.project.unseenCount` (`context/notification.tsx:195-207`), `serverSync().session.data.session_working`, `permission` requests.
- There is **no pinned, favourite or starred concept** in the client or in the engine's `Session` type (`packages/sdk/js/src/v2/gen/types.gen.ts`, only memory records carry `pinned`). Pinned sessions for Signature need a new persisted client store.
- Legacy shortcuts registered only here: `sidebar.toggle` (mod+b), `project.open` (mod+o), `project.previous/next` (mod+alt+up/down), `session.previous/next` (alt+up/down), `session.previous.unseen/next.unseen` (shift+alt+up/down), `workspace.new` (mod+shift+w), `workspace.toggle`, `project.1..9` (mod+1..9) (`layout.tsx:739-860`). **None of these exist on the main path**; the desktop menu items View > Toggle Sidebar (`sidebar.toggle`) and Go > Previous/Next Session or Repository (`desktop-menu.ts:142, 175-198`) therefore do nothing today except while a `/:dir` URL is open.

### 3.4 Where projects and sessions are shown today: Home (`/`)

`NewHome` (`pages/home.tsx:252`; JSX at 719-950):

| Item | Lines | Feed |
|---|---|---|
| Runtime status chip ("Runtime ready"/"Runtime offline") | 744-749 | `global.servers.health[selection().server]` |
| Heading and copy (changes with a selected repository) | 751-765 | `selectedProject()` |
| Buttons: Start building (new draft in the selected or last repository), **Vector Cloud** (to `/cloud`), `HomeUpdate`, Settings | 766-810 | `newSessionProject()`, `useUpdateAction()` (line 711), `cloudHref` |
| `HomeProjectDeck` ("Agents" section; project cards with Repository actions menu, Open repository, Open from GitHub) | 813-834, component 1119-1260 | `projects()` = `focusedServerCtx().projects.list()` (`pages/home.tsx:262-269`), selection in `layout.home.selection` (persisted, `context/layout.tsx:326`) |
| `HomeProjectColumn`, `HomeServerRow` (server groups, health dot, collapse, server menu), `HomeProjectList`, `HomeProjectRow` (menu: New session, Edit repository, Clear notifications, Close; unseen count) | 1260-1560 | `global.servers.list()`, `global.ensureServerCtx(conn).projects`, `notification.ensureServerState(...).project.unseenCount` |
| `HomeUsagePulse` (tokens, streak) | 836-848, 1038-1118 | `client.experimental.session.usage()` via `useQuery` |
| `HomeAutomations` and the `Automations` panel | 849-854, 930-946, 947-1025 | desktop API `automationsApi()` (`features/scheduled/automations`) |
| "Recent work" with New session, `HomeSessionSearch`, grouped list (Today, Yesterday, Older) of `HomeSessionRow` (limit 64, `HOME_SESSION_LIMIT`, line 85) | 856-927, 1866-1906, 1978-2001 | `sortedRootSessions` (`pages/layout/helpers.ts:38`) over `focusedSync().child(directory)` for the selected repository or all; `projectForSession` |
| Session row status leader: project avatar, spinner while working, unread dot, "open tab" tick | 1570-1597; `pages/layout/session-tab-avatar.tsx`; `pages/layout/project-avatar-state.ts` | `useSessionTabAvatarState(server, directory, sessionId)` reads `serverSync.session.data.session_working`, `permission` requests and `notification.ensureServerState(server).session.unseenCount` across **any** server, which is the reusable feed for a cross-server Live strip |

Opening a session from Home: `openSession` (`home.tsx:664`) checks the folder is reachable, `ctx.projects.open/touch`, then `tabs.addSessionTab` + `tabs.select` (navigates to the tab's href).

### 3.5 New-session screen (`/new-session?draftId=`)

`pages/new-session.tsx` renders `NewSessionDesignView` (`components/session/session-new-design-view.tsx:100`: pixel-V backdrop, eyebrow "Vector Agent", heading "What should we build?", line "Plan a feature, repair a bug, or ask Vector to work across the repository.", then the composer at `NEW_SESSION_CONTENT_WIDTH = "w-full max-w-[1120px] px-0"`, `pages/session/new-session-layout.ts`) around `PromptInput variant="new-session"`, an optional `PromptProjectSelector` + `PromptWorkspaceSelector` row (workspace bar hidden when `VITE_VECTOR_CHANNEL === "prod"`, `new-session.tsx:24`), and `ProjectTrustPrompt`. A separate in-session empty state (`components/session/session-new-view.tsx`, "What should we work on?", used at `pages/session.tsx:2307` for a session with no messages) has its own header menu with Settings, Command palette, Open file. Owner ruling (1) says both follow the boards now, not today's look.

## 4. Sidebar width and collapse state today

| State | Where | Persisted? |
|---|---|---|
| Visible or hidden | `navigationVisible` signal, `layout-new.tsx:649` (default true) | **No.** It resets to visible each time the layout mounts (every window launch and every flag-key remount). |
| Width | `navigationWidth` signal, `layout-new.tsx:650`; constants default 320, min 228, max 460 (154-156) | Yes, raw `localStorage` key `vector.navigation-width.v1` (157, read by `readNavigationWidth` 179-184, written on every change 861 and on drag end 881). Not in `settings.v3`, not in the desktop store; per renderer origin. |
| Drag resize | `beginNavigationResize` (`layout-new.tsx:868-893`), pointer events on the resizer, sets `html[data-vector-navigation-resizing]` (global col-resize cursor, `vector-premium.css:281-290`) | same key |
| Effective width | CSS var `--vector-navigation-width` on the shell (4044) -> `--vector-navigation-effective-width` (`vector-premium.css:266`), clamped to 260px under 820px (2392); `<main>` left padding = that var when `navUnlocked() && navigationVisible()` (4060, with a 200ms padding transition unless resizing) | derived |
| Repository group open/closed | `workspaceTreeOpen` (653) | No |
| Context store `layout.sidebar.{opened,width,workspaces}` | `context/layout.tsx:310-335`, default `opened:false`, `width:344`, persisted per server scope in key `layout` (`Persist.serverGlobal`) | Yes, but **`NewLayout` forces it closed** with `createEffect(() => layout.sidebar.close())` (`layout-new.tsx:860`); only the legacy frame and `titlebar.tsx`'s dead branch read it |
| `settings.appearance.sidebarCollapsed` | `context/settings.tsx:90`, written to `data-vector-sidebar-collapsed` (`context/settings.tsx:399`) | Persisted, **read by nobody** |
| `settings.appearance.sidebar` ("fire/space/carbon/classic") | `context/settings.tsx:34, 86`, written to `data-vector-sidebar` | Persisted, no CSS reads it in the sidebar today |

No rail (icon-only) mode exists on the main path. The boards have three states (expanded 383, rail 52, hidden) with a runtime toggle.

## 5. Settings and feature flags

### 5.1 Storage

- `SettingsProvider` (`context/settings.tsx:317-748`) is `createSimpleContext({ name: "Settings", gate: false })`: children render immediately, and until `settings.ready()` turns true they see the defaults. `persisted("settings.v3", createStore(structuredClone(defaultSettings)))` (lines 319-322).
- `persisted` (`utils/persist.ts:556-660`) uses `@solid-primitives/storage` `makePersisted`. A bare string target is `{ key }` with no named storage: on **web** it is `localStorage["settings.v3"]` (`localStorageDirect`, synchronous); on **desktop** it is the main-process key/value store named `default.dat` reached through `window.api.storeGet/storeSet` (`packages/desktop/src/renderer/index.tsx:171-190`), which is **asynchronous**, so the first frame always shows defaults. `ready` is a resource that flips after the read.
- On read, `normalize`/`merge` (`persist.ts:177-217`) lay the saved JSON over the current defaults key by key: a key that exists in the defaults and is missing in the saved file takes the default (so adding a new group is backward compatible); unknown saved keys are kept.
- Other client stores follow `Persist.global(key)` (named storage `vector.global.dat`), `Persist.window(key)` (per window: tabs), `Persist.serverGlobal(scope, key)` (per server), `Persist.workspace/session/draft` (`persist.ts:485-520`). Direct `localStorage` is used for the sidebar width, last project path (`vector.last-active-project-path.v1`), agent tab order, onboarding flags.
- Launch-time mirror precedent: desktop storage is "far too late" for the first frame, so `LaunchSettingsMirror` (`features/launch/launch-handoff.tsx:66-77`) copies `glass` and `reduceAnimations` into `localStorage` (`writeLaunchPreferences`, `features/launch/launch-bridge.ts:50-55`) for the next launch.

### 5.2 Groups that exist (`Settings` interface, `context/settings.tsx:44-122`)

`general` (includes `newLayoutDesigns?` at line 77, `showNavigation`, `showSearch`, `showStatus`, `showFileTree`, `mobileTitlebarPosition`, `followup`, `stopScope`, `llmJudge`, `codeReview` ...), `appearance`, `editor`, `chat`, `keybinds`, `permissions`, `codium`, `notifications`, `sounds`, `accessibility`. **There is no `shell` group and no `experimental` group.** Appearance, Editor and Chat values are no longer read (the effect at lines 336-399 applies Vector's own defaults); `visibility.*` (line 332) returns the raw preference only when `newLayoutDesigns()` is false, which never happens.

Engine-side flags live elsewhere: `serverSync().globalConfig()?.experimental?.vectorscope` and `serverSync().capabilities()` (used at `layout-new.tsx:6934-7040`, `settings-v2/subagents.tsx:440`, `settings-v2/general.tsx:230`), and build channel `import.meta.env.VITE_VECTOR_CHANNEL` (`prod`, `beta`, `dev`; used at `new-session.tsx:24`, `titlebar.tsx:555`, `entry.tsx:204`).

### 5.3 How to add `shell.signature` (boolean), persist it and read it reactively

1. **Type**: in `interface Settings` (`context/settings.tsx`, after `general`, about line 78) add
   `shell: { signature: boolean }`.
2. **Default**: in `defaultSettings` (`context/settings.tsx:~189`) add `shell: { signature: false }`. `restoredSettings()` (line ~285, used by `resetAll`, line 744) builds from `structuredClone(defaultSettings)`; decide there whether "Restore default settings" keeps the flag (the function already has a precedent: it keeps `editor.aiAutocomplete` off).
3. **Accessor and setter**: in the returned object (next to `visibility`, line ~540) add
   ```ts
   shell: {
     signature: withFallback(() => store.shell?.signature, defaultSettings.shell.signature),
     setSignature(value: boolean) { setStore("shell", "signature", value) },
   },
   ```
   `withFallback` (line 313) returns a `createMemo`, so `settings.shell.signature()` is reactive anywhere under `SettingsProvider`. The `?.` matches every other group and covers an old saved file read before merge.
4. **Read**: `const settings = useSettings()` then `<Show when={settings.ready() && settings.shell.signature()}>`. Gate on `ready()` or a desktop user with the flag on sees the old frame for one frame and then a swap (async storage, 5.1). If the flag must also be right for the very first paint, mirror it to `localStorage` through the same pattern as `LaunchSettingsMirror` and read that mirror in the boot path.
5. **Persist**: nothing else; `setStore` writes through `makePersisted` to `settings.v3` (web `localStorage`, desktop `default.dat`).
6. **UI**: the live Settings dialog is `components/settings-v2/dialog-settings-v2.tsx`; the General page is `settings-v2/general.tsx` (`SettingsGeneralV2`, cards built from `./parts/page`: `Card`, `ToggleRow`, `SelectRow`). A new `ToggleRow` bound to `settings.shell.signature()` / `setSignature` goes there. The older row for `newLayoutDesigns` is in `components/settings-general.tsx:218-233` of the legacy dialog (`components/dialog-settings.tsx`) and is a no-op. Given the owner's "fewer controls" direction, show the row only outside production (`import.meta.env.VITE_VECTOR_CHANNEL !== "prod"`, same test as `new-session.tsx:24`) until launch; copy goes in `i18n/en.ts` and `i18n/zh.ts` (or hard-coded like the other `settings-v2` strings).
7. **Tests**: `context/settings.test.ts` already tests `restoredSettings` and the follow-up readers; a case for the new default and reset belongs there (not run in this task).
8. **Dev override without UI**: `window.localStorage` cannot flip it on desktop (the store is `default.dat`), so for builders on desktop either add the row above or a command in the `vector-navigation` registration (`layout-new.tsx:915-943`) such as "Toggle Signature frame (dev)".

## 6. Keyboard shortcuts registered by the shell

Mechanism: `CommandProvider` (`context/command.tsx`) keeps a list of registrations (`command.register(key?, () => CommandOption[])`), builds a keymap from each option's `keybind` string (`mod`, `ctrl`, `alt`, `shift`, `,` separates alternates), and one `keydown` listener on `document` runs the match (`keydownCommand`, handler `handleKeyDown` at line 408, `keydownCommand` at 277; palette default `mod+shift+p`, line 14). Users can re-bind only `terminal.toggle`, `terminal.new`, `file.attach` (`EDITABLE_KEYBIND_IDS`, line 15) through `settings.keybinds` (Settings > Keyboard shortcuts, `components/settings-keybinds.tsx`). Desktop menu items run commands by id: `window.api.onMenuCommand` -> `cmd.trigger(id)` (`desktop renderer/index.tsx:398-401, 442-443`; menu definition `packages/app/src/desktop-menu.ts`).

Registered by the frame on every route (mounted with the shell):

| Id | Keybind | Where |
|---|---|---|
| `settings.open` | mod+comma | `layout-new.tsx:919` |
| `vector.navigation.toggle` | none | `layout-new.tsx:926` (title flips "Hide/Show Vector sidebar") |
| `project.openGithub` | mod+shift+o | `layout-new.tsx:934` |
| `common.goBack`, `common.goForward` | mod+[ , mod+] | `components/titlebar.tsx:130-145` (history stack in `titlebar-history.ts`) |
| `home.toggle` (hidden) | mod+b | `titlebar.tsx:336-345` (toggle between Home and the last tab) |
| `tab.new` (hidden) | mod+t | `titlebar.tsx:353-358` |
| `tab.close` | mod+w | `titlebar.tsx:359-368` (session pages also register `tab.close` with mod+w, `use-session-commands.tsx:462-468`; the duplicate id warns and keeps the first) |
| `tab.prev`, `tab.next` | mod+option+ArrowLeft / ctrl+shift+tab ; mod+option+ArrowRight / ctrl+tab | `titlebar.tsx:369-402` |
| `logs.export` | none | `app.tsx:531-544` (desktop only) |

Registered by Home (only while Home is mounted): `home.sessions.search.focus` (mod+f, hidden) and `project.open` (mod+o) (`pages/home.tsx:571-590`).

Registered by session pages, not the shell, but they are the shortcuts a user sees in the frame (`pages/session/use-session-commands.tsx`, `use-composer-commands.tsx`, `components/prompt-input.tsx:873`): `session.new` mod+shift+s (408), `file.open` mod+k,mod+p (459), terminal toggle ctrl+`  (500), review toggle mod+shift+r (507), mod+shift+b (526), mod+\ (535), ctrl+l (543), ctrl+alt+t (553), mod+alt+[ and ] (563, 571), mod+; (582), mod+shift+a (601), ctrl+alt+b (747), mod+shift+l (490, add selection), composer mod+' , shift+mod+d, mod+. , shift+mod+. (`use-composer-commands.tsx:49-78`), mod+u (`prompt-input.tsx:873`). SIG's proposed mod+shift+e and mod+shift+l clashes are listed under D14 in `specs/5-app-map.md`.

Registered only by the legacy frame: see 3.3. Menu entries that name a command nobody registers on the main path: `sidebar.toggle`, `session.previous`, `session.next`, `project.previous`, `project.next` (`desktop-menu.ts:142, 175-198`), and `session.new` while Home is showing (it is a session-page command).

The shell talks to the session page through command ids, not props: it calls `command.trigger("vector.preview.open")`, `"vector.codespace.open"`, `"vector.codespace.close"`, `"vector.workspace-panel.close"`, `"review.open"`, `"terminal.toggle"`, `"tab.new"`, `"file.open"` after checking `command.options.some(...)` (`layout-new.tsx:2987-3123`, helper at 3013). `vector.codespace.*`, `vector.workspace-panel.close` and `vector.preview.open` are registered at `use-session-commands.tsx:243-262`. A new frame must keep calling these or keep the matching entry points.

## 7. What else `NewLayout` does besides drawing the frame

`NewLayout` is the app's controller as well as its chrome. Any second frame has to keep these running exactly once:

### 7.1 Non-visual duties (all in the one function)

Polling of isolated agent workspaces, agent teams and swarms from the desktop (`window.api.parallelWorkspaces`, `swarmOrchestrator`, `agentTeams`, `backgroundTasks`), their status and ordering (`parallelRecords`, `agentTabRecords`, `reconcileAgentTabOrder`, persisted per task under `vector.agent-tab-order.v1:`); ask/permission notifications (`useAskNotificationAlerts`, line 1160); session economics and Codium turn observers (3196-3215); update action (`updateAction`, defined at 3728, provided at 4068); onboarding flags and tour state (3293+); browser-view hiding while a dialog is open (905-913); chat search (`chatSearchOpen`, 7552); `setNavigate` for notification clicks (line 857); `setV2Toast(true)` (859); last active project path (`LAST_ACTIVE_PROJECT_KEY`); active project and task scope resolution (`activeProjectPath` 1019, `activeTaskScope` 1117); settings and account dialogs (3496-3527); the `vector-navigation` command registration (915-943).

### 7.2 Window events it listens to

`WORKSPACE_MODE_CHANGED_EVENT`, `WORKSPACE_FILE_SAVED_EVENT`, `ONBOARDING_UPDATED_EVENT` (`utils/workspace-mode`, `utils/workspace-file-saved`, `features/onboarding/onboarding-progress`).

### 7.3 Overlays it mounts (children of the shell div, in this order)

`SpotlightTour` (4139), `OnboardingProgress` (4147), agent launcher overlay `data-vector-agent-launcher-overlay` (4154-4966), agent review overlay (4968-5324), "Multi-agent orchestration" drawer (5325-5585; spec D5 renames it "Coordinated runs"), dead `Show when={false && ...}` block (5586-6850), `WorkspaceNavigation` (6853), `DialogReportBug` (6930), `HelpPanel` (6932, `features/help/help-panel`), `PullRequests` (Vectorscope, 6934-7039), `AgentDashboard` (7041), the hidden legacy `<nav data-vector-navigation-legacy class="hidden">` (7052-7314, brand block, never visible), floating sidebar toggle (7316), dead Engineering Console `<aside>` (7342-7551), chat search form (7552-7618), `DebugBar inline` in dev (7619), `ToastRegion v2` (7620).

### 7.4 Session header and tool buttons (route content, not frame)

`components/session/session-header.tsx` renders `<header data-vector-session-header>` (line 300) inside the session page (`pages/session.tsx:2321`): branch icon + title + project name, then the controls: `ProjectTrustPrompt`, `PresenceBanner`, branch picker or label, status chip, `StatusPopover`, `BackgroundTasksButton`, "Changes" (review toggle, count), "Terminal". The legacy portals into `#vector-titlebar-center/right` are gated `!isV2()` (lines 371, 401), so **nothing portals into the title bar slots today**. The header is read as "row 1 and row 2" of the board's header in the build split (`specs/5-app-map.md` section 5); in code it is route content, so a new header is a swap inside `session.tsx`, not inside the frame.

## 8. Seams for a new frame

Goal: a second frame (Vector Signature) selected by `settings.shell.signature`, while every route, context, store, provider, dialog, command and session page stays shared. Ordered from outermost to innermost. "Swap" means: render the new component when the flag is on and `settings.ready()`, else render today's.

**Seam 1. The flag read (new).** Add the `shell` group (5.3). Read it as `useSettings().shell.signature()` guarded by `ready()`. Optionally mirror to `localStorage` to avoid a first-frame flash (5.1). Also add `body[data-signature]` next to `BodyDesignClass` (`app.tsx:490-505`) so CSS can scope without touching `data-new-layout`.

**Seam 2. Frame swap point (recommended: `NewAppLayout`, `app.tsx:573-582`).**
```tsx
<SelectedServerProviders>
  <ServerScopedProviders>
    <Show when={signature()} fallback={<NewLayout>{props.children}</NewLayout>}>
      <SignatureFrame>{props.children}</SignatureFrame>
    </Show>
    <LaunchReadyProbe />
```
Everything above this line (platform, theme, language, settings, server, global, router, tabs, notifications, follow-up queue, command, trust, plan mode, selected-server sync and SDK, permissions, `LayoutProvider`, models) is shared and is not remounted by the swap. Flipping the flag mounts/unmounts only the frame subtree. The routes keep their state because `props.children` is the router outlet.
**Do not** put the flag in the keyed `Show` at `app.tsx:840` (`newLayoutDesigns().toString()` as key): changing a keyed value there tears down the router, `TabsProvider`, `NotificationProvider` and `FollowupQueueProvider`, which loses navigation history and drafts.
Caveat: `NewLayout` is also the controller (section 7.1). If `SignatureFrame` replaces it wholesale, the 7.1 duties and 7.3 overlays must move to a shared piece first (`ShellController` hook plus an `<ShellOverlays/>` component extracted out of `layout-new.tsx` by the frame lane, the only writer of that file). The lower-risk alternative is Seam 3.

**Seam 3. Piecewise swap inside `NewLayout` (lowest risk, smallest diff).** Keep `NewLayout` mounted for its logic and overlays and replace the three visual pieces:
- `layout-new.tsx:4050` `<Titlebar />`: replace with `SignatureTitlebar` (or drop it: the v2 header contributes only a 0px element and the `NativeWindowChrome` portal; see Seam 4).
- `layout-new.tsx:6853-6928` `<WorkspaceNavigation ... />`: render a `SignatureSidebar` with the same props (the props are a complete callback contract: home, find, new workspace, open main agent, open/review/remove/move workspace, agent dashboard, coordinated runs, Vectorscope, browser, MCP, plugins, report bug, getting started, settings, account, update) plus new data props for the items the boards add (verbs, Live strip, Pinned, host groups, More). Keep `data-tour` attributes or update `spotlight-steps.ts` (the tour targets are listed in 3.1).
- `layout-new.tsx:4060` (`padding-left` of `<main>`), `:3270` (`navUnlocked`), `:7316` (floating toggle): the Signature sidebar is visible on every route, including `/`, so override `navUnlocked` to true under the flag, and base the main padding on the new sidebar's width (383 expanded, 52 rail, 0 hidden per `board-frame.md` section 2).
- `layout-new.tsx:4040` root attributes: use a different root attribute for the Signature subtree (for example `data-vxs-shell`) so the `[data-vector-shell]` rules (`vector-premium.css:229-268, 1423-1790`) do not restyle the composer and docks; if some of them are wanted, copy them deliberately into the `--vxs-*` namespace. JS that queries the old attributes: `layout-new.tsx:3240` (`[data-vector-shell]`, pointer glow, harmless) and `measureChatSearchTop` at `layout-new.tsx:945` (`[data-vector-session-header]`, `[data-vector-main-stage]`), plus the e2e specs listed at the end of 3.1.

**Seam 4. Title bar and traffic lights.** Facts that bound the design: native lights are fixed at `(12, 14)` on macOS and caption buttons on Windows come from `titleBarOverlay`, both set at window creation by the main process (2.1) and independent of the renderer flag, so both frames share one native frame. Today's 40px solid strip is drawn by `NativeWindowChrome` (`components/native-window-chrome.tsx`, `-layout.ts`, `.css`) and pushes everything down through `html[data-vector-native-chrome]` rules. Options for the frame lane: (a) keep the strip as is (a 40px band the boards do not draw); (b) give `NativeWindowChrome` a `variant` prop so under the flag it keeps only the transparent drag region (`left 84/zoom`, `right 138/zoom`) with `--vector-native-chrome-height: 0` and the sidebar's own top row carries the 78px inset for the lights, as the board does (`board-frame.md` sections 2 and 3); (c) change the native position for everyone. (b) is the seam; (c) is a main-process change that affects both frames. The title bar slots `#vector-titlebar-left/center/right` have no consumers in v2 mode, so they can be dropped from the Signature frame without touching the session page.

**Seam 5. Sidebar state (new store, one place).** `layout.sidebar` is forced closed by `layout-new.tsx:860` and is per server scope; `navigationVisible` is volatile; width is a raw `localStorage` key. For Signature's three states (expanded, rail, hidden) add one persisted store (for example `Persist.global("shell.sidebar")` with `{ mode, width }`, migrating `vector.navigation-width.v1` once) behind a small `useShellSidebar()` hook, and make the command `vector.navigation.toggle` (`layout-new.tsx:926`, also called from `session-side-panel.tsx:4161`) and a new `sidebar.toggle` registration drive it. Registering `sidebar.toggle` also repairs the desktop View > Toggle Sidebar item. Pinned sessions need a new persisted store too (no existing field; `Persist.global("shell.pinned")` keyed by `server + session id`).

**Seam 6. Data feeds for the new sidebar (all existing, all server-agnostic).** Projects and servers: `useGlobal().servers.list()`, `global.ensureServerCtx(conn).projects.list()` and `.sync.child(dir)` (`context/global.tsx:48-58, 146`), `layout.projects.list()` for the selected server (`context/layout.tsx:512`), `layout.home.selection` (`context/layout.tsx:273`). Sessions: `sortedRootSessions` and `projectForSession` (`pages/layout/helpers.ts`), `serverSync().session.data` (`session_working`, `permission`, `question`). Live and needs-you state across servers: `useSessionTabAvatarState` (`pages/layout/project-avatar-state.ts`), `notification.ensureServerState(key).session.unseenCount`. Tabs and drafts: `useTabs()` (`context/tabs.tsx`). Isolated agent workspaces and runs: `parallelRecords()` and `swarmRuns()` inside `NewLayout` (not exported; pass them down as props from Seam 3, or lift them into a context). Account and plan: `platform.vectorAccount` + `accountChip()` (`vector-account.ts:87`). Update: `useUpdateAction()` (`components/updater-action.tsx`; Home already reads it, line 711). Background tasks: `useBackgroundTasks()` (`features/background-tasks/use-background-tasks.tsx`).

**Seam 7. Session header and tool buttons.** `components/session/session-header.tsx:163` (`isV2 = settings.general.newLayoutDesigns`) and `pages/session.tsx:2321` (`<SessionHeader />`). Swap here for the Signature header rows (today's buttons smaller plus the Panels button, per `specs/5-app-map.md` section 5). `SessionRouteFrame` and `SessionPanelFrame` (`pages/session.tsx:340-362`) wrap the session and the error fallback and read `newLayout`; they are the place to change the stage background and radius. No titlebar portals are involved (7.4).

**Seam 8. New-session screen and Home.** `pages/new-session.tsx:97-181` and `components/session/session-new-design-view.tsx:100-120` (swap by flag; owner ruling (1): the screen follows the boards, so this is a rebuild, not today's look) and `components/session/session-new-view.tsx:13` (empty in-session state). `pages/home.tsx:252` `NewHome` is a route component: under the flag either render the Chat `view=new` screen at `/` or keep Home but with the new sidebar visible; both are a swap at `app.tsx:881` (`<Route path="/" component={...}>`) without touching other routes. The Vector Cloud button (`home.tsx:772-796`) and `/cloud` route (`app.tsx:884`) should not be carried over (1.4).

**Seam 9. Commands, shortcuts, menus.** Register the new frame's commands in one `command.register("vector-signature", ...)` next to `layout-new.tsx:915`, and keep the session command ids of section 6 callable. Add `sidebar.toggle`; decide D14 (mod+shift+e, mod+shift+l) in the same file as the existing `session.new` (`use-session-commands.tsx:408`). The menu file `desktop-menu.ts` already names `sidebar.toggle`, `session.new`, `session.previous/next`, `project.previous/next`; registering them at shell level makes those menu items work from Home too.

**Seam 10. Styles.** New tokens under `--vxs-*` in a new CSS file imported by the new frame component (not into `vector-premium.css`, which is 4,373 lines of `!important` rules keyed on `[data-vector-shell]`, `[data-vector-navigation]` and `[data-vector-main-stage]`). A Signature root that avoids those attributes is untouched by them; the shared route content (session, composer, Changes panel) is still styled by `[data-component=...]` rules scoped under `[data-vector-shell]`, so builders should check each screen with the flag on (the Chat board is the reference). `VectorThemeSync` keeps the app dark; the boards are dark only, so no light work is needed.

**Seam 11. Things to leave alone while the flag is off.** `Titlebar` legacy branch (`titlebar.tsx:417-546`), `pages/layout.tsx` and `pages/layout/sidebar-*.tsx`, the hidden legacy nav in `layout-new.tsx:7052-7314`, and the unused tab strip components are dead or near-dead; deleting them is cleanup for after v2 ships, not part of the frame lane, because tests and `index.css` rules still mention them.

### Minimum viable path for the frame lane

1. Add `shell.signature` (5.3) plus a dev-only toggle row.
2. Add `SignatureFrame` behind Seam 2, first as `NewLayout` with Seam 3's three swaps, so `NewLayout`'s controller duties keep running unchanged.
3. Build `SignatureSidebar` against `WorkspaceNavigation`'s prop contract and the feeds in Seam 6; ship the sidebar store (Seam 5).
4. Settle the title-bar variant (Seam 4) before drawing the sidebar's top row, because it fixes where the lights sit relative to the 383px column.
5. Then header (Seam 7), new-session and Home (Seam 8), commands (Seam 9). Later lanes add files and register them; they should not edit `layout-new.tsx`.
