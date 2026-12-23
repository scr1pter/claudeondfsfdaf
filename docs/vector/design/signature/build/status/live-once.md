# A session is listed once, and the sidebar starts at 383 px (app side)
Built (packages/app/src/signature): `sidebar/tree/live.ts` (pure rules: which items Live draws, their helpers, what leaves the list, the keyboard order), `sidebar/tree/hold.ts` (nothing moves under the pointer), `sidebar/tree/focus.ts` (focus follows a row that moves). `use-tree.ts` holds the one answer (`tree.strip`) that the strip and the tree both read. Live's rows are the tree's own `SessionRow`, so they keep highlight, second line, helpers, hover actions and menu.
Feeds: a live item can name the session it stands for (`session` on `LiveSource`, and in `data/sample.ts`), so a cloud run that is also a row of the Cloud computer is drawn once. Two items for one session become one.
Hold: with the pointer on the sidebar, pressed there, or a row's menu open, the rows Live draws stay. Changes are applied 400 ms after the pointer has left, 3 s after the change at most; an open menu has no such limit, because a menu whose row goes away closes under the hand. Status, title and the Live count change at once.
Width: `SIDEBAR_EXPANDED` is 383; limits (228 to 460) and rail (52) as before. A width chosen in the old frame is kept. A stored 264 becomes 383: it was the start width, and nothing in this frame could set one. The store's field `migrated` is now `carried`, so stores from before are looked at once more.

Unit tests (pass): live 20, hold 8 (fake clock), model 20, live-order 7, registry 26, header 11, account 5, codium-ring 2. App and e2e typecheck clean.
Browser specs (pass, installed Chrome): sidebar 20, header 10, frame 11, panels 8, composer 12, overlays 22.
Expectations the rule changed: sidebar "the tree lists each repository's rows" (what is in Live is not in the list), "Pin in a row's menu" (pins a row that is in the list), frame (264 to 383, three places), registry (264 to 383, two places). Nothing skipped or loosened, no timeout changed.

Boards (`signature-run.ts`, sidebar 0 to 383 px):
- More menu=help, hostadd, hosts, view, project: pass, 0.25 to 0.28%. The menus view, project, row, hostadd: 0.00%. More default: 0.47%, one cluster, the edge of the board's extra Deploy row (known, u09.md).
- Chat rail and hidden: 0.00%.
- Chat default, running, permission from Live down, 30 px shifted: 0.43, 0.20, 0.21%, no cluster over 24 x 24. The whole region fails (20 to 21%) for one older reason: the app draws On-call, this board does not, so everything below sits 30 px lower.
- Simulator: whole sidebar 6.87%, all of it the order of two rows in Live (below); taken row by row they are 0.00%, the sidebar under Live 0.17%. Changes: sidebar edge, chat (383 to 983) and panel sit where the board has them.
Differences that were there before: On-call missing on Chat and Changes; Chat draws no branch beside "vector"; the count beside "vector" is set by hand on Chat and Simulator; Simulator lists its own session above an older one, against "oldest first"; the 1 px accent line on Live's card.

The board tool: since the boards are 383 px themselves, `pinSidebar` in `e2e/tools/board-shot.ts` returns before its redraw, and the Chat board's sidebar text is drawn a fraction of a pixel off (4.85% instead of 0.43% for the same rows). With the redraw always done, in a temporary copy, the numbers above come back. Not changed here; without it Chat's sidebar cannot pass.

Windows of 1520, 1360 and 1100 px, alone, with Changes and with the terminal, at 383 and at 264: nothing overlaps because of the width, the page never scrolls sideways. At 1100 with Changes the panel is at its smallest, 240 px, and its file rows run 8 px past the edge; the same at 264. What the wider sidebar takes there is the chat: 477 px instead of 596.

To decide: with a panel open the app keeps the chat at the width the person dragged it to (600 to start) and the panel takes the rest, as on the Changes board. The Simulator board keeps its panel at 655 and narrows the chat to 482. The app has one rule for all panels; nothing was changed.
Left: pinned rows have no menu and no second line, and a pinned session that is not live is still listed twice (Pinned and its project), as before.
