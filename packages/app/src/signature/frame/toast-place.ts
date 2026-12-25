// Where the toast stands (U56.2): over the message box when the chat shows one, as the Research board draws it, else 20 px
// from the bottom of the stage, as More and Artifacts do. A dialog and the tour's card keep their buttons free: the toast
// goes to the first place that is clear of them.
import { createEffect, createSignal, onCleanup } from "solid-js"
import { stageLeft } from "./stage-left"

export type Box = { left: number; top: number; right: number; bottom: number }
export type ToastSpot = { x: number; x2: number; y?: number; y2?: number; align: "center" | "flex-start" | "flex-end" }

const EDGE = 20
const SIDE = 16
const GAP = 8
/** Under the header, whose buttons stay free too. In the desktop app the header starts under the window's own strip. */
const TOP = 56
/** Beside an open sidebar a narrow window has no room left for a toast: it takes the whole width there. */
const ROOM = 300

const clear = (a: Box, b: Box) => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom

/** `dock` is the message box with what stands on it; `keep` is what must not be covered. */
export function toastSpot(input: {
  window: { width: number; height: number }
  /** The left edge of the stage, and how tall the strip of the window's own buttons above it is. */
  left: number
  strip?: number
  toast: { width: number; height: number }
  dock?: Box
  keep: Box[]
}): ToastSpot {
  const across = (x: number, x2: number) => (input.window.width - x - x2 < ROOM ? { x: 0, x2: 0 } : { x, x2 })
  const stage = across(input.left, 0)
  const top = TOP + (input.strip ?? 0)
  const spots: ToastSpot[] = [
    ...(input.dock
      ? [
          {
            ...across(input.dock.left, input.window.width - input.dock.right),
            y2: input.window.height - input.dock.top + GAP,
            align: "center" as const,
          },
        ]
      : []),
    { ...stage, y2: EDGE, align: "center" },
    { ...stage, y: top, align: "center" },
    { ...stage, y2: EDGE, align: "flex-start" },
    { ...stage, y2: EDGE, align: "flex-end" },
    { ...stage, y: top, align: "flex-start" },
    { ...stage, y: top, align: "flex-end" },
  ]
  const keep = input.dock ? [...input.keep, input.dock] : input.keep
  // A full-screen dialog leaves nothing clear: its buttons are at its foot, so the toast goes to the top.
  return (
    spots.find((spot) => {
      const at = area(spot, input)
      // A question can reach up to the header: over it there is no place then.
      return at.top >= top && keep.every((box) => clear(box, at))
    }) ?? spots.find((spot) => spot.y !== undefined)!
  )
}

function area(
  spot: ToastSpot,
  input: { window: { width: number; height: number }; toast: { width: number; height: number } },
): Box {
  const right = input.window.width - spot.x2
  const left =
    spot.align === "center"
      ? (spot.x + right - input.toast.width) / 2
      : spot.align === "flex-start"
        ? spot.x + SIDE
        : right - SIDE - input.toast.width
  const top = spot.y ?? input.window.height - (spot.y2 ?? 0) - input.toast.height
  return { left, right: left + input.toast.width, top, bottom: top + input.toast.height }
}

const shows = (element: Element) => {
  const box = element.getBoundingClientRect()
  return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden"
}

/**
 * The message box of a chat, or that of an installed agent's page, unless a place or a dialog covers it. The chat card
 * over the browser's page has none for this: it moves up for a toast, so a toast that stood on its message box would
 * push it up without end.
 */
function dockBox(region: HTMLElement) {
  return [...document.querySelectorAll('[data-component="session-prompt-dock"], [data-vxs-agent="composer"]')]
    .filter((dock) => shows(dock) && !dock.closest("[data-vxs-run]"))
    .filter((dock) => {
      const box = dock.getBoundingClientRect()
      const top = document
        .elementsFromPoint(box.left + box.width / 2, box.bottom - Math.min(40, box.height / 2))
        .find((element) => !region.contains(element))
      return !!top && dock.contains(top)
    })
    .map((dock) => dock.getBoundingClientRect())[0]
}

/** Keeps the region in its place while a toast shows. Dialogs, the tour and the message box all move by themselves, so
    it looks again a few times a second rather than listening to each of them. */
export function createToastPlace() {
  const [shown, setShown] = createSignal(false)
  const [region, setRegion] = createSignal<HTMLDivElement>()
  createEffect(() => region()?.style.setProperty("--vxs-stage-left", `${stageLeft()}px`))
  createEffect(() => {
    const element = region()
    if (!shown() || !element) return
    const place = () => {
      const toast = element.querySelector<HTMLElement>('[data-vxs="toast"]:not([hidden])')
      if (!toast || document.documentElement.dataset.shell !== "signature") return
      const spot = toastSpot({
        window: { width: innerWidth, height: innerHeight },
        left: stageLeft(),
        strip: parseFloat(document.documentElement.style.getPropertyValue("--vector-native-chrome-height")) || 0,
        toast: { width: toast.offsetWidth, height: toast.offsetHeight },
        dock: dockBox(element),
        keep: [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')]
          .filter(shows)
          .map((dialog) => dialog.getBoundingClientRect()),
      })
      const set = (name: string, value: string) => {
        if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value)
      }
      set("--vxs-toast-x", `${spot.x}px`)
      set("--vxs-toast-x2", `${spot.x2}px`)
      set("--vxs-toast-y", spot.y === undefined ? "auto" : `${spot.y}px`)
      set("--vxs-toast-y2", spot.y2 === undefined ? "auto" : `${spot.y2}px`)
      set("--vxs-toast-align", spot.align)
    }
    queueMicrotask(place)
    const timer = setInterval(place, 150)
    window.addEventListener("resize", place)
    onCleanup(() => {
      clearInterval(timer)
      window.removeEventListener("resize", place)
    })
  })
  return { ref: setRegion, shown: setShown }
}
