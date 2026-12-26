# A session is listed once, and the sidebar starts at 383 px
Built (packages/app/src/signature): `sidebar/tree/live.ts` (pure rules: which items Live draws, their helpers, what leaves the list, the keyboard order), `sidebar/tree/hold.ts` (nothing moves under the pointer), `sidebar/tree/focus.ts` (focus follows a row that moves or goes). `use-tree.ts` holds the one answer (`tree.strip`) that the strip and the tree both read. Live's rows are the tree's own `SessionRow`.
Feeds: a live item can name the session it stands for (`session` on `LiveSource`, and in `data/sample.ts`), so a cloud run that is also a row of the Cloud computer is drawn once.
Helpers: the ones the tree lists. A helper that works in another project stays in that project's list; under Status and Recent, which list a host's sessions together, it is under its parent.
Hold: with the pointer on the rows, pressed there, or a row's menu open, these stay: the rows Live draws, their helpers, each "+N more", and every row's second line. Applied 400 ms after the pointer has left, 3 s after the change at most; an open menu has no limit. Status, title and count change at once; an archived row goes at once.
"1 in Live" goes to that project's or group's own session. ⌥↑ ⌥↓ also stop on the rows "Show N more" has opened. Focus on a row that is archived goes to its parent, its project, or the nearest row.
Width (300 since December 25, see top-strip.md): `SIDEBAR_EXPANDED` is 383; limits (228 to 460) and rail (52) as before. A stored 264 becomes 383: it was the start width, and nothing in this frame could set one. The boards draw 383 in every state.

Checks (Dec 23, all pass): unit live 25, hold 8, model 20, live-order 7, registry 26; browser specs in installed Chrome: sidebar 26, header and frame 21; app and e2e typecheck. The six new browser tests fail on the code before the review. Nothing skipped or loosened, no timeout changed.
Boards (`signature-run.ts`, sidebar 0 to 383 px; `board-shot.ts` now always redraws the board's sidebar):
- Simulator: pass, 0.17%. More menu=help, hostadd, hosts, view, project, row: pass, 0.25 to 0.28%. Chat rail: 0.00%.
- More default: FAIL 0.47%, one cluster, the edge of the board's extra Deploy row (known, u09.md).
- Chat default, running, permission: FAIL 20.4 to 20.8% as a whole, because the board draws no On-call and everything below sits 30 px lower in the app. From Live down, shifted by those 30 px: 0.20, 0.20, 0.22%, no big cluster; what is left is the branch beside "vector".
- Changes default: FAIL 19.5%: its test data has no Pinned group, no Checks failed and no codium branch (`signature-states/Changes.ts`, for U18). Not from this change.

To decide (2-blend.md, open decision 13): with a side panel open the app keeps the chat's width and the panel shrinks; the decision of Dec 22 and most boards have it the other way round, the Changes board as the app. Nothing was changed.
To decide: a pinned session that is not live is still in Pinned and in its project (1-concept.md 4.2 D).
Left: a session that is new to the app shows in its project at once, also under the pointer, as before. Pinned rows have no menu and no second line. At 1100 px with Changes open the panel is at its smallest, 240, and its file rows run 8 px past the edge, at 264 as well.
