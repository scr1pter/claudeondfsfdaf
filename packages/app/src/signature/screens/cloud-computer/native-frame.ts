// Keeps the cloud computer's native view on its frame (U49; cloud-computer.md section 4, "Fitting" and "Covering"). The
// view is not part of the page: the main process draws it over everything here, at the bounds this reports. So it is
// moved with the frame, and hidden while anything of the page lies over it.
import { createEffect, onCleanup, onMount } from "solid-js"
import type { HostedPaneBounds } from "@/context/platform"
import { covered } from "@/features/cloud/hosted/hosted-pane-model"

type Place = { id: string; bounds: HostedPaneBounds; visible: boolean }

// The panel, the sidebar and a menu move for a moment after they change: the frame is followed until they rest.
const FOLLOW_MS = 400
const MOVES = /width|height|left|right|top|bottom|inset|transform|translate|scale|flex|margin|padding|grid/
const NOWHERE = { x: 0, y: 0, width: 0, height: 0 }

/** The computer's screen is 1280x800. The largest frame of that shape in the space, in steps of 4 px. */
export function fitFrame(width: number, height: number) {
  const across = Math.max(0, Math.min(width, height * 1.6))
  const fitted = Math.floor(across / 4) * 4
  return { width: fitted, height: Math.floor(fitted / 1.6) }
}

export function useNativeFrame(input: {
  /** The box the view fills. */
  frame: () => HTMLElement | undefined
  /** The run whose view stands there. */
  id: () => string | undefined
  /** The view is live and nothing the app knows of lies over it. */
  wanted: () => boolean
  place: (input: Place) => void
}) {
  let frameRequest: number | undefined
  let until = 0
  let last: Place | undefined

  const bounds = () => {
    const box = input.frame()?.getBoundingClientRect()
    return box ? { x: box.x, y: box.y, width: box.width, height: box.height } : NOWHERE
  }

  const send = (next: Place) => {
    if (last && same(last, next)) return
    last = next
    input.place(next)
  }

  const measure = () => {
    const id = input.id()
    const element = input.frame()
    if (last && last.id !== id) send({ ...last, visible: false })
    if (!id || !element) return
    const box = element.getBoundingClientRect()
    const visible =
      input.wanted() &&
      document.visibilityState === "visible" &&
      box.width > 0 &&
      box.height > 0 &&
      // A closed side panel keeps its panes, out of reach.
      !element.closest("[inert]") &&
      !covered(box, layersOver(element))
    send({ id, bounds: bounds(), visible })
  }

  const tick = () => {
    frameRequest = undefined
    measure()
    if (performance.now() < until) request()
  }
  const request = () => (frameRequest ??= requestAnimationFrame(tick))
  const follow = () => {
    until = performance.now() + FOLLOW_MS
    request()
  }

  // Hiding does not wait for a frame: what covers the view is already on its way.
  createEffect(() => {
    input.id()
    if (!input.wanted()) measure()
    follow()
  })

  onMount(() => {
    const resized = new ResizeObserver(follow)
    const element = input.frame()
    if (element) resized.observe(element)
    resized.observe(document.body)

    // Menus, popovers, tooltips and toasts are drawn in containers of their own at the end of the body.
    const drawn = new MutationObserver(() => {
      watchLayers()
      follow()
    })
    const watchLayers = () => {
      drawn.observe(document.body, { childList: true })
      layerRoots(element).forEach((layer) => drawn.observe(layer, { childList: true, subtree: true }))
    }
    watchLayers()

    const hidden = () => measure()
    const moved = (event: TransitionEvent) => {
      if (MOVES.test(event.propertyName)) follow()
    }
    window.addEventListener("resize", follow)
    document.addEventListener("transitionrun", moved)
    document.addEventListener("visibilitychange", hidden)
    onCleanup(() => {
      resized.disconnect()
      drawn.disconnect()
      window.removeEventListener("resize", follow)
      document.removeEventListener("transitionrun", moved)
      document.removeEventListener("visibilitychange", hidden)
    })
  })

  onCleanup(() => {
    if (frameRequest !== undefined) cancelAnimationFrame(frameRequest)
    if (last?.visible) send({ ...last, visible: false })
  })

  return { bounds }
}

const same = (a: Place, b: Place) =>
  a.id === b.id &&
  a.visible === b.visible &&
  a.bounds.x === b.bounds.x &&
  a.bounds.y === b.bounds.y &&
  a.bounds.width === b.bounds.width &&
  a.bounds.height === b.bounds.height

/** The body's own children apart from the app itself. */
const layerRoots = (frame: Element | undefined) =>
  [...document.body.children].filter((child) => !frame || !child.contains(frame))

const layersOver = (frame: Element) => layerRoots(frame).flatMap(boxes)

/** What a layer draws. A container with no size, or one the pointer goes through, draws nothing itself. */
function boxes(element: Element): DOMRect[] {
  const style = getComputedStyle(element)
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return []
  const box = element.getBoundingClientRect()
  const through = box.width === 0 || box.height === 0 || style.pointerEvents === "none"
  if (through && element.childElementCount > 0) return [...element.children].flatMap(boxes)
  return [box]
}
