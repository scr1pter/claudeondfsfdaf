# The calmer, larger look

The owner's orders of the evening of December 25, with a reference picture for sizes and spacing and a picture of the top row they want to keep. They win over the boards.

## What it is

- **The top row stays as it was**: the branch in its box, the status in its box ("Ready", "Waiting for you"), then Tasks, Changes and Terminal with their icons, words and numbers, then the panels button. Only what the session has used and its context left it. A thin line stands under the row at all times, and the session's "…" stands beside its title, so a chat no longer has a second row. A subagent's chat keeps a row for the way back to its parent.
- The row folds by its own width, not the window's: at 800 the repository's name goes, at 690 the tools' words and the status, at 540 the branch's name, at 480 the small arrows, at 360 the branch's chip, at 262 Tasks.
- **One ring under the typing bar says everything about the context, the cost, Codium and the provider, and nothing else in a chat does.** It is always the context window: the arc and the number beside it are the share that is used. A session that costs money has its price behind the number; near the spending limit the price and the arc are amber. "free" or "ChatGPT plan" stand only in the card: beside the number they would read as its name. Pointing at the ring shows the rest: the context, the session's cost ("Codium" where that pays), subagents and helpers, tokens, and what is left of the Codium plan. A click opens the context pop-up over the typing bar, and its "Session details" the Context pane. The boards have a second ring there, of the Codium share; two rings read as two context windows, so it is gone. Only once 20 % or less of the plan is left does the row say so, in words ("Codium 12% left"), which lead to Settings › Usage. This holds in a chat, in a helper's chat, in the Editor's chat, in the browser's chat card and on the page of an agent. Where a note stands in place of the typing bar, the ring stands under the note. A new session has no ring yet.
- **The typing bar is one line**: "+", the text, the microphone and the send button, 44 px high and up to 760 wide, with a neutral thin border and no glow. It grows with what is typed.
- **The choices under it are plain words** without arrows: host and repository at the left; model, access, effort and speed at the right. In a narrow chat they give way in this order: Normal speed becomes its icon; the ring's percentage goes, and a low plan keeps only its number; the model's name is cut; the model becomes its icon; the price goes last of all. `composer/chip-fit.ts` counts it.
- Under a reply stand only Copy and how long it took. Agent, model and size are in its hint.
- Rows of the sidebar are 32 px high with 14 px words (compact 28, comfortable 36).
- **The desktop app's normal size is 8 % larger** (`signatureZoom` in `signature/default.js`): text of 13 px is 14 on the screen, a chat's text, its tool rows and the typing bar's words (14.5 in the code; the boards have 14 and 13) 15.7, the typing bar 48 high and 820 wide, the sidebar 324. Settings › Accessibility › UI scaling calls that 100 %, and Actual Size goes back to it. The sizes in the code and in this folder are those before it. A browser is not enlarged.
- **The colours are the boards', slightly more purple.** Everything beside the sidebar (the chat, the panels, full pages, menus) is one solid dark with a hint of purple, `--vxs-main` #18141e, without the light that follows the pointer in today's design; the panels beside the chat have the same colour. The sidebar carries the purple, `--vxs-sidebar` #231d2f with its glow, and is the only part one can see through. The owner tried a neutral black, a deep purple and the boards' own colours (#161519 and #211e2b), and chose halfway between the last two.
- **The app opens large**: 90 % of the screen's width and height, in the middle, on a Mac, on Windows and on Linux. A window that a person has sized, moved or maximized comes back as it was; one that still has the former 1280 by 800 counts as never sized. `main/window-size.ts` counts it.
- "Used from memory" under a reply has room: what was used stands under the name where it is too long for one line, and its entries stand apart (`screens/brain/in-session.css`).
- **The logo** is the app icon on the launch screen, the page of a stopped engine and an unreachable server (56 px) and over "What should we build?" (48 px).
- The notices "Agent is using the browser" and "A helper is using the browser" have an "x". It puts only the notice away: the browser goes on, and a browser opened after that one has closed says so again.
- Session tabs stay off until a person switches them on (Settings › Appearance).

## For whoever compares boards

Wanted differences, not faults: everything above.

## Only a person can check

The size on a real screen of the Mac and of Windows, the window's first size there, and the notices' "x" with a real helper's browser.
