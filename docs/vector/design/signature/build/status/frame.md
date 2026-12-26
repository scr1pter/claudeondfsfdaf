# U16 The whole frame against its boards

Chat, More, Simulator and Artifacts on the packed app of `redesign-batch-two`, 24 December; Settings is U17's. All 35
states with `signature-run.ts` at the width the boards draw (383), and eight of them by eye and by measuring at 228, 383
and 460. No state passes the gate as a whole window: what differs in the frame is below, the rest is the screens' own
(transcript and its test data) and belongs to their units.

## At 383, pixels that differ

Counted from the pictures (a step of more than 16 in any colour, window buttons left out). `report.json` keeps the 30
largest places only, so do not add its list up.

| Board | Sidebar | Why |
|---|---:|---|
| More, 15 states | 721 to 949 | the Artifacts row in On-call's place, Back lit, the line on top of Live (Chat draws it), the fade; in some a menu's edge |
| Simulator | 635 | the same |
| Artifacts | 746; `view=empty` 23,750 | the same; in `empty` the board lists the new session second in Live, the app by when it started |
| Chat, sidebar open | 23,401 to 37,833 | the Artifacts row puts everything below it 30 px lower. With the board moved down by 30: 360 to 691, one branch and count of the test data and the fade |

The header's title is the same to the pixel on all four. Chat's branch, status, Tasks, Changes and Terminal are the same
to the pixel once moved by the 43 px of the Panels button (default, running); in `permission` the app says "Waiting for
you" where the board says "Agent working".

## Repaired

- **228 with an update waiting:** the account's name shrank to "Y.". Below 320 px Update is its glyph alone and keeps its
  name and tooltip (`sidebar.css`). 383 and 460 did not change by a pixel.
- **The order of the repositories:** "Sort repositories: Manual" had no way to set the order. The Sidebar board draws it
  ("Dragging"), and so does the concept (4.6). A row is now dragged, or moved with Ctrl or Command, Shift and an arrow;
  Escape puts it back (`tree/drag-project.ts`). Only the server in use, and only with Manual on. Not built: dragging
  pins, hosts, or a session to another host (concept 7); no board but the concept's text asks for them.

## Wanted, not repaired

- Header chips: Chat, Changes, Tasks and Browser-A put branch and status before Tasks, the boards with a Panels button put
  them after the title. Chat rules, so no board with Panels can pass there.
- The Panels button stands on every session; Chat draws none, so its toolbar sits 43 px left.
- "Agent working" where Simulator says "Working"; the hairline under the header comes with scrolling or an open pane.
- The sidebar fades above its footer only while there is more below, as on Chat; More and Artifacts always fade.
- `frame-masks.ts` is not written: a shared mask over the chips would hide a real fault there as well.

## Widths 228 and 460

Nothing leaves the sidebar, is cut without a fade or dots, or widens the page, in Chat (default, running, new), More
(default, View menu), Simulator and Artifacts (default, preview).

## Main (29) and Sidebar (6)

Superseded boards, read only for what no newer board shows and the app lacks. I looked at 14 pictures and read the lists
and words of all 35.

| On the board | In the app |
|---|---|
| Sidebar "Dragging" | was missing, built (above) |
| Main 005 "3 checks failed on the last run." | Chat has the newer card "Checks failed · 3"; Chat's unit goes through it |
| Main 010, 011 "Ask Vector to fix", "Finding dismissed" | the finding card and its Undo are there, with Chat's words |
| Main 002, 015 headline, placeholder, repository menu | there, with Chat's words |
| Main 006, 019, 028 Changes and Files | the Changes board's panes took their place |
| Sidebar 004 "14 chats completed this week" | "tasks this week": the server counts no chats per week |
| Sidebar 001, 002, 005, 006 states, collapsed Live, Help, rail | there |

## Tests

`sidebar-order.spec.ts` (3, new), `sidebar-size.spec.ts` (1 new), `drag-project.test.ts` (2). On the packed app
sidebar, sidebar-sessions, sidebar-hosts, sidebar-size and sidebar-order pass (107).

One red, also alone, not from here: `getting-help.spec.ts` "today's panel holds a question too while zero data retention
is on or not known". The question is held and nothing is sent; the panel says "Vector can't tell whether zero data
retention is on. The help assistant stays off until it can …", the test waits for "Your question was not sent …".
Not run on this version yet: the style checker (css-ties) and the build comparison.
