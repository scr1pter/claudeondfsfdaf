# The last look: every screen of the boards beside the app

Asked for on 2026-12-25: take all boards with their screens once more and compare each one with the app on the joined
version, the drawing by program and the pictures by eye. Done on branch `redesign-u48`.

**Next step:** the boards under "Still open below", then the drawing of each board with `signature-run.ts`.

## How it was done

- The boards' 1,985 screens are the pictures of the walk through the boards. A program walks the app the same way: it
  starts where the board starts, presses what the board's walk pressed (in the app's own words) and takes a picture of
  the same size. Where the sample's server or desktop cannot go on, the screen is opened in the board's own state.
- Each pair was then looked at by eye, board left and app right, on sheets that show the part a press changed.
- What `HOW-TO.md` or a status file calls decided is not listed, nor what only the sample data makes different.
- App: `redesign-batch-two` as of 8661474a5, a production build, Chrome, 1520 x 900, sidebar 383.

## Repaired here

| Board, screen                                            | What it was                                                                                         |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Chat 007 and all with the sidebar                        | A pressed row kept archive and "…" where the time belongs                                           |
| Chat 015, 058, 100, 101; Main 005                        | An opened session that failed lost its red mark and said "Done"                                     |
| Chat 012                                                 | An open pinned session was lit twice                                                                |
| Chat 027, Changes 004, Tasks 004                         | A failed step's error had no box, and its red line grew over it                                     |
| Chat 029                                                 | An open Shell row's box stood 2 px low                                                              |
| Chat 073, 081, 088, 098, 100                             | "Thinking" now says "Reading your message" until the answer begins                                  |
| Changes 022, 023, 038, 039                               | The magnifier in "Filter files" was too large                                                       |
| Browser-A 001–051, 057, 060                              | No globe in Live on a session that works in the browser                                             |
| Browser-A 021                                            | After Take over the Steps list did not go to its end                                                |
| Plan 017                                                 | The goal went away while a plan was written again                                                   |
| Plan 022                                                 | "2/5" beside Plan in the Panels menu; it belongs to the tab only                                    |
| Plan 038                                                 | Two comments on a plan stood in one cut line, in the order they were written                        |
| Plan 021                                                 | A failed edit was headed "edit"                                                                     |
| Settings-General 010 and 14 more, Settings-More 053, 056 | A menu of values opened by mouse filled the chosen row; the chosen one is also written brighter now |
| Settings-General 018, 052                                | The shells' paths were missing                                                                      |
| Settings-General 031, 032, 033, 056                      | Providers opened the old dialogs                                                                    |
| Settings-General 001, 041, 059, 064 and others           | Sizes: the Restore icon, a site's button, two menus                                                 |
| Settings-Models 020, 021, 022, 024                       | "No … match" too bright                                                                             |
| Settings-Models 017, 034, 039, 041                       | The dot of a check 1 px high; "Context too small" now red as on the board                           |
| Settings-More 130, 171                                   | Vector Local setup: rows 1 to 4 px off, figures not in even widths                                  |
| Settings-More 183, 196                                   | Run in GitHub: no ring at "Run dispatched."                                                         |
| Connections 004, 005                                     | The chosen row of the two review-loop menus was not brighter                                        |
| Connections 043                                          | Vector Local's reason stood twice                                                                   |
| Search 001, 016                                          | Settings with the word in their name now come first                                                 |
| More 083                                                 | A new pin now goes below the older ones                                                             |
| More 043, 070                                            | A second ring round the field in "Edit repository"                                                  |
| Onboarding 002, 009, 016, 030                            | On a first run "+" beside This Mac now opens "Open a folder" at once                                |
| Artifacts 025                                            | Downloading a report did not name the file                                                          |

## Still different

One line for each. "Large" means more than a line or a size.

| Board, screen                               | Board → app                                                                                                                        | File (under `packages/app/src` unless it says more)                                     | Size, and why it stays                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Chat 028; Changes 006, 030, 034, 035, 036   | nothing → "There is no block of text to undo in this file." under a file of which only a part of the changes is known              | `packages/session-ui/src/v2/components/session-review-blocks-v2.tsx:287`                | small; shared with today's app                      |
| Chat 070–072, 081, 088, 096–098             | "+318 −32" in the agent's own sentence is green and red → plain                                                                    | none, the agent's text                                                                  | left: words of the agent are not coloured           |
| Changes 028, 050                            | the line of a comment keeps its ground → it is lit by pointing at the card and stays lit                                           | `packages/session-ui/src/v2/components/line-comment-annotations-v2.tsx:154`             | small; shared with today's app                      |
| Changes 028                                 | the comment's menu 141 px wide, 8 px from the edge → 161 px, 12 px                                                                 | `signature/panels/changes.css`                                                          | small                                               |
| Changes 001, Tasks 010                      | file rows in the chat shorten the folder and keep the name → they cut the name, as the Chat board does                             | the chat's file rows                                                                    | two boards disagree                                 |
| Browser-A 021, 060                          | "‖" on the session's row after Take over → the turning ring                                                                        | `signature/sidebar/tree/model.ts:9`                                                     | the sidebar has no paused state                     |
| Artifacts 006                               | the panel's own tabs stay when Browser is open → they give way to the browser's page tabs, as on the Browser board                 | the panel's tab line                                                                    | two boards disagree                                 |
| Walkthrough 002 and after stop 4            | the tour ends with the Help menu open → it closes, and the keyboard goes back to where it was, as `features/walkthrough.md` 4 says | `signature/overlays/walkthrough.overlay.tsx:101`                                        | left: the plan is the newer word                    |
| Plan 004, 017                               | (not drawn) a comment that was sent stands in the chat with a coloured file icon                                                   | `pages/session/timeline/message-timeline.tsx:1062`                                      | small                                               |
| Commands 020                                | the hint "Ask anything…" stays after the Hands chip → it goes                                                                      | `components/prompt-input.tsx:3272`                                                      | small                                               |
| Search 014, 023                             | "New task" ⇧⌘S → "New session" ⌘N, as the sidebar of both says                                                                     | `signature/i18n/frame.ts:20`                                                            | the board disagrees with its own sidebar            |
| More 033                                    | an archived row's button shows the archive box → a box with an arrow up; "Mark as unread" is not in its menu                       | `signature/sidebar/tree/glyphs.tsx:71`, `signature/sidebar/menus/row.tsx`               | on purpose: it takes the session out of the archive |
| More 018                                    | "New session on Cloud computer" with ⌘N → without                                                                                  | `signature/sidebar/menus/host-add.tsx:56`                                               | on purpose: the key starts on the open host         |
| Onboarding 027                              | the repository menu's row 28 px, unlit → 32 px, lit after a press of the mouse                                                     | `signature/composer/chips.css:404`, `where-chips.tsx:434`                               | small                                               |
| Onboarding 009, 016, 030, 041               | the trust question's last sentence names the repository's "…" menu → "the repository's menu on Home"                               | `i18n/en.ts:1070`                                                                       | consent text: the owner's                           |
| Settings-General 030                        | after Disconnect the row stays with "Not connected" and "Connect" → the row goes                                                   | `signature/settings/pages/providers.page.tsx:163`                                       | large                                               |
| Settings-General 047, 062                   | a stopped local server offers "Start" → no button                                                                                  | `signature/settings/pages/browser-servers.tsx:150`                                      | large: the desktop has no call to start one         |
| Settings-General 048, 063                   | three lines at Queue → a fourth, "Queued messages send while a Vector window is open…"                                             | `signature/settings/pages/general.page.tsx:59`                                          | on purpose                                          |
| Settings-General 067                        | "No sites yet. Vector adds one each time you answer…" → the first sentence only                                                    | `signature/i18n/settings-general.ts:151`                                                | on purpose: the second is not true of the app       |
| Settings-General 058, 066                   | New sites on Allow: "Remove" stays on → off                                                                                        | `signature/settings/pages/browser-model.ts:188`                                         | small                                               |
| Settings-Models 021, 028; Models            | "Vector" finds nothing under Vector Codium → it finds the provider's name                                                          | `utils/provider-brand.ts:220`                                                           | decided for the model menu in u24a.md               |
| Settings-Account 011, 012                   | "switches to Plus on Dec 1" → "on Dec 1, 2026"                                                                                     | `components/codium-billing.ts:20`                                                       | small; shared with today's app                      |
| Settings-More 037, 044, 122, 125            | an outline button that is off dims its word only → the border too                                                                  | `packages/ui/src/signature/recipes/button.css:132`                                      | small; shared recipe                                |
| Settings-More 126                           | an incident that is resolved has no buttons → "Open revert pull request" stays                                                     | `signature/settings/pages/production.tsx:440`                                           | small                                               |
| Settings-More 051, 129                      | "What Vector Local covers" opens inside the row's text → under the row, over the full width                                        | `signature/settings/pages/local.tsx:462`                                                | small                                               |
| Settings-More 067, 238–264                  | the sign-in with GitHub drawn as on the Onboarding board → the old look                                                            | `signature/settings/pages/github.tsx`, `components/github-connect.tsx:226`              | large                                               |
| Settings-More 010, 067                      | the glyph before a repository binding has 1.25 px lines → 1 px                                                                     | `signature/settings/pages/github.tsx:809`                                               | small                                               |
| Settings-More 137, 139, 141                 | the Allow dialog without a note → one more grey line that says which address is reached                                            | `signature/settings/pages/local-dialogs.tsx`                                            | on purpose: it says where data goes                 |
| Models, "Connect a provider…" in both menus | (Onboarding's new dialog) → the old one                                                                                            | `signature/composer/model-picker/body.tsx:273`, `components/manage-models-parts.tsx:32` | small; three tests of today's dialog hold it        |

## Still open below

SessionTools, Workflows, Automations, Brain, Browser-B, Browser-C, Vectorscope-Home, Vectorscope-Review, AgentDashboard,
Research.
