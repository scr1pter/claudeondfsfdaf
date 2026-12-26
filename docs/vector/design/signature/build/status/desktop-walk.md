# The desktop app, walked as the owner will first use it

The packaged beta build for Linux, made from this branch, with the new design from the first start. A fresh profile, a
practice repository, a scripted model on the same machine; no account, no key, no real provider. The screen was drawn
by the processor, without a graphics card, so paint times are higher than on a real computer.

## Repaired

Each has a test, except the two marked _no test of its own_. All but the first two rows were also seen in a new build.

| What was wrong                                                                                                                                                                                                               | Commit      | Picture                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------- |
| "Don't change any files" was learned as a lasting way of working.                                                                                                                                                            | `8a9fae2f3` |                                                                                                |
| After Undo the chip under the reply still said "Learned".                                                                                                                                                                    | `7f48a9eee` |                                                                                                |
| An agent launched from the desktop app did not read the user's own settings folder. A provider of the user's own always ended in "Model unavailable", and their permission rules, MCP servers and plugins were left out too. | `446eb6b52` | [before](desktop-walk/agent-model-unavailable.jpg)                                             |
| With Changes open, coming back from Settings or the Agent Dashboard could leave the top half of the chat empty, scrolled to its start.                                                                                       | `690a6a618` | [before](desktop-walk/chat-empty-before.jpg), [after](desktop-walk/chat-place-after.jpg)       |
| A page without a colour of its own was black on dark in the Browser pane, and in the agent's pictures of it.                                                                                                                 | `a86010964` | [before](desktop-walk/page-dark-before.jpg), [after](desktop-walk/page-white-after.jpg)        |
| The question before an edit did not name the file and showed raw patch headers.                                                                                                                                              | `7f48a9eee` | [before](desktop-walk/edit-question-before.jpg), [after](desktop-walk/edit-question-after.jpg) |
| A failed edit was called "edit", in small letters (_no test of its own_).                                                                                                                                                    | `7f48a9eee` | the same two                                                                                   |
| The notice of an edit called the chat's agent "build"; it says "Vector" (_no test of its own_).                                                                                                                              | `7f48a9eee` | [after](desktop-walk/edit-question-after.jpg)                                                  |

An effect to know of: a launched agent now also gets the user's own MCP servers, plugins and permission rules, as a chat
does. It still does not read an `AGENTS.md` in the user's own settings folder (`instruction-context.ts`).

## Wrong, not repaired

1. An agent's chat shows Vector's whole internal brief as the user's message, with folders of the computer in it. Its
   message box invites typing, but sending is always refused. [Picture](desktop-walk/agent-chat.jpg)
2. The header of a failed agent says "Ready", nothing there runs it again, and the time and copy row lies over the error.
   The mode chip says "Manual" although the agent wrote a file without asking. [Picture](desktop-walk/agent-failed.jpg)
3. An agent that is "validated and ready for review" can be merged only from the "…" of its dashboard card, which shows
   on hover alone. Its chat, its Changes and its sidebar menu do not offer it. The review and the merge themselves work
   well. [Picture](desktop-walk/review-merge.jpg)
4. A session started with "New worktree" is not on the Agent Dashboard and has no merge anywhere.
5. Finished agents that wait for a review stand under "Running" in Tasks, with a clock that goes on and a Stop button,
   and the chat counts them: "2 running tasks" while none runs. [Picture](desktop-walk/tasks-running.jpg)
6. Agents launched one at a time can share a name: two were "Agent 1". The sidebar shows that name, not the task. One
   launched from a worktree session was missing from the sidebar and from the main repository's dashboard.
7. A message that waited behind a stopped run stays without an answer, and nothing says so.
   [Picture](desktop-walk/waiting-message.jpg)
8. The notice "Vector is editing …" covers the chat's rows, and shows too when the edit only waits for permission or has
   failed. [Picture](desktop-walk/edit-question-after.jpg)
9. After a commit the header and the tab still say "Changes 2" while the pane says "0 files changed". The number is the
   session's, the pane is the repository's. [Picture](desktop-walk/changes-count.jpg)
10. An element picked in the Browser pane cannot be sent to a model that reads text alone. The refusal is clear, but the
    pick cannot go without its picture. [Picture](desktop-walk/text-model-pick.jpg)
11. A window opened again while an answer is being written does not show what was written before, until the answer ends.
    If the app is killed, that text is lost and the turn is not marked as stopped.
12. After a restart the notice "Queue paused" covers the last lines of the very chat whose message box already says it.
    An existing test asks for this notice. [Picture](desktop-walk/queue-notice.jpg)
13. With Tasks open beside the Browser pane in a window 1500 wide, the pane is 240 wide and its controls lie over each
    other. [Picture](desktop-walk/tasks-running.jpg)
14. "Set up Vector Local" is still a dialog of the old look. [Picture](desktop-walk/local-setup.jpg)
15. The home folder opens as a repository without a word.
16. After a merge the notice still says "Merging workspace … before updating main"; no notice says that it is done, only the
    review's own "Merged".
17. The log has a `MaxListenersExceededWarning` twice at each start.

### Repaired since

Checked with browser tests and unit tests against a stand-in for the desktop, not yet by a second walk in the packaged
app.

- 1: the chat shows the person's task; the brief is in the closed row "Instructions Vector added", without folders. An
  agent still cannot be continued from its chat: one line in place of the box says how it stands and what can be done.
- 2: the header says "Failed", "Run again" is in the chat and leads to the new one, the time and copy row is clear of the
  error, and the mode chip is gone with the box.
- 3: "Review & merge…" is in the chat's header, in the sidebar menu and, without hover, on the dashboard card. The Changes
  pane does not offer it.
- 4: the merge takes agents only, so the branch menu of a session in a worktree says how its work comes back. Such a
  session is still not on the Agent Dashboard.
- 6: an agent is named after the first words of its task, once in the repository. One launched from a worktree session is
  on the main repository's dashboard too, and in the sidebar from its launch. Agents launched before this stay as they
  were.

## Slow (a click over 100 ms)

Some were measured while other work ran on the machine; they are upper bounds.

| Click                              | ms         |
| ---------------------------------- | ---------- |
| Submit of a provider of one's own  | 1,900      |
| First message of a session         | 1,400      |
| Browser pane, first time           | 644        |
| New session                        | 375        |
| Settings, and back                 | 173, 263   |
| Commit, in its dialog              | 237        |
| New workspace                      | 212        |
| Commit, opening the dialog         | 168        |
| Approve a plan                     | 148        |
| Open a session, on an idle machine | 144        |
| Mode menu                          | 118 to 156 |

Under 100: Agent Dashboard 96, Browser pane again 93, a workspace by keys 87, Review & merge 29.
The first window came 4 to 5 s after a start, and 1.4 s when Vector was still at work in the background.

## Good as it is

First start, tour, opening a repository, Stop, the questions in Manual, Plan mode and Approve, the diff and the commit,
the Browser pane with a local server and Inspect, a workspace of its own, the review and merge, Settings and back.
Closing the window keeps a working agent at work. Quitting asks first and keeps its word: the text, the queue (paused,
with Resume), the draft, the tabs and the window's size and place were all back.

Not walked: a real account, a real provider, Mac and Windows.
