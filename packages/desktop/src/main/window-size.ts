import type { Rectangle } from "electron"

/** Of each side of the screen, without its menu bar, Dock or taskbar: Vector opens large, and still as a window. */
const SHARE = 0.9
/** The size Vector opened with before, whatever the screen. */
const FORMER = { width: 1280, height: 800 }

/** The size of a window nobody has sized. */
export function openingSize(workArea: Rectangle) {
  return { width: Math.round(workArea.width * SHARE), height: Math.round(workArea.height * SHARE) }
}

/**
 * Where a window opens: as it was left. In the middle of its screen where it still has the former size, which was saved
 * without anyone choosing it, and where its place was lost with a screen, which gives the opening size in the corner. A
 * maximized or full-screen window becomes that again by itself, and these are the bounds it goes back to. Without a
 * place, as at the first start, the system puts it in the middle.
 */
export function openingBounds(
  saved: { x?: number; y?: number; width: number; height: number },
  primary: Rectangle,
  workArea: (saved: Rectangle) => Rectangle,
) {
  const { x, y, width, height } = saved
  if (x === undefined || y === undefined) return { x, y, width, height }
  const first = openingSize(primary)
  const lost = x === 0 && y === 0 && width === first.width && height === first.height
  if (!lost && !former(saved)) return { x, y, width, height }
  // The corner may be on another screen than the primary one, whose size this is.
  const area = lost ? primary : workArea({ x, y, width, height })
  const size = openingSize(area)
  return {
    x: area.x + Math.round((area.width - size.width) / 2),
    y: area.y + Math.round((area.height - size.height) / 2),
    ...size,
  }
}

/** Windows rounds to whole pixels of a scaled screen, so the size can come back a pixel or two off. */
function former(size: { width: number; height: number }) {
  return Math.abs(size.width - FORMER.width) <= 2 && Math.abs(size.height - FORMER.height) <= 2
}
