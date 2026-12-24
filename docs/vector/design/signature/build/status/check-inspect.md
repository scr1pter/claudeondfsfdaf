# A fresh reading of Inspect (U22), in the real desktop app

What was read: the device emulation, the masking that today's Preview shares, and the joins after 320c12629. What was
known to be open stands in u22a.md and u22b.md and is not said again here.

## Repaired

| What was wrong                                                                                        | What is right now                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A page that logs or throws without end made the app busy for seconds: each line was masked as it came | A line is masked when Inspect reads it, at most 50 ms a read; an error said again is counted, not masked again. A row that was not read yet stands as "…" and gets its text with the next read |
| A run of backslashes took a time that grew with its square to mask                                    | It takes the time any other text takes                                                                                                                                                         |
| `{"msg":"token refreshed","ms":12}` lost a word, because the next field had a digit                   | The word stays; `password hunter2` is still hidden                                                                                                                                             |
| The app's own log and the page's log had each a list of keys to hide                                  | One list in core, `maskShapes`, read by both, and one test that runs the same made-up values through both                                                                                      |
| Each masking rule searched every place of a long line                                                 | A rule reads a line only when the sign it needs is in it. 200 lines of 3,800 characters take 0.3 s in Bun, before 0.85 s; in the engine the app's window has they took 0.15 s before           |
| In Inspect's bar, Take over and Give back by the keyboard left the focus on nothing or on the tab     | It goes to the button that took the place of the pressed one, and back to Give back when no run started                                                                                        |
| The server log of a server started with npm began with npm's turning signs                            | A line shows what was drawn on it last                                                                                                                                                         |

## Tried in the real desktop app

`e2e/acceptance/browser-research/inspect.spec.ts` starts the desktop's own browser in Electron, a repository's dev server
with npm, and the new design:

- Phone, tablet and Rotate lay the page out at 375 × 812, 768 × 1024 and 1024 × 768, drawn smaller. The agent's click near
  the page's end and its typing land; it reads a viewport of 375 × 812.
- The device stays through a reload, another site, another tab, a private tab, a crash and developer tools. It ends with
  Inspect, with the panel (the agent then sees 1280 × 800) and with a reload of the app.
- An element with a note, a console line and a server line reach the chat; the secrets in them do not.

The button check used, by mouse and by keyboard, the drawer with the server log (10 controls), with the network (9), and
closed (5), and Inspect's bar while the user has the page (2): all work. In every state of the panel the lists differ from
the board only as u22a.md says.

## The joins

f6bd03df9 and 55375f05b were compared with both of their sides: nothing is lost or there twice.

## Open

- The drawer does not follow its newest line: a long server log opens at its oldest, under the servers. The board has no
  rule for it.
- With a server elsewhere, a page on this computer with the same port is shown that server's output.
