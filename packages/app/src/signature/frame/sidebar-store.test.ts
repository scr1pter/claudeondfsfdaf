import { describe, expect, test } from "bun:test"
import { draggedSidebar, sidebarCeiling, type SidebarMode } from "./sidebar-store"

const full = (width: number) => ({ mode: "expanded" as const, width })
/** A drag through `edges`, each step starting from what the one before showed. */
const drag = (from: SidebarMode, edges: number[], ceiling = 460) =>
  edges.reduce<SidebarMode[]>((seen, edge) => [...seen, draggedSidebar(edge, seen.at(-1) ?? from, ceiling).mode], [])

describe("draggedSidebar", () => {
  test("keeps a full width between 228 and 460", () => {
    expect(draggedSidebar(300, "expanded", 460)).toEqual(full(300))
    expect(draggedSidebar(900, "expanded", 460)).toEqual(full(460))
    expect(draggedSidebar(200, "expanded", 460)).toEqual(full(228))
    expect(draggedSidebar(168, "expanded", 460)).toEqual(full(228))
  })

  test("snaps to the rail clearly below 228 and to hidden at the window's edge", () => {
    expect(draggedSidebar(167, "expanded", 460)).toEqual({ mode: "rail" })
    expect(draggedSidebar(20, "rail", 460)).toEqual({ mode: "rail" })
    expect(draggedSidebar(19, "rail", 460)).toEqual({ mode: "hidden" })
    expect(draggedSidebar(19, "expanded", 460)).toEqual({ mode: "hidden" })
    expect(draggedSidebar(-200, "expanded", 460)).toEqual({ mode: "hidden" })
  })

  test("gives 12 px between in and out, so a resting pointer does not flicker", () => {
    expect(drag("expanded", [168, 167, 170, 179, 180, 170, 167])).toEqual([
      "expanded",
      "rail",
      "rail",
      "rail",
      "expanded",
      "expanded",
      "rail",
    ])
    expect(drag("rail", [20, 19, 25, 31, 32, 20, 19])).toEqual([
      "rail",
      "hidden",
      "hidden",
      "hidden",
      "rail",
      "rail",
      "hidden",
    ])
  })

  test("goes back the way it came in one drag, at the pointer's width", () => {
    expect(drag("expanded", [100, 0, 100, 300])).toEqual(["rail", "hidden", "rail", "expanded"])
    expect(draggedSidebar(300, "hidden", 460)).toEqual(full(300))
    expect(draggedSidebar(190, "rail", 460)).toEqual(full(228))
  })

  test("stops at the ceiling", () => {
    expect(draggedSidebar(400, "expanded", 340)).toEqual(full(340))
    expect(draggedSidebar(400, "expanded", 100)).toEqual(full(228))
  })

  test("does not open a rail when not even the smallest width fits", () => {
    expect(draggedSidebar(400, "rail", 180)).toEqual({ mode: "rail" })
    expect(draggedSidebar(400, "hidden", 180)).toEqual({ mode: "rail" })
  })
})

test("sidebarCeiling keeps 420 px for the chat", () => {
  expect(sidebarCeiling(1520, 0)).toBe(460)
  expect(sidebarCeiling(800, 0)).toBe(380)
  expect(sidebarCeiling(1000, 240)).toBe(340)
})
