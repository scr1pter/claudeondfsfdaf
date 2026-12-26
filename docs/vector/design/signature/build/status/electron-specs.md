# The five acceptance specs that start Electron, in both designs (25 December)

`browser-agent`, `browser-guards`, `inspect`, `preview` and `preview-inspect` in `packages/app/e2e/acceptance/browser-research`:
25 tests, run with `VECTOR_E2E_DESIGN=new` and `old`, Chromium 147 and the real Electron.

Before the repairs: 25 of 25 in the old design, 12 of 25 in the new one. Now: 25 of 25 in both.

## Fault found and repaired

| Where                                          | What was wrong                                                                                                                                                                                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inspect, picking an element (`use-inspect.ts`) | a click on a password, code or card field did nothing and said nothing: the desktop's "refused" was not heard. A notice now says "Can’t add password, code or card fields. Pick the element around it.", and picking goes on. Test: `e2e/signature/browser-inspect.spec.ts` |

## Wanted differences

The specs ask for the one or the other.

| Decision                        | Difference                                                                                                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permission docks                | an ask to open a site is a sentence that names it, without the list of patterns                                                                                   |
| A second press is not an answer | a question takes no answer in its first moment                                                                                                                    |
| Browser pane                    | "Open in your browser" is in the pane's More menu, not a button of its own                                                                                        |
| Pick shortcut (spec 2)          | Ctrl+Alt+P, not Ctrl+Shift+K                                                                                                                                      |
| Inspect                         | no strip beside the page: the name and "Vector never reads this field" stand on the page at the pointer. A pick freezes the page and asks for a note; Done leaves |
| Picks in the message            | a chip with a number and its picture, no dialog with the text; the specs read that text as the agent gets it. The file is always called "Element on a page"       |
| Picking and the agent           | sending the message ends picking, so there is no notice that the agent took the page                                                                              |

## Run again on `a5bd077f9` (25 December, 07:08 UTC)

With `browser-pane` as the sixth file: 29 of 29 in the new design (9.1 minutes) and 29 of 29 in the old one (10.1
minutes), each on the first try, with the same Chromium 147 and Electron 42.11.4. `browser-pane` and `inspect` (4 tests
each) always open the new design, so the old design is proven by the other 21.

On a fresh checkout Electron's own program may be missing, and then every file fails with "Electron exited with 127".
`bun packages/desktop/node_modules/electron/install.js`, from the repository's root, brings it.

## Run again on `34c6002ee` (25 December, 07:35 to 09:45 UTC)

The six files that start Electron: 29 of 29 in the new design and 29 of 29 in the old one, each on the first try.

Then the acceptance specs that read permission questions, trust and stopping: `memory-trust/permission*` and
`repository-trust`, `chat-core/{stop,steer-queue,sessions,send-reply}`, and all of `tools`, `agents-a` and `agents-b`.
141 tests in each design.

| Design | Green on the first run | Red on the first run |
| ------ | ---------------------- | -------------------- |
| New    | 136                    | 5                    |
| Old    | 137                    | 4                    |

No fault of the app was found. Two of the reds were the machine's: the shell sandbox needs `bwrap`, which was not
installed; with it both are green. The others were the specs', and are repaired without asking less. "Stop trusting" and
"withdrawn elsewhere" were red only now and then, in later runs of the old design. Every repaired test has been green in
both designs since.

The repairs:

| Spec                                         | Why it was red                                                                                                    | Now                                                                                         |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `permission-rules`, a command it cannot name | since `4bf16c989` a line that hands text to a shell is allowed only as a whole, so `cd . && bash -c '…'` asks too | expects that question                                                                       |
| `repository-trust`, Trust this repository    | since `924e37c30` each approval has an ID                                                                         | expects the ID                                                                              |
| `repository-trust`, Stop trusting            | the first window asks again once trust is withdrawn in the second, and the spec's own clicker gave the trust back | answers "Not now" the second time, and checks at the end that the repository is not trusted |
| `repository-trust`, withdrawn elsewhere      | the question came after the spec's last look at the page, so nobody answered it                                   | waits for the question                                                                      |
| `steer-queue`, Enter while a turn runs       | on a busy machine the message was sent before the engine had stored the first step, and then stands before it     | waits for the first request to the model                                                    |
| `tray`, armed automations                    | red every day from 08:00 to 09:00: the daily automation of 09:00 was then the next one, in minutes                | the daily one is four to five hours away at any time                                        |
| `tasks-pane`, Resume all                     | ended before the main agent had answered the resumed subagent's report                                            | waits for that answer                                                                       |

"Stop trusting" holds the model's answer for 15 seconds. With two runs side by side on a slow machine the settings can
take longer than that to open, and the spec is red then; that is left as it is.
