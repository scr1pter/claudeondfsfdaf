# Tests and preview tooling that the Signature redesign touches

Written 2026-12-08 against branch `redesign` (same commit as `origin/main`). All paths are relative to the repo root. Line numbers are from this commit and will drift. Nothing here was run: the owner's running Vector app crashed when local suites ran, so this map comes from reading files only.

## 0. Summary

1. The app has no committed fake backend process. Every browser test fakes the engine inside Playwright with `page.route` (`packages/app/e2e/utils/mock-server.ts`). The web app itself runs in a plain browser from `bun run dev` (Vite, port 3000) and talks to `http://localhost:4096` in dev, or to its own origin in a production build. With nothing listening on 4096 it renders an empty shell, so a screen needs fakes to look like a board.
2. 52 of the 105 regression specs (grep for the frame hooks, section 2), the smoke specs, the timeline-stability and benchmark specs, and 3 CSS-pinning unit tests select on today's frame (sidebar, session header, composer, review panel, Settings entry, launch screen). Section 2 lists them. The `data-component`, `data-action` and `data-vector-*` hooks matter more than text, so the cheapest way to keep them green is to keep the hooks on the new elements (section 2.9).
3. Production code, not only tests, reads frame DOM: the onboarding tour (`packages/app/src/features/onboarding/spotlight-steps.ts`), `packages/app/src/pages/layout-new.tsx`, `packages/app/src/features/background-tasks/background-tasks-pane.tsx` and the launch screen. Section 2.8.
4. CI: `typecheck`, `test` (unit, e2e on Linux and Windows, engine shards, and more) and `VectorScope owner review memory UI` run on every pull request. Nothing is a required check: the `main` branch has no branch protection and there are no rulesets (GitHub API, 2026-12-08). A local `pre-push` hook runs `bun typecheck`. Section 5.
5. The boards cannot be rendered locally: each `.dc.html` loads `./support.js` (the canvas runtime), and that file is not in the repo. "Next to its board" therefore needs the live canvas, exported board images, or the literal values in `build/maps/board-frame.md`. Section 6 gives a recipe that works with fakes only, and says what to add.

## 1. What exists

### 1.1 Commands (all from `packages/app`, defined in `packages/app/package.json`)

| Script | Command | What it runs |
|---|---|---|
| `test` | `bun run test:unit && bun run test:browser` | Unit plus browser-condition tests. Not Playwright. |
| `test:unit` | `node --test ./scripts/test-unit.test.mjs && node ./scripts/test-unit.mjs` | `bun test --isolate --only-failures --preload ./happydom.ts` over `src/`. On Linux and Windows `scripts/test-unit.mjs` runs one Bun process per file; on macOS one process over `./src`. 291 test files under `src/` (counted 2026-12-08). Needs `node` on PATH (this Mac has none). |
| `test:browser` | `bun test --isolate --conditions=browser --preload ./happydom.ts ./test-browser` | 24 files, happy-dom, real Solid reactivity. |
| `test:e2e` | `playwright test` | `packages/app/playwright.config.ts`: `testDir ./e2e`, ignores `performance/**` and `public-share-viewer.spec.ts`. 105 files in `e2e/regression/`, 3 in `e2e/smoke/` plus `e2e/smoke.spec.ts`. |
| `test:e2e:viewer` | `playwright test --config e2e/public-viewer.playwright.config.ts` | Builds `packages/web` and serves the public share viewer. Unrelated to the frame. |
| `test:stability` | `bun test ./e2e/performance/unit/visual-stability.test.ts && playwright test --config e2e/performance/timeline-stability/playwright.config.ts` | 13 timeline-stability specs, one worker. |
| `test:bench` | `bun test ./e2e/performance/unit && playwright test --config e2e/performance/playwright.config.ts` | Navigation and timeline benchmarks (5 specs in `e2e/performance/timeline/`). Runs only with `VECTOR_PERFORMANCE=1` in the main config. |
| `typecheck` / `typecheck:e2e` | `tsgo -b` / `tsgo -p e2e/tsconfig.json` | `e2e/tsconfig.json` lists specs by name (about 50 regression specs, all of `utils/**`). A new spec that should be type-checked has to be added to its `include`. |
| `build`, `serve` | `vite build`, `vite preview` | Production web build. `build:phone` builds the separate phone app (`src/phone`). |

Other app tests that matter to a redesign: `packages/ui` and `packages/session-ui` each run `bun test src --only-failures` (turbo task `@vectordevai/ui#test`, `@vectordevai/session-ui#test`). `packages/session-ui/src/v2/components/session-review-v2.*` is the review panel the specs select.

### 1.2 Test layers

- Pure unit tests (most of the 291): models, reducers, i18n. A frame rewrite does not touch them.
- DOM unit tests (6 `.test.tsx` files): `src/components/dialog-share-session.test.tsx`, `src/components/dialog-select-plugins.test.tsx`, `src/pages/session/composer/session-permission-dock.test.tsx`, `src/components/settings-v2/memory-backup.test.tsx`, `src/features/background-tasks/computer-card.test.tsx`, `src/features/vectorscope/local-fix-panel.test.tsx`. All mount one dialog or card, not the frame.
- Source-reading tests: they read source or CSS text and assert on it. Listed in 2.7.
- Fixture pages (`e2e/fixtures/*.html` + `.jsx`/`.tsx`): mount one real component with stand-in bridges and the real `src/index.css` and `src/vector-premium.css`. Section 3.3.
- Playwright specs with a faked engine: the bulk.

## 2. Tests that select on today's DOM

If the frame is replaced, these break unless the new elements keep the same hooks, roles and names. "Pinned values" means the test asserts a computed style or a copy string that the boards may change.

### 2.1 Sidebar (`WorkspaceNavigation`, `packages/app/src/components/workspace-navigation.tsx`; sidebar shell `packages/app/src/pages/layout-new.tsx`)

| Selector or name | Files (line) |
|---|---|
| `[data-vector-navigation]` | `e2e/regression/navigation-update.spec.ts:19` (screenshots the element), `e2e/regression/native-window-chrome.spec.ts` (stylesheet fixture), `src/features/onboarding/spotlight-steps.ts:217,233,340` |
| `[data-vector-nav-footer]` | `e2e/regression/navigation-update.spec.ts:12`. Every test there works inside the footer: account chip, Help, Settings, Update. |
| `[data-vector-account-chip]`, `[data-vector-account-plan]` | `e2e/regression/navigation-update.spec.ts:97,110,114`. Pinned copy: `Ana · Free/Plus/Pro/Max/Ultra`, accessible name `Account: Ana Diaz, Ultra plan. Open account settings`, `Sign in to Vector`, `Finish signing in in your browser`, text `Vector workspace`. Board's account row reads "You · Codium Max" (README), so the copy changes. |
| `[data-vector-update]`, `[data-vector-update-spinner]`, button `Restart to update to Vector 1.99.110`, `Updating to Vector 1.99.110`, dialog `Restart to update`, status text, animation name `vector-update-spin` | `e2e/regression/navigation-update.spec.ts` (9 uses), `e2e/regression/settings-workspace.spec.ts:108` |
| Button `Settings` (exact) in the sidebar | 18 specs: `connected-tools`, `deep-research`, `hands-journey`, `hands-onboarding`, `hands-settings`, `hands-smoke`, `home-update`, `learned-about-you`, `memory-documents`, `navigation-update`, `playbooks-settings`, `repository-trust-settings`, `retired-appearance-launch`, `settings-server-menu`, `settings-workspace`, `subagent-limits`, `vector-local`, `vectorscope-settings` (all `e2e/regression/*.spec.ts`). Most open Settings through `page.getByRole("button", { name: "Settings", exact: true }).click()`. If the new footer drops the gear (board: Help and Settings stay in the account row, so it should stay) every one of these needs the account menu path. |
| Button `Help`, dialog `Vector help` with a `Settings` row showing `⌘,` | `e2e/regression/navigation-update.spec.ts` |
| `[data-vector-nav-home]` | `e2e/regression/followup-steer-queue.spec.ts:90,150`, `e2e/regression/settings-workspace.spec.ts:125`, tour step `spotlight-steps.ts:225` |
| `[data-vector-nav-item]` (font size 13px, colour `rgb(168, 168, 168)`) | `e2e/regression/workspace-global-tabs.spec.ts:53,54`. Pinned values. |
| `[data-vector-nav-coordinated-runs]` | `e2e/regression/swarm-stop.spec.ts:118` |
| `[data-vector-mode-switch]` button `editor` ("Agent / Editor" switch) | `e2e/regression/vector-tab-toggle.spec.ts:75`, `e2e/regression/editor-codespace-providers.spec.ts:78`, tour `spotlight-steps.ts:282`. Whether the Agent / Editor switch survives is open in the app map. |
| `[data-vector-floating-sidebar-toggle]`, `[data-vector-shell]`, `[data-vector-native-chrome]`, `[data-vector-native-window-chrome]`, `[data-vector-native-window-drag]` | `e2e/regression/native-window-chrome.spec.ts`. This spec builds its own HTML around `src/components/native-window-chrome.css` and `native-window-chrome-layout.ts`; it breaks only if those two files change (40 px macOS bar, 84 px left inset, 138 px Windows right inset). The `board-frame.md` header places the traffic lights inside the board window, so the inset may change. |
| Button `New workspace`, dialog `New isolated agent`, `[data-vector-host-locally-tile]` | `e2e/regression/agent-launcher.spec.ts:56,61`, `host-locally.spec.ts:183-202`, `external-agent-model.spec.ts` |
| `[data-slot="titlebar-tabs"]`, `[data-titlebar-tab-slot]`, `[data-titlebar-tab-title]` | Asserted absent in `workspace-global-tabs.spec.ts:47`, `agent-launcher.spec.ts:54`, `external-agent-chat.spec.ts:203`; asserted present in `remote-tab-busy.spec.ts:36,39,40`. Source `src/components/titlebar-tab-strip.tsx`. |

Sidebar session rows are not selected by any spec (specs go to the URL `/<base64 directory>/session/<id>` directly), so a new row design costs no test except through `home-session-row` below.

### 2.2 Session header (`packages/app/src/components/session/session-header.tsx`, styles in `packages/app/src/vector-premium.css`)

| Selector or name | Files (line) |
|---|---|
| `[data-vector-session-title]` (14px, weight 500, `rgb(232, 232, 232)`) | `e2e/utils/waits.ts:11` (`expectSessionTitle`, used by about 15 specs as the "session page is ready" gate; it also accepts `heading` with the title as a fallback), `e2e/regression/workspace-global-tabs.spec.ts:55-57` (pinned values), `e2e/regression/subagent-child-navigation.spec.ts:24,43`, `e2e/performance/timeline/home-tab-navigation-benchmark.spec.ts:26,34`, `src/components/session/branch-chip-style.test.ts` |
| `[data-vector-session-header]` | `e2e/regression/subagent-child-navigation.spec.ts:26`; production code `layout-new.tsx:946` |
| `[data-vector-session-controls]` | `e2e/regression/cloud-home-only.spec.ts:17` (asserts no `Vector Cloud` button in a task header) |
| Button `Toggle review` | `e2e/regression/review-line-comment.spec.ts:84,154`, `review-image-flash.spec.ts:140`, `cloud-home-only.spec.ts:18`, `subagent-child-navigation.spec.ts:27`, `e2e/smoke/session-review-navigation.spec.ts:24`, `e2e/performance/timeline/session-tab-switch-benchmark.spec.ts:131`, `session-timeline-benchmark.spec.ts:192`. The board header has a Changes button; keep the accessible name `Toggle review` on it or change eight call sites. |
| `[data-vector-bg-tasks-launch]` (Tasks button) and region `Background tasks` | `e2e/utils/multiagent.ts:272,273` (used by every multi-agent spec: `background-tasks-*`, `isolated-subagent`, `stop-helpers`, `subagent-limits`, `race`, `workflow-*`), `hands-journey.spec.ts:794`, `hands-run.spec.ts:487`, `src/features/background-tasks/computer-dot-style.test.ts` |
| Branch chip hooks `data-vector-session-branch`, `data-vector-branch-picker`, `data-vector-session-status`, `data-vector-session-tool`, `data-vector-session-count`, `data-vector-session-route` | Only in `src/components/session/branch-chip-style.test.ts` and `computer-dot-style.test.ts` (2.7) |

### 2.3 Composer (`packages/app/src/components/prompt-input.tsx`, docks in `packages/app/src/pages/session/composer/`)

| Selector or name | Files |
|---|---|
| `[data-component="prompt-input"]` (the text field; 15 files; `workspace-global-tabs.spec.ts` also pins font size 15px) | `e2e/utils/multiagent.ts:258`, `cloud-home-only`, `codium-image-routing`, `composer-handoff`, `deep-research`, `first-run-free-model`, `hands-asks`, `hands-journey`, `hands-mention`, `learned-about-you`, `prompt-thinking-level`, `subagent-child-navigation`, `vector-local`, `workspace-global-tabs`, `e2e/performance/timeline/first-navigation-benchmark.spec.ts:52` |
| `[data-component="session-composer"]` and `[data-component="session-new-composer"]` (set at `prompt-input.tsx:2097`) | `deep-research.spec.ts:487,506`, `free-models.spec.ts:174`, `model-picker.spec.ts:145`, `plugin-oauth.spec.ts:64`, `prompt-thinking-level.spec.ts:57`, `session-request-docks.spec.ts:39,99`, `first-navigation-benchmark.spec.ts:47,52` (the new-session screen) |
| `[data-action="prompt-submit"]` | `e2e/utils/multiagent.ts:262` |
| `[data-action="prompt-model"]` | `model-picker`, `free-models` (12 uses), `first-run-free-model`, `codium-image-routing`, `plugin-oauth`, `vector-local` |
| `[data-action="prompt-mode"]`, `prompt-execution-mode`, `prompt-model-variant`, `prompt-agent`, `prompt-local-pill`; `[data-component="prompt-mode-menu"]`, `prompt-agent-control`, `prompt-model-control`, `prompt-variant-control` | `hands-asks`, `editor-codespace-providers`, `deep-research` (5 uses of `prompt-execution-mode`), `vector-local`, `prompt-thinking-level`, `free-models` |
| Model popover: `[data-option-key]` (31 uses), `[data-model-section]` (27), `[data-model-section-toggle]` (12), `[data-component="menu-v2-item"]` | `model-picker.spec.ts` (24 uses of the group), `free-models.spec.ts` (21), `hands-onboarding.spec.ts`, `account-settings.spec.ts`, `external-agent-model.spec.ts`. The board's model popover is a new design; these specs read sections, rows and keys, so keep `data-model-section` and `data-option-key` on its sections and rows. |
| Docks above the composer: `[data-component="dock-prompt"]`, `session-followup-dock`, `session-followup-row`, `session-question-dock`, `session-todo-dock`, `session-composer-region`, `session-interrupted-dock`, `question-minimized-dock` | `session-request-docks`, `followup-steer-queue`, `connected-tools`, `hands-asks`, `hands-journey`, `isolated-subagent`, `subagent-child-navigation`, `workflow-permission`, `session-todo-dock-navigation`, `background-tasks-controls`, `src/pages/session/composer/session-permission-dock.test.tsx` |
| Slash menu `[data-slash-id="vector.preview.open"]` | `e2e/regression/cloud-home-only.spec.ts:~46` |
| Toasts `[data-component="toast"]`, `toast-v2` | `e2e/utils/multiagent.ts:267` |

### 2.4 Panels (side panel, review, terminal, browser, Tasks)

| Selector or name | Files |
|---|---|
| `#review-panel`, `[data-component="session-review-v2"]`, `[data-slot="session-review-v2-list"]`, `[data-slot="session-review-v2-file-row"]`, buttons `Next file`, `Open diff for <name>` | `e2e/smoke/session-review-navigation.spec.ts:26,27`, `review-image-flash.spec.ts:141,156`, `review-line-comment.spec.ts`, `e2e/performance/timeline/session-tab-switch-probe.ts:20-35`, `session-timeline-benchmark.spec.ts:193,221`, `timeline-test-helpers.ts:149`, `home-tab-navigation-benchmark.spec.ts:83`, `src/pages/session/use-session-hash-scroll.test.ts`. Board "Changes: today's panel, kept" says the panel stays, so these should survive if the id and slots stay. |
| `[data-vector-codespace]` (editor), `.monaco-editor` | `vector-tab-toggle.spec.ts:62`, `editor-codespace-providers.spec.ts:80`, `external-agent-chat.spec.ts:218`, `native-window-chrome.spec.ts` |
| `[data-component="terminal"]` | `terminal-hidden`, `terminal-tab-switch`, `host-locally`, `src/pages/session/helpers.test.ts` |
| `[data-vector-browser-panel]`, `[data-vector-browser-secondary]`, button `Reload page`, no `Publish` | `e2e/regression/cloud-home-only.spec.ts:51-59` (browser panel top bar; the browser boards A/B/C redraw it) |
| `[data-vector-external-agent-workspace]`, `[data-vector-agent-conversation]`, `[data-vector-agent-dashboard*]` | `external-agent-chat`, `external-agent-model`, `external-agent-rules`, `agent-dashboard-visibility` (stylesheet fixture around `src/features/agents/agent-dashboard.css`) |

### 2.5 Home, Cloud, Settings, launch screen

| Selector or name | Files |
|---|---|
| `[data-vector-home-overview]`, `[data-vector-home]`, `[data-vector-home-update]`, `.vector-home-heading__actions`, heading `first steps`, buttons `Keep building`, `Skip tour`, `Use my own API key →` | `e2e/smoke.spec.ts:33` (the only non-timeline smoke), `e2e/regression/home-update.spec.ts:10,34,52`, `first-run-free-model.spec.ts`. Home becomes the Chat board's `new` state (owner ruling 1), so these are rewritten, not patched. |
| `[data-component="home-session-row"]` | `e2e/performance/timeline/home-tab-navigation-benchmark.spec.ts:13`, `session-tab-flash.spec.ts:56` |
| Button `Vector Cloud`, `[data-vector-cloud-home]`, `[data-vector-cloud-card]`, `.vx-cloud-launch` | `e2e/regression/cloud-home-only.spec.ts:30-37`. The deploy console is deleted (owner ruling 2) but the cloud computer, cloud workspaces and cloud agents stay, so keep this reachable or rewrite the spec to the new entry. |
| `.settings-v2-workspace`, `.settings-v2`, `.settings-v2-servers-row`, `.settings-update-indicator`, roles `tab`/`complementary` named `Settings categories`, searchbox `Search settings`, button `Back` | `settings-workspace.spec.ts`, `settings-server-menu.spec.ts`, 17 specs total (grep `settings-v2`). Pinned copy: the removed page names (`Project rules`, `Appearance`, `Editor`, `Chat`, `Voice`, `Personalization`) and `Updates & about`. The board has General, Models, Account and More pages; expect page names to move. Also asserts the settings workspace fills the viewport (`settings-workspace.spec.ts:50`). |
| `#vector-launch` (the glass launch overlay) must be absent before screenshots | `navigation-update`, `cloud-home-only`, `home-update`, `free-models`, `plugin-oauth`, `account-settings`; unit `src/features/launch/launch-host.test.ts`, `launch-inject.test.ts` read `src/features/launch/launch-screen.html` and the desktop icons. |

### 2.6 Timeline (transcript). Probably survives, listed because it is the largest group

37 files select on `[data-timeline-row]`, `[data-timeline-part-id]`, `[data-timeline-part-ids]`, `[data-timeline-key]`, `[data-message-id]`, `.scroll-view__viewport`, `[data-component="tool-status-title"]` (aria-label `Explored`), `[data-slot="collapsible-trigger"]` and role names such as `Jump to latest`, `Load details`, `Show earlier steps`. They are: all 13 files in `e2e/performance/timeline-stability/`, `e2e/performance/timeline/*probe.ts` and benchmarks, 13 `e2e/regression/session-timeline-*.spec.ts`, `e2e/smoke/session-timeline.spec.ts`, `hands-journey`, `isolated-subagent`, `workflow-progress`, `e2e/utils/visual-stability/probe.ts`. The row component is `src/pages/session/timeline/message-timeline.tsx`. The boards redraw the transcript (see `board-frame.md` section on the transcript), so if the row markup is rebuilt, keep these data attributes. The stability specs also measure layout shift of those rows (`e2e/utils/visual-stability.ts`), so a redesign that moves rows during streaming fails them even when selectors match.

### 2.7 Source and CSS reading unit tests

| Test | What it pins |
|---|---|
| `src/components/session/branch-chip-style.test.ts` | Mounts a header markup copy, loads `src/vector-premium.css` and `src/components/session/branch-picker.css`, asserts the branch chip's computed colours. Breaks when the header CSS is replaced. |
| `src/features/background-tasks/computer-dot-style.test.ts` | Loads `src/vector-premium.css` and `src/features/background-tasks/background-tasks.css`, asserts the compact header (width at or below 1100 px) hides the Tasks label and keeps the dot and count. |
| `src/security-policy.test.ts` | `packages/app/index.html` must keep the CSP strings; `src/entry.tsx` must keep the E2E hook inside `import.meta.env.DEV`. A new `index.html` must keep both. |
| `src/theme-preload.test.ts` | Reads `public/vector-theme-preload.js`. |
| `src/features/cloud/cloud-naming.test.ts` | Scans every `.ts`/`.tsx` under `src` for the strings `Cloud Services` and `→ Integrations`. New copy must not use them. |
| `src/features/computer/brand-guard.test.ts` | Scans app, desktop, session-ui and ui source for the feature's name written outside `packages/schema/src/hands.ts`. New board copy must use the schema constant or an i18n key. |
| `src/i18n/free-models-copy.test.ts`, `src/features/agents/host-locally-model.test.ts`, `src/pages/session/composer/session-permission-dock.test.tsx` | Read copy files or fixtures by path; they follow the copy, not the layout. |
| `src/features/onboarding/spotlight-steps.test.ts` | Checks the tour's Settings tab selectors against the settings registry. |
| `src/components/native-window-chrome-layout.test.ts`, `src/components/titlebar-*.test.ts`, `src/context/layout.test.ts`, `src/pages/layout/helpers.test.ts` | Pure logic; they break only if the functions change. |

### 2.8 Production code that reads frame DOM

Replacing the frame without keeping these breaks behaviour that no test covers:

- `src/features/onboarding/spotlight-steps.ts:57-361`: tour targets `[data-vector-home-overview]`, `[data-vector-home] .vector-home-heading__actions button[data-variant=...]`, `[data-component="home-session-search"]`, `[data-component="session-new-composer"], [data-component="session-composer"]`, `[data-component="prompt-input"]`, `[data-action="prompt-project|prompt-model|prompt-mode|prompt-model-variant|prompt-execution-mode|prompt-mic|prompt-attach|prompt-submit"]`, `[data-vector-navigation]`, `[data-vector-nav-home]`, `[aria-label="Find in repository"]`, `[data-vector-project-heading]`, `[data-tour="nav-new-workspace|nav-browser|nav-pull-requests|nav-mcp|nav-plugins|nav-github|nav-gitlab"]`, `[data-vector-workspace-list] [data-vector-workspace-row]`, `[data-vector-mode-switch] button:last-child`, `[data-vector-report-bug]`, `[data-vector-cloud-home]`, `[data-cloud-console] .cloud-sidebar`. The last one points at the deleted deploy console and is dead after ruling 2. The app map says the tour is replaced by the Walkthrough (a welcome card and four stops).
- `src/pages/layout-new.tsx:946-948` (`[data-vector-session-header]`, `[data-vector-main-stage]`), `:3240` (`[data-vector-shell]`), `:3697` (composer hooks for focus rules).
- `src/features/background-tasks/background-tasks-pane.tsx:185,261-265` (`[data-component="session-prompt-dock"]`, `[data-vector-session-conversation] [data-session-title]`).
- `src/pages/session/session-side-panel.tsx:4901-4910` (`[data-component="file-search"]`, `.vector-bg-tasks`, `#review-panel [data-component="session-review-v2"][data-view="file"]`), `src/pages/session/composer/session-question-dock.tsx:143,190`.

### 2.9 Recommendation for the rewrite

- Keep every hook in the lists above on the new element that plays the same role (`data-vector-*`, `data-component`, `data-action`, `data-slot`, `#review-panel`, accessible names `Settings`, `Toggle review`, `Help`). That keeps most of the 105 regression specs green with no edit (the 52 that touch the frame only through these hooks).
- The specs that must be rewritten because the board changes what they assert: `workspace-global-tabs.spec.ts` (pins 13px/14px/15px type and nav colours), `navigation-update.spec.ts` (footer, chip copy, screenshots), `smoke.spec.ts` and `home-update.spec.ts` (Home becomes the new-session board), `settings-workspace.spec.ts` (page list), `cloud-home-only.spec.ts` (entry point), `native-window-chrome.spec.ts` (only if the inset changes), `branch-chip-style.test.ts` and `computer-dot-style.test.ts` (header CSS).
- Do not make a spec depend on an element the owner might still cut. The owner prefers fewer controls; the controls most likely to move are the gear (`Settings`), the Agent / Editor switch and the global tab strip.

## 3. How e2e starts the app and its backend

### 3.1 Frontend

`packages/app/playwright.config.ts` has a `webServer` block:

- Default: `bun run dev -- --host 0.0.0.0 --port 3000` (Vite dev server from `packages/app`, config `vite.config.ts` plus `vite.js`). `reuseExistingServer` is true outside CI, so a dev server you already started on 3000 is reused.
- With `PLAYWRIGHT_PREVIEW=1`: `bunx vite preview --config e2e/vite.config.ts --outDir dist-e2e --host 127.0.0.1 --port 3000`. That needs a prior `bunx vite build --config e2e/vite.config.ts`, which builds the app plus every `e2e/fixtures/*.html` into `dist-e2e` (the `VectorScope owner review memory UI` workflow does this).
- Env passed to the server: `VITE_VECTOR_SERVER_HOST` (default `127.0.0.1`) and `VITE_VECTOR_SERVER_PORT` (default `4096`). Browser base URL `http://127.0.0.1:3000`; override with `PLAYWRIGHT_PORT`, `PLAYWRIGHT_BASE_URL`.
- CI: 5 workers by default, 1 worker in the `e2e` job (`PLAYWRIGHT_WORKERS=1`), 2 retries, `forbidOnly`. Locally: workers auto, no retries. Projects: one, `chromium` (Desktop Chrome, 1280x720 unless a spec resizes; timeline specs use 1400x900). Timeout 60 s per test, 10 s per expect.

### 3.2 Backend: there is none, it is faked in the page

`packages/app/e2e/utils/mock-server.ts` (352 lines) exports `mockVectorServer(page, config)`. It registers one `page.route` regex that matches, on both the app origin and `http://<any host>:4096`, these paths: `/provider /path /project /project/current /agent /vcs /session /session/status /session/:id[/children|diff|message|todo] /global/event /event /global/health /permission /question /file /file/content /pty /config /global/config /mcp /skill /command /lsp /formatter /vcs/status /vcs/diff /experimental/*` and the session action posts. Everything else on those ports answers `{}`. It returns JSON with `access-control-allow-origin: *` and serves SSE for `/global/event` and `/event` (events in the config, otherwise a comment line). Config keys: `directory`, `project`, `provider`, `sessions`, `pageMessages`, `events`, `directoryEvents`, `sessionStatus`, `permissions`, `questions`, `todos`, `fileList`, `fileContent`, `vcsDiff`, `vcsStatus`, `capabilities`, `globalConfig`, `directoryConfig`, `mcpStatus`, `taskList`, `taskRoute`, `workflow`, `onRequest`, `messageDelay`. It returns a capture object of what the app posted.

Related helpers: `e2e/utils/sse-transport.ts` (a controllable SSE channel for live events), `e2e/utils/multiagent.ts` (multi-agent fixtures and locators), `e2e/utils/fake-computer.ts` (injects a scripted computer bridge; the app only honours `window.__vectorE2E.computer` when `import.meta.env.DEV`, `src/entry.tsx`), `e2e/performance/timeline-stability/fixture.ts` (`setupTimeline`: a full session with messages, tool parts, status events, a 1400x900 viewport; the best ready-made "session screen with fake data"), `e2e/smoke/session-timeline.fixture.ts` (a long history), `e2e/performance/timeline/session-timeline-stress.fixture.ts`.

Specs seed `localStorage` before load (`page.addInitScript`):
- `vector.onboarding.v1` = `{"tour":true,"dismissed":true}` hides the first-run checklist and tour.
- `vector.global.dat:server` = `{"projects":{"local":[{"worktree":"<dir>","expanded":true}]},"lastProject":{"local":"<dir>"}}` puts a project in the sidebar.
- `settings.v3` = `{"general":{...}}`. The old `newLayoutDesigns` flag is now always true (`src/context/settings.tsx:331`), but specs still write it.
- `vector.window.browser.dat:tabs` seeds session tabs.

Routes (`src/app.tsx:874-893`): `/` Home, `/<base64url directory>/session/<id>` a session (use `base64Encode` from `@vectordevai/core/util/encode`), `/<base64url directory>/session` a new session in that project (the `session-new-composer` screen), `/new-session` a draft, `/cloud` Vector Cloud, `/server/:serverKey/session/:id`.

### 3.3 Can the web app run in a plain browser, without the desktop app and without real external hosts?

Yes for the frontend, with these facts:

- It needs no Electron. `src/entry.tsx` builds a `web` platform (no `window.api`, no updater, no account bridge, no native chrome, no computer bridge). The desktop-only parts of the frame therefore do not show in a browser: the update button, the account chip's plan (`navigation-update` uses a fixture for it), the native 40 px title bar and traffic-light inset (`nativeWindowChromeLayout` returns nothing for `platform: "web"`), native vibrancy behind the sidebar.
- Backend address: in `vite dev` the app connects to `http://${VITE_VECTOR_SERVER_HOST ?? "localhost"}:${VITE_VECTOR_SERVER_PORT ?? "4096"}` (`src/entry.tsx:141-146`). In a production build (`vite build`/`preview`) it connects to its own origin. Health checking is disabled (`disableHealthCheck`).
- With no backend at that address the shell loads and shows its disconnected or empty state. A screen that looks like a board needs a project, a provider and a session. Only Playwright can supply those today (route interception); there is no standalone fake server file.
- Network leaks with fakes only: unmatched requests go to the real network. Known ones at start-up are the release-notes fetch to the product site (`src/context/highlights.tsx:12`, only when the desktop allows it) and any `https:` host the CSP allows (`connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:*`, `index.html`). Abort every non-local request in the harness (section 6 does).
- A real engine would also serve the app (`vector web`, or `bun run --conditions=browser ./src/index.ts serve --port 4096` from `packages/engine`, per `packages/app/AGENTS.md`). Do not use it for visual checks: it reads and writes real session data and can call real model providers.
- Fixture pages: `e2e/fixtures/<name>.html` is served by the dev server at `http://127.0.0.1:3000/e2e/fixtures/<name>.html?<query>`. Each mounts one real component with stand-ins. Of interest: `navigation-update` (the real `WorkspaceNavigation` sidebar footer with stand-in updater, account and plan bridges; query `?updater=ready&account=signed-in&plan=vector-100`), `home-update`, `account-settings`, `teams`, `everywhere-*`, `vault-sections`, `remote-phone`, `support-report`, `github-agents`, `vectorscope-*`. A Signature screen that is one component can follow this pattern, with no fake server at all.

## 4. Local web build and preview, with what each needs

Prerequisites: `bun 1.3.14` (`package.json` `packageManager`), dependencies installed (`bun install` at the repo root; this worktree already has `node_modules`). `node` is needed by `test:unit` (it starts with `node --test`) and CI's Playwright jobs install it; this Mac has none, so whether `bunx playwright` runs under Bun alone is unverified. Playwright browsers are not installed on this Mac (`~/Library/Caches/ms-playwright` is absent); `bunx playwright install chromium` downloads a browser build, or use the installed Chrome with `channel: "chrome"`.

Commands, from `packages/app`:

| Goal | Command | Needs |
|---|---|---|
| Dev server for visual checks | `VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096 bun run dev -- --host 127.0.0.1 --port 3000` | Nothing else. Default `vite.config.ts` binds `0.0.0.0` with `allowedHosts: true`, so pass `--host 127.0.0.1` on a shared network. First load optimises many dependencies (monaco, codemirror, three, transformers) and is slow and memory-heavy. Hot reload works on CSS and Solid components. |
| Production build, as the owner ships the web build | `bunx vite build` (output `packages/app/dist`) then `bunx vite preview --host 127.0.0.1 --port 3000` | Backend at the page origin (preview serves static files only, so a fake must answer on the same origin; Playwright interception covers it). Slow. |
| Build with fixture pages, as CI does | `bunx vite build --config e2e/vite.config.ts`, then `bunx vite preview --config e2e/vite.config.ts --outDir dist-e2e --host 127.0.0.1 --port 3000` (or `PLAYWRIGHT_PREVIEW=1 bunx playwright test ...`) | Same. |
| Phone app | `bun run build:phone` | Not part of the redesign. |

The dev and build setup compiles the launch screen and the theme preload into `index.html` (`vite.js`), enforces a hash-based inline-script CSP (`content-security-policy.js`), and honours `VECTOR_CHANNEL` (`dev`, `beta`, `prod`; default `dev`). Tailwind is the Vite plugin. The only app source of design tokens today is `src/index.css` and `src/vector-premium.css`; the redesign adds `--vxs-*` tokens.

Heavy runs and this Mac: the owner's memory note says local suites crashed the Vector app. A Vite dev server plus one headless Chrome is lighter than a suite but not free. Run it with Vector closed, or on another computer.

## 5. How CI gates pull requests

Workflows in `.github/workflows/` that run app tests, and when:

| Workflow (job) | Trigger | What it runs for the app |
|---|---|---|
| `typecheck.yml` (`typecheck` matrix app, cloud, desktop, engine; `vectorscope-eval`) | push to main, PR to main | `bun typecheck` per package (`tsgo -b`). PR checks list more typecheck jobs for core, schema, relay, web, api and others from other workflows. |
| `test.yml` job `unit (linux)` and `unit (windows)` | push to main, every PR | `bun turbo test --filter='!@vectordevai/engine'`, which runs the `test` script of `app` (unit plus browser-condition), `ui`, `session-ui`, `core` and others. About 10 minutes on Linux. Also desktop computer-use tests. |
| `test.yml` job `e2e (linux)` and `e2e (windows)` | push to main, every PR | `bun --cwd packages/app test:e2e` with `CI=true`, `PLAYWRIGHT_WORKERS=1`; 45-minute limit, then `test:e2e:viewer` (30 minutes). Runs the dev server (not preview). Last PR run: Linux 36 min, Windows 33 min. Does not run `performance/**`. |
| `scope-app-validation.yml` (`VectorScope owner review memory UI`) | push to main, every PR | App unit tests for VectorScope, `bun typecheck`, `bun run typecheck:e2e`, the two `test-browser` controllers, `bunx vite build --config e2e/vite.config.ts` (compiles the app and all fixtures), then five VectorScope Playwright specs. |
| `connect-app-validation.yml`, `scope-ui-validation.yml`, `github-desktop-validation.yml` | push to main only | Focused Playwright runs (`connected-tools`, `directory-review`, `remote-phone`; `vectorscope-settings`). |
| `vector-codium.yml` | push to `main` and `codium*` branches | Picks Codium specs by path and by what the branch changed since main, then runs them. |
| `vector-everywhere.yml`, `vector-workspaces.yml`, `vector-free-models.yml`, `vector-at-mention.yml`, `vector-sharing.yml`, `vector-hosted-ci.yml` | PR with path filters | Run when their paths change; `vector-everywhere.yml` includes `packages/app/src/components/settings-v2/everywhere*`. |
| `test.yml` manual inputs `hands_ui`, `production_benchmark`, `hands_benchmark` | `workflow_dispatch` only | `hands-*.spec.ts`; the production navigation benchmark (`PLAYWRIGHT_PREVIEW` style run with `VECTOR_PERFORMANCE=1`). `test:stability` is not in CI. |
| `vector-desktop-release.yml` | tag `v*` | Builds and tests the desktop release; the app's tests run there too. |

Required or not: `GET /branches/main/protection` answered "Branch not protected" and `GET /rulesets` returned an empty list (2026-12-08), so no check is required and merging is not blocked by CI. In practice every PR shows about 60 checks (PR 188 listed `unit (linux/windows)`, `e2e (linux/windows)`, `typecheck (...)`, `VectorScope local review (linux)`, 8 Linux and 18 Windows engine shards, and others). The owner's flow treats them as the gate. Other gates:

- `.husky/pre-push` runs `bun typecheck` (turbo, all packages) and checks the Bun version.
- Playwright runs `forbidOnly` in CI.
- `e2e/tsconfig.json` only type-checks the specs it lists; a spec outside that list is not type-checked by CI.
- Redesign PRs that edit `packages/app/src/**` also trigger `unit` and `e2e` on both OSes, so run time per push is about 40 minutes. Large selector churn will fail many specs at once: update them in the same PR as the markup change.

## 6. Verification loop

Goal: render one Signature screen in a browser at the board's window size, beside the board, with fakes only.

### 6.1 Sizes

From `canvas/canvas.json` and `build/maps/board-frame.md` line 118 and `specs/5-app-map.md` line 193:

- Earlier boards (`Chat`, `Settings-General`, `Settings-Models`, `Settings-Account`: artboard 1440 x 960; `Main`: 1440 x 960 and `Sidebar`: 1440 x 1000, both superseded): window `max-width 1360px; min-height 860px` (`board-frame.md` line 118 for Chat; the Settings boards were not read for this map), so use a 1360 x 860 viewport.
- Whole-app boards (artboard 1600 x 1000, window 1520 x 900, sidebar 264, stage 1256): viewport 1520 x 900.
- The board canvas is dark only; use `colorScheme: "dark"`.

### 6.2 Where the board comes from (the gap)

`canvas/*.dc.html` cannot be opened as a page: each loads `./support.js` (the canvas runtime that defines `DCLogic` and `<x-dc>`), and `support.js` is not in the repo (`find` over the repo returns nothing). Three ways to get the board image, in order of preference:

1. Export once, commit. The owner (or an agent with canvas access) exports each board in each state as a PNG at the window size and commits it to `docs/vector/design/signature/canvas/png/<Board>-<tweak values>.png`. Then any computer can compare. This is the recommended addition; it needs the owner's canvas, which is private (`README.md` gives the artifact id).
2. Live canvas in a second window: the claude.ai artifact named in `docs/vector/design/signature/README.md`, with the Tweaks set to the state under test. Works for the owner and for agents with browser access to the owner's session; not for builders on other computers.
3. Numbers instead of pixels: `build/maps/board-frame.md` quotes literal values from the board markup (sizes, colours, fonts, radii). Assert them against `getComputedStyle` in the harness (6.4). Works anywhere, catches spacing and colour drift, misses glyph and icon drawing.

Lead worth checking (not verified by me): the canvas artifact serves its own `support.js`; an agent with the artifacts connector could fetch it with `list_files` and `read_file`, save it beside the boards (do not commit if the owner objects), and render each `.dc.html` locally in a browser. If that works, commit `support.js` into `canvas/` and the recipe in 6.3 gets a real board pane.

### 6.3 Recipe (Playwright library script, no test runner, no real network)

Save as `packages/app/e2e/tools/signature-shot.ts` (outside `testMatch`, so no suite picks it up) when a builder implements the redesign. It is a recipe, not committed by this map:

```ts
// bun e2e/tools/signature-shot.ts <home|session|new> <width> <height> <out.png> [flagKey=value ...]
import { chromium } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"

const [view = "session", w = "1520", h = "900", out = "shot.png"] = process.argv.slice(2)
const directory = "C:/Vector/Signature"
const sessionID = "ses_signature"
const base = process.env.APP_URL ?? "http://127.0.0.1:3000"

// channel "chrome" uses the installed Chrome and downloads nothing.
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
const context = await browser.newContext({
  viewport: { width: Number(w), height: Number(h) },
  deviceScaleFactor: 1,
  colorScheme: "dark",
  reducedMotion: "reduce", // freezes the board's breathing and orbit animations
  locale: "en-US",
})
// Fakes only: abort everything that is not this machine. Page routes registered below win over this one.
await context.route(
  (url) => !["127.0.0.1", "localhost"].includes(url.hostname),
  (route) => route.abort(),
)
const page = await context.newPage()
await mockVectorServer(page, {
  baseURL: base,
  directory,
  project: { id: "proj_sig", worktree: directory, vcs: "git", name: "vector-core" },
  provider: { all: [], connected: [], default: {} },     // swap in a provider with models for the picker states
  sessions: [{ id: sessionID, title: "Warn on review model evidence", directory, projectID: "proj_sig", time: { created: 1, updated: 1 } }],
  pageMessages: () => ({ items: [] }),                      // reuse messages from e2e/performance/timeline-stability/fixture.ts for a full transcript
})
await page.addInitScript((dir) => {
  localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
  localStorage.setItem("vector.global.dat:server", JSON.stringify({ projects: { local: [{ worktree: dir, expanded: true }] }, lastProject: { local: dir } }))
  // The Signature flag key goes here once it exists (build plan: `shell.signature`); see src/context/settings.tsx.
}, directory)
const path = view === "home" ? "/" : view === "new" ? `/${base64Encode(directory)}/session` : `/${base64Encode(directory)}/session/${sessionID}`
await page.goto(base + path)
await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: out, animations: "disabled" })
await browser.close()
```

Run order, one command per terminal (Vector closed or on another computer, one browser, no workers):

1. `cd packages/app`
2. Dev server: `VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096 bun run dev -- --host 127.0.0.1 --port 3000` (leave running; first load is slow).
3. `bun e2e/tools/signature-shot.ts session 1520 900 <scratch folder>/sig-session.png` (write outside the repo).
4. Open the screenshot and the board image side by side at 100 percent. To make differences obvious, drop both images into one HTML page with two stacked `<img>` and `mix-blend-mode: difference` on the top one; black means identical. Keep device pixel ratio at 1 on both.

For the board's tweaks, add one shot per state, using the names in the board's `data-props` (Chat: `view` session, running, permission, new; `sidebar` expanded, hidden, rail; `pickers` below, inside; and so on, `board-frame.md` section 1.1). Drive state the way the board's script does: sidebar and header states through the Signature flag and its settings, session states through `mockVectorServer` options (`sessionStatus` for running, `permissions` for the permission dock, `events` for live changes, `sse-transport` for streaming).

Single components, cheapest check: add `packages/app/e2e/fixtures/signature-<part>.html` and `.tsx` in the same style as `navigation-update` (mount the real component with stand-in context, import `src/index.css` and the new Signature CSS), run only the dev server, and open `http://127.0.0.1:3000/e2e/fixtures/signature-<part>.html` in a browser at the window size. No Playwright and no fake server are needed, and the file joins the CI build automatically because `e2e/vite.config.ts` globs `e2e/fixtures/*.html`.

### 6.4 Numeric check beside the picture

After `goto`, read computed values of landmark elements and compare to `board-frame.md`: sidebar width 264 px (board's Chat `expanded`), `rail` 52 px, main background `#161519`, sidebar `#201F24` (alpha 0.860 at glass 50), header and chip heights, composer radius and shadow, font family and sizes. A small `page.evaluate` that returns `getBoundingClientRect()` and `getComputedStyle()` for the hooks in section 2 gives the numbers; assert them in a spec once the screen is built, so CI keeps them true (this is how `workspace-global-tabs.spec.ts` works today).

### 6.5 Known limits of the loop

- Browser mode has no native vibrancy, no 40 px native title bar and no traffic-light inset, so a window shot of the sidebar's glass and the header's left padding (board: 26 px with a rail, 78 px with a hidden sidebar) differs from the desktop by construction. Compare the board at `glass` 0 (solid `#201F24`), and treat the left inset as a desktop-only check. To see the desktop inset in a browser, load `native-window-chrome.css` and set `data-vector-native-chrome="macos"` plus `--vector-native-chrome-height: 40px` on `<html>` (what the native-window-chrome spec does).
- The sidebar footer's plan and Update need the desktop bridges; use the `navigation-update` fixture pattern (`window.api`-style stand-ins) for those.
- Fonts: the app uses system fonts and `@fontsource-variable/geist`; the board renders with the canvas page's fonts. Compare in the same browser on the same OS.
- A cold dev server or a slow machine can leave the launch overlay up; the script waits for `#vector-launch` to detach, as the specs do.
- Run the existing frame specs against the new markup before comparing pixels: `bunx playwright test e2e/regression/workspace-global-tabs.spec.ts e2e/regression/settings-workspace.spec.ts e2e/regression/navigation-update.spec.ts e2e/smoke.spec.ts --project chromium --workers 1` (the four that pin the frame). Not run by this map.
