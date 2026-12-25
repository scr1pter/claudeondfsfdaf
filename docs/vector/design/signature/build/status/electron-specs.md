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
