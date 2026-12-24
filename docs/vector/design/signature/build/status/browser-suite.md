# Browser suite: what failed, why, and the repair

## U07B: parts 5 and 6, and the tests that failed on Windows

Run against the packed test build (`VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096 bunx vite build
--config e2e/vite.config.ts`). A plain build has none of the stand-ins the specs need and gives about 100 false
failures. Every failure was run alone twice.

| Test | Cause | Repair |
| --- | --- | --- |
| about 100 specs, on the packed app only | The development-only hooks are off, specs rewrote source files as they were served, and the app asked its own address instead of the fake engine's | Test build: `e2e/vite.config.ts` puts the stand-ins in |
| getting-help "Close, Escape and the scrim" | App: closed before its menu had faded, the dialog gave the focus to the message box | App, `borrow.ts` (U36's version kept) |
| settings-zdr "web: on asks, off does not" | App: Cancel left the focus on the page | App, `zdr-confirm.overlay.tsx` |
| settings-servers "rows keep their places" | App: a closing menu lets go of the focus at once, and the rows moved | App, `servers.tsx` |
| session-tools "the version on disk can be had back" | App: "Could not save edit" waited up to 30 seconds behind a notice | App, `recipes/toast.tsx` and `session-side-panel.tsx` (the version of U56.2 and U17) |
| settings-remote "snoozing and ending the snooze" | App: each done message waited for the one before it | App, `production.tsx`: the boards' done line, which makes way at once |
| settings-local, the whole setup | Test: no answer for what the first message needs | Stand-in answers `/local/requirement` |
| settings-shortcuts-keys, two | Test: ⇧⌘Y belongs to "send the failure to the agent" now | Another free key |
| settings-github "a page that is not built" | Test: Memory has its own page now | Expects that page |
| settings-zdr "locked" | Test: the page shows its network log now, which may be read when locked | The log's button is expected and enabled |
| connected-tools "the new design", first | Test: Settings opens Connected tools as a place now | Looks for the review there |
| layers "Search opened over the runs drawer" | Test: the app's shortcuts wait while a dialog is open (U31A) | Search is expected after the drawer closes |
| changes-reader "no change is marked as commented" | Test: the board's own comment is on line 145 now | Expects that one mark |
| changes-reader "folds stay open", startup, two | Test: could only run on the development server | They run on both |
| models "a short model name is 72 px wide" | Test: a small window's sidebar gives way now, so the last step needs a pane | The pane is opened |
| session-dialogs "rename", settings-servers "the default server", settings-servers "deletes a server by keyboard", settings-u37 "General: every control" | Test: it acted before the menu's row had, faster than a person can | Waits for what it acts on |
| onboarding "Trust this repository", settings "Escape clears a search first", models "beside a pane" | Failed on an older version only | None: they pass alone three times on this one |
| session-context (U34C), session-docks 1185 | With their owners. session-context: the ring opens the small pop-up now, not the pane | Left |

Not repaired: if an engine answered `/local/requirement` without a model, the Vector Local setup would close the whole
app (`use-local-setup.ts`, `modelName`). The engine's own definition always has it.

### Part 6: 540 of 560 passed on 4a04adf70; the 20 failures are repaired

19 failed again each time they ran alone; "a row's menu and a repository's menu work by keyboard" (sidebar) passed alone
twice. No fault of the app was found. After the repairs the five files pass on the packed app, and the repaired tests on
the development server.

| Test | Cause | Repair |
| --- | --- | --- |
| sidebar-sessions, seven | The fake server told of a question in a session that its own list left out, so the app's count was one short | The fake leaves that question out too |
| workflow-review "Selective review", five | The scenario opens the dialog through a `/src/` address, which only the development server has | `e2e/vite.config.ts` hands the two modules over |
| two-servers "how many pages a PDF here has", two | Rewrote the app's entry as it was served, which only the development server does | `e2e/vite.config.ts` reads the engine the test names |
| two-servers "Vector Local is set up", "the server a custom model is looked for on" | The fake has models since e958f662c, so nothing offers to connect one | A new session has none again |
| the same "Vector Local is set up", development server | The fake answered the model recommendation with an empty list, and the setup closed the whole app | The fake answers as an engine does |
| two-servers "offers to push" | On a desktop only the app's own engine may push; the test had an address. The programs come a moment after the menu | The test has the own engine, and waits for the menus |
| workflow-dialogs "race: what was typed" | A search that finds nothing takes no Enter (40965da19, U24A) | The arrow reaches the row first |
| stop-notice-focus "Dismiss" | A closed notice gives the keyboard back to where it was, and only then to the message box (43d864d78) | Both cases have a test |

changes-reader "folds stay open" passes on the packed app too.

The Vector Local setup trusts what the engine answers: an answer without `roles` or without `model` closes the whole app
(`setup-wizard.tsx`, `use-local-setup.ts`). No engine gives one, so it is left as it is.
