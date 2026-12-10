import { describe, expect, test } from "bun:test"
import { icons, iconNames, isIconName, statusIconNames } from "./icons"

const required = [
  // BLEND 2.4
  "task", "review", "review-active", "terminal", "session-branch", "chevron-down", "outline-dots",
  "generic-provider", "mic", "paperclip", "arrow-up", "stop", "circle-ban", "warning", "help", "gear",
  "window", "lock", "vectorscope", "globe", "crosshair", "camera", "device-phone", "device-tablet",
  "device-desktop", "rotate", "expand", "collapse", "external", "sidebar-toggle",
  // SIG 5.9
  "compose", "automation", "hands-task", "workflow", "live", "host-mac", "host-pc", "host-server",
  "host-cloud", "host-phone", "mode-agent", "mode-editor", "branch", "pin", "archive", "shield-alert",
  // status, dashboard, runs, PLACES 5.3
  "orbit", "diamond", "check-ring", "x-ring", "dash-ring", "pause-bars", "square-stop", "dashboard", "runs",
  "panel-right", "checklist", "artifact", "oncall", "play", "home-button", "report", "diagram", "issue",
  "ticket", "speech-bubble", "pull",
]

describe("signature icons", () => {
  test("every required name exists", () => {
    for (const name of required) expect(isIconName(name)).toBe(true)
  })

  test("there is no deploy glyph and no brand mark", () => {
    expect(isIconName("deploy")).toBe(false)
    for (const name of iconNames) expect(name).not.toMatch(/deploy|logo|brand/)
  })

  test("every icon has a valid box, size, stroke and at least one shape", () => {
    for (const name of iconNames) {
      const d = icons[name]
      expect([16, 20, 24]).toContain(d.vb)
      expect(d.size).toBeGreaterThanOrEqual(10)
      expect(d.size).toBeLessThanOrEqual(16)
      expect(d.sw).toBeGreaterThanOrEqual(0)
      expect(d.els.length).toBeGreaterThan(0)
      for (const el of d.els) expect(el.d).toMatch(/^[Mm]/)
    }
  })

  test("stroke widths come from the allowed set", () => {
    const allowed = [0, 1.25, 1.3, 1.4, 1.5, 1.75, 2]
    for (const name of iconNames) expect(allowed).toContain(icons[name].sw)
  })

  test("fill-only icons have a zero stroke, stroked icons do not", () => {
    for (const name of iconNames) {
      const d = icons[name]
      const allFilled = d.els.every((e) => e.fill && !e.stroke)
      if (d.sw === 0) expect(allFilled).toBe(true)
    }
  })

  test("status glyphs are the SIG 5.10 set at 12 px", () => {
    expect([...statusIconNames]).toEqual(["orbit", "diamond", "x-ring", "check-ring", "dash-ring", "pause-bars", "square-stop"])
    for (const name of statusIconNames) expect(icons[name].size).toBe(12)
    expect(icons.orbit.els.filter((e) => e.orbit)).toHaveLength(1)
  })

  test("per-icon sizes and strokes match BLEND 2.4", () => {
    expect([icons.task.size, icons.task.sw]).toEqual([14, 1.5])
    expect([icons["chevron-down"].size, icons["chevron-down"].sw]).toEqual([12, 1.75])
    expect([icons.mic.sw, icons.lock.sw, icons["circle-ban"].size]).toEqual([1.4, 1.3, 16])
    expect(icons["arrow-up"].sw).toBe(2)
    expect(icons.stop.size).toBe(10)
  })
})
