import { afterEach, describe, expect, test } from "bun:test"
import { findTarget } from "./targets"

afterEach(() => document.body.replaceChildren())

/** Elements at given places: happy-dom lays nothing out. */
function draw(html: string, boxes: Record<string, [number, number, number, number]>) {
  document.body.innerHTML = html
  Object.entries(boxes).forEach(([selector, [x, y, width, height]]) => {
    document.querySelector(selector)!.getBoundingClientRect = () => new DOMRect(x, y, width, height)
  })
}
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height })

describe("the lit places", () => {
  const prompt = `<div data-vxs-prompt><form data-vxs-composer="box"></form><div data-component="vxs-chip-row"></div></div>`

  test("stop 1 is the message box with the chips under it, and nothing without the box", () => {
    draw(prompt, { form: [100, 400, 500, 50], '[data-component="vxs-chip-row"]': [100, 458, 500, 24] })
    expect(findTarget(1)).toEqual({ rect: rect(100, 400, 500, 82), radius: 14 })
    draw(prompt, { '[data-component="vxs-chip-row"]': [100, 458, 500, 24] })
    expect(findTarget(1)).toBeUndefined()
  })

  test("stop 2 is Live and the list, or the list alone, as wide as the rows", () => {
    const sidebar = `<section data-vxs-part="live"></section><div data-vxs-part="sidebar-scroller"></div>`
    draw(sidebar, {
      '[data-vxs-part="live"]': [8, 208, 212, 200],
      '[data-vxs-part="sidebar-scroller"]': [0, 408, 228, 400],
    })
    expect(findTarget(2)).toEqual({ rect: rect(8, 208, 212, 600), radius: 10 })
    draw(sidebar, { '[data-vxs-part="sidebar-scroller"]': [0, 190, 228, 618] })
    expect(findTarget(2)?.rect).toEqual(rect(8, 190, 212, 618))
  })

  test("stop 3 is the header's tools, and nothing where Changes is not among them", () => {
    const tools = (names: string[]) =>
      `<header data-vxs-header>${names.map((name) => `<button data-vxs-tool="${name}"></button>`).join("")}</header>`
    draw(tools(["changes", "terminal", "panels"]), {
      '[data-vxs-tool="changes"]': [900, 10, 100, 24],
      '[data-vxs-tool="terminal"]': [1004, 10, 80, 24],
    })
    // The Panels button here has no size: it is not drawn, so it is left out.
    expect(findTarget(3)).toEqual({ rect: rect(900, 10, 184, 24), radius: 6 })
    draw(tools(["terminal"]), { '[data-vxs-tool="terminal"]': [1004, 10, 80, 24] })
    expect(findTarget(3)).toBeUndefined()
  })

  test("stop 4 is the Search row, and nothing when it is outside the window", () => {
    const row = `<button data-tour="tour-search"></button>`
    draw(row, { button: [8, 78, 367, 28] })
    expect(findTarget(4)).toEqual({ rect: rect(8, 78, 367, 28), radius: 7 })
    draw(row, { button: [-400, 78, 367, 28] })
    expect(findTarget(4)).toBeUndefined()
  })
})
