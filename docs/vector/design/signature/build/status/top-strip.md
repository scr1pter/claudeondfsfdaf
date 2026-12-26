# The window's top, the sidebar's width and the purple surfaces

The owner's orders of December 25, with a picture of today's Vector on Windows. They win over the boards.

## What it is

- **The sidebar starts at 300 px.** The boards draw 383. The navigation of full-screen Settings starts as wide and gives way in a narrow window as before. A person's own width is kept, also the one from today's design. Limits (228 to 460) and the rail (52) stay.
- **There is no strip along the top of the window any more** (the owner, in the evening of December 25; for some hours there was one of 40 px). The window's own buttons stand in the app's first row, which is 44 px high, or 48 at the desktop's normal size (see calm-look.md):
  - Mac: the three dots stand at the left of the sidebar's top row, and the sidebar's own buttons follow them. Over the rail and over a hidden sidebar the header leaves them their room; the rail's top 44 px have the header's colour and line, because the dots reach over its edge.
  - Windows: minimize, maximize and close stand at the end of the header, as high as it, on every page. The sidebar's buttons have no window button beside them, so they stand in the column of the row icons under them.
  - A browser and Linux have no such buttons and no room for them.
- Where they stand is written on the page by `components/native-window-chrome.tsx`: `data-vector-native-chrome`, `--vxs-window-left` and `--vxs-window-right`. A row at the window's top left starts at `max(12px, var(--vxs-window-left, 0px))`, one at its top right ends at `calc(12px + var(--vxs-window-right, 0px))`. Today's design keeps its strip.
- **The surfaces are a little more purple.** On the boards the sidebar shows the purple wallpaper behind their window: `#252233` at the top, `#1f1e28` in the middle, `#272231` at the foot, where the value written on them is `#201f24`. The app now paints that itself: sidebar `#211e2b` with a soft purple light at its top and foot (`--vxs-sidebar-glow`), stage `#17151e`, message box and other raised parts `#282631`, menus `#2b2935`, tooltips `#363342`. The see-through sidebar has the same tint, so a wallpaper of another colour no longer decides alone. Text colours, the accent and the status colours stay. High contrast has no light and the same solid colour. The launch screen and the window's own colour before the page is there follow the stage.

- Menus and pickers that reach over a header in a low window take their clicks themselves. Left as is: the Browser panel is as light as on its board, with the purple of the other surfaces.

## For whoever compares boards

Wanted differences, not faults: the sidebar's width when nothing is stored, and without the Mac's dots the left padding of the header and of the sidebar's top row (78 px on the boards). The board tools store a width of 383 and put the boards' own surface colours back for their pictures (`BOARD_SURFACES` in `signature-shot.ts`), so they compare as before apart from those paddings.

## Only a person can check

The see-through sidebar on a real Mac and on Windows 11, and the place of the real window buttons in the first row.
