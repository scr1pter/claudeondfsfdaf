# The top strip, the sidebar's width and the purple surfaces

The owner's orders of December 25, with a picture of today's Vector on Windows. They win over the boards.

## What it is

- **The sidebar starts at 300 px.** The boards draw 383. The navigation of full-screen Settings starts as wide and gives way in a narrow window as before. A person's own width is kept, also the one from today's design. Limits (228 to 460) and the rail (52) stay.
- **A strip of 40 px along the top of the window, on the Mac and on Windows**, the one today's design has (`components/native-window-chrome*`), in a colour of its own (`--vxs-strip`, `#292634`: like the strip of today's design a little lighter than the sidebar, and a little more purple; the owner, later on December 25), never the sidebar's, with a line under it. It is solid, also with a see-through sidebar. A browser and Linux have none. The buttons Vector draws beside the Browser card's own copy of the app have none either.
- Everything that stood at the window's top starts at `var(--vector-native-chrome-height, 0px)`: the sidebar, its edge, the buttons of a hidden sidebar, Help, coordinated runs, the review sheet, the stopped-engine page, today's full pages. Menus, drawers and dialogs of the new design lie over the strip.
- The room each header kept for the window's buttons is gone: 78 px at the left for the Mac's dots (also on Windows, where nothing stood there) and 138 px at the right for the Windows buttons. The sidebar's three buttons now stand in the column of the row icons under them, and the rail's first button in the line of the header.
- The Mac's dots and the Windows buttons stand where they stand in today's design, so nothing in the window moves when the design is switched.
- **The surfaces are a little more purple.** On the boards the sidebar shows the purple wallpaper behind their window: `#252233` at the top, `#1f1e28` in the middle, `#272231` at the foot, where the value written on them is `#201f24`. The app now paints that itself: sidebar `#211e2b` with a soft purple light at its top and foot (`--vxs-sidebar-glow`), stage `#17151e`, message box and other raised parts `#282631`, menus `#2b2935`, tooltips `#363342`. The see-through sidebar has the same tint, so a wallpaper of another colour no longer decides alone. Text colours, the accent and the status colours stay. High contrast has no light and the same solid colour. The launch screen and the window's own colour before the page is there follow the stage.

- Menus and pickers that reach over the strip in a low window take their clicks themselves, and the model picker ends under it. The page of a stopped engine keeps the strip. In Windows' contrast themes the line is a border, because those drop shadows.
- The shade of every dialog and of the quick tour covers the strip too. Left as is: the Browser panel is as light as on its board, with the purple of the other surfaces.

## For whoever compares boards

Wanted differences, not faults: the sidebar's width when nothing is stored, the left padding of the header and of the sidebar's top row (78 px on the boards), the rail's first button, and in the desktop app the strip itself. The board tools store a width of 383 and put the boards' own surface colours back for their pictures (`BOARD_SURFACES` in `signature-shot.ts`), so they compare as before apart from those paddings.

## Only a person can check

The see-through sidebar on a real Mac and on Windows 11, and the place of the real window buttons in the strip.
