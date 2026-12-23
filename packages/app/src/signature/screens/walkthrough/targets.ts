// The four places the quick tour lights, measured where they are now: the sidebar may be 228 px wide or 460, and New
// session has no Changes. Each place is the smallest box round its visible parts.
import type { SpotRect } from "@/features/onboarding/spotlight-geometry"
import type { Target } from "./geometry"
import type { Stop } from "./stops"

const PROMPT = "[data-vxs-prompt]"
const LIVE = '[data-vxs-part="live"]'
const SCROLLER = '[data-vxs-part="sidebar-scroller"]'
const TOOL = "[data-vxs-header] [data-vxs-tool]"
/** The sidebar's rows sit this far inside its edges; the scroller itself reaches them. */
const ROW_INSET = 8

/** Undefined when nothing of the place is connected, sized and inside the window. */
export function findTarget(id: Stop["id"], root: ParentNode = document): Target | undefined {
  if (id === 1) {
    const box = visible(root, `${PROMPT} [data-vxs-composer="box"]`)
    // The chips row alone is not the message box.
    if (!box.length) return
    return target([...box, ...visible(root, `${PROMPT} [data-component="vxs-chip-row"]`)], 14)
  }
  if (id === 2) {
    const list = visible(root, SCROLLER).map((rect) => ({
      ...rect,
      left: rect.left + ROW_INSET,
      width: rect.width - 2 * ROW_INSET,
    }))
    return target([...visible(root, LIVE), ...list], 10)
  }
  if (id === 3) {
    // New session keeps Terminal alone: with no Changes there, the words would point at the wrong thing.
    if (!visible(root, '[data-vxs-header] [data-vxs-tool="changes"]').length) return
    return target(visible(root, TOOL), 6)
  }
  return target(visible(root, '[data-tour="tour-search"]'), 7)
}

function visible(root: ParentNode, selector: string): SpotRect[] {
  return Array.from(root.querySelectorAll(selector)).flatMap((element) => {
    const rect = element.getBoundingClientRect()
    if (!element.isConnected || rect.width <= 0 || rect.height <= 0) return []
    if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) return []
    return [{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }]
  })
}

function target(rects: SpotRect[], radius: number): Target | undefined {
  if (!rects.length) return
  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  return {
    rect: {
      left,
      top,
      width: Math.max(...rects.map((rect) => rect.left + rect.width)) - left,
      height: Math.max(...rects.map((rect) => rect.top + rect.height)) - top,
    },
    radius,
  }
}
