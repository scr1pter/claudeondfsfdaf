// UI scaling in a browser. A page cannot set the browser's own zoom, and with the CSS `zoom` property alone scripts still
// see the window's pixels while every length they write is scaled again: menus open beside their buttons, a drag runs
// away from the pointer. So, while the scale is not 100 %, scripts are told what the browser's own zoom would tell them:
// a smaller (or larger) window, with rectangles and pointer positions in its pixels. At 100 % nothing here is in place.
// Media queries still see the real window.

type Restore = () => void

const root = () => document.documentElement
let restore: Restore[] = []
let current = 1

/** Redefines one property of an object, and remembers how to put it back. */
function patch(target: object, name: string, make: (before: PropertyDescriptor) => PropertyDescriptor) {
  const before = Object.getOwnPropertyDescriptor(target, name)
  if (!before?.configurable) return
  Object.defineProperty(target, name, { ...before, ...make(before) })
  restore.push(() => Object.defineProperty(target, name, before))
}

/** `convert` a getter's number. An event made by a script already holds the page's pixels. */
function getters(target: object, names: string[], convert: (value: number) => number) {
  names.forEach((name) =>
    patch(target, name, (before) => ({
      get(this: unknown) {
        const value: number = before.get?.call(this)
        return this instanceof Event && !this.isTrusted ? value : convert(value)
      },
    })),
  )
}

const rect = (box: DOMRect, scale: number) =>
  new DOMRect(box.x / scale, box.y / scale, box.width / scale, box.height / scale)

function rects(target: object, scale: number) {
  patch(target, "getBoundingClientRect", (before) => ({
    value(this: unknown) {
      return rect(before.value.call(this), scale)
    },
  }))
  patch(target, "getClientRects", (before) => ({
    value(this: unknown) {
      const list = Array.from(before.value.call(this) as DOMRectList, (box) => rect(box, scale))
      return Object.assign(list, { item: (index: number) => list[index] ?? null })
    },
  }))
}

/** Whether rectangles are in the window's pixels under `zoom`, as the standard has it. Older engines differ. */
function standard() {
  const probe = document.createElement("div")
  probe.style.cssText = "position:fixed;width:100px;height:1px;zoom:2;visibility:hidden"
  root().append(probe)
  const width = probe.getBoundingClientRect().width / Number(getComputedStyle(root()).zoom || 1)
  probe.remove()
  return Math.abs(width - 200) < 1
}

/** How many of the window's pixels one of the page's is, for what a scale does not change (`screenX`). */
export const pageScale = () => current

export function scalePage(scale: number) {
  if (scale === current) return
  restore.reverse().forEach((put) => put())
  restore = []
  current = scale
  if (scale === 1) {
    delete root().dataset.vxsScaled
    root().style.removeProperty("--vxs-zoom")
    return void window.dispatchEvent(new Event("resize"))
  }
  root().style.setProperty("--vxs-zoom", `${scale}`)
  root().dataset.vxsScaled = ""
  if (standard()) {
    const divide = (value: number) => value / scale
    const multiply = (value: number) => value * scale
    getters(window, ["innerWidth", "innerHeight"], divide)
    // A canvas (the terminal) draws as many pixels as the screen shows.
    getters(window, ["devicePixelRatio"], multiply)
    if (window.visualViewport)
      getters(VisualViewport.prototype, ["width", "height", "offsetLeft", "offsetTop", "pageLeft", "pageTop"], divide)
    getters(
      MouseEvent.prototype,
      ["clientX", "clientY", "pageX", "pageY", "x", "y", "offsetX", "offsetY", "movementX", "movementY"],
      divide,
    )
    if ("Touch" in window) getters(Touch.prototype, ["clientX", "clientY", "pageX", "pageY"], divide)
    rects(Element.prototype, scale)
    rects(Range.prototype, scale)
    for (const target of [Document.prototype, ShadowRoot.prototype])
      for (const name of ["elementFromPoint", "elementsFromPoint", "caretPositionFromPoint", "caretRangeFromPoint"])
        patch(target, name, (before) => ({
          value(this: unknown, x: number, y: number, ...rest: unknown[]) {
            return before.value.call(this, x * scale, y * scale, ...rest)
          },
        }))
  }
  // As after the browser's own zoom: what measured the window measures it again.
  window.dispatchEvent(new Event("resize"))
}
