# The see-through sidebar on the desktop (specs/1-concept.md 8.1 to 8.3, audit 4 item 158)

Claimed by Claude, cloud machine, 2026-12-23. Branch `window-material`.

## Built

- **The choice.** `resolveMaterial` (`packages/desktop/src/main/window-material.ts`) takes plain values and answers `vibrancy`, `mica` or `solid`. Every condition of 8.1 is in it; a value that cannot be read means solid.
- **The window.** The page says whether the new design is on and whether "Translucent sidebar" is on (`set-window-design`); the window changes first and then answers (`window-material`), so nothing flashes in either direction. Material, background colour, the Mac's traffic lights (16,16) and the Windows caption buttons (44 px, `#ECEBEF`) go on and off at run time. `transparent: true` is never used.
- **The next start.** The last word is stored as `windowDesign` in the settings store and removed when the design is off, so a window opens with its material instead of changing after it shows. Nothing is stored for a person who never had the design on.
- **A page that is not there.** A window is solid 5 seconds after it opened if its page has said nothing, and at once after a crash, a failed load or a reload, until a page speaks again.
- **Read again** when the system says its look changed, at every focus, and on leaving full screen. A theme colour from the page never replaces the clear colour.
- **Embedded pages on a Mac** (Electron issue 41979): solid before the page shows, the material back 200 ms after it has gone. `native-views.ts` keeps the list: the Browser's page, its chat card and step pill, and the cloud computer's screen, which is the same kind of view.
- **The page.** `html[data-vxs-material]` exists in the desktop app only, and only while the frame stands (`packages/app/src/signature/frame/window-material.ts` and `.css`). Everything right of the sidebar stays painted by the page itself, so a gap cannot show the wallpaper. In the inset frame the sidebar and the strip round the card are one surface. The web build has no attribute and looks as before.

## Chosen where the spec leaves room

- **A light system.** Vector is always dark, but the system's material is light there. With 8.1's tints the sidebar would turn grey and its small text fall to 3.3 to 3.5:1. On a light system the tint is 0.95, which lands on the brightest colour the spec allows for (4.6:1). Forcing the whole app dark for the system would also turn every web page in the Browser dark, so it was not done.
- **The solid colour** follows the page's own mode, not the system's: otherwise a light system would put white behind a dark page.
- **The slim rail** has the sidebar's tint, as 7.2 says. The drawer of 7.3 is not built; when it is, it is solid.
- **A dialog or a menu over the Browser's page** keeps the window solid. The sidebar would otherwise change with every menu.
- **Inset frame, solid:** the strip has the sidebar's colour on the desktop, so the sidebar and the strip stay one surface when the material goes. The web build keeps its darker strip.
- **More contrast**, asked for by the system or by Settings > Accessibility > High contrast mode: the sidebar is solid. The stronger text and lines are those of `packages/ui/src/signature/tokens.css`, which go further than 8.3.
- **Forced colours:** the system draws the colours, and the sidebar's edge, the current row and the focus get outlines. 8.3 also recolours the current row, which would leave its small text unreadable.
- **Full screen on a Mac:** the lights move after full screen has been left.

## Not tried here

This machine has no Mac, no Windows and no Electron. What the tests hold is what the app asks of Electron and in what order, and what the page leaves unpainted. How the material looks, whether any change flashes, and whether vibrancy wipes an embedded page were not seen.

## A person must try

On a real Mac and on a real Windows 11 PC (22H2 or later), with a bright wallpaper and Translucent sidebar on:

1. The sidebar takes a little of the wallpaper's colour. Nothing else does: the stage, Settings, a dialog, the command list, the tour, a crash or error page.
2. System in dark, then in light: the text in the sidebar stays easy to read, and the page stays dark.
3. Reduce transparency (Mac: Accessibility, Display. Windows: Colours, Transparency effects) on and off, then click the window: solid, then see-through. The same with Increase contrast or a contrast theme.
4. Mac: open the Browser panel, load a page, open and close a menu over it, switch sessions, close the panel. The page never disappears; the sidebar is solid for as long and returns. The same with the cloud computer's screen.
5. Full screen and back, also with the switch changed in between: the traffic lights stand in the middle of the 44 px header, 16 px from the left.
6. Click another app: the sidebar stays calm when the window is inactive. Minimise, hide and bring back. On Windows also maximise, snap to one half and restore: the sidebar keeps its tint and no caption bar appears.
7. The new design's switch off and on, twice quickly: no white or black flash, today's window with the lights at their old place, then the new one again. Two windows at once.
8. Quit and start again: no flash at the start. Zoom in and out: on Windows the caption buttons grow with the header.
9. The inset frame, the slim rail and the hidden sidebar.
10. Windows 10, or Windows 11 before 22H2: solid, and nothing else is different.
