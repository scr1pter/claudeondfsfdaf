// Composer chip state (U11). Run: bun test src/components/prompt-input/chip-state.test.ts
import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import {
  COMPOSER_MODES,
  EFFORT_ORDER,
  composerModeChange,
  composerModeMeta,
  composerModeOf,
  createEffort,
  createSendState,
  effortIndexOf,
  effortSegments,
  effortValueAt,
  effortVariants,
  sendKind,
  speedMeta,
} from "./chip-state"

describe("mode", () => {
  test("is derived from plan mode first, then auto-accept", () => {
    expect(composerModeOf(false, false)).toBe("manual")
    expect(composerModeOf(false, true)).toBe("full")
    expect(composerModeOf(true, true)).toBe("plan")
  })
  test("keeps today's labels, descriptions and dots, with tokens for Signature", () => {
    expect(COMPOSER_MODES.map((mode) => mode.label)).toEqual(["Manual", "Plan", "Full access"])
    expect(composerModeMeta("plan").description).toBe("Plan and explain only — no file changes")
    expect(composerModeMeta("full").token).toBe("var(--vxs-dot-full)")
  })
  test("a pick turns plan and full access on or off", () => {
    expect(composerModeChange("plan")).toEqual({ plan: true, full: false })
    expect(composerModeChange("full")).toEqual({ plan: false, full: true })
    expect(composerModeChange("manual")).toEqual({ plan: false, full: false })
  })
})

describe("effort", () => {
  const all = ["low", "medium", "high", "xhigh"]
  test("today's list keeps Default first for the slider and the cycle command", () => {
    expect(effortVariants(all)).toEqual(["default", "low", "medium", "high", "xhigh"])
    expect(effortIndexOf(effortVariants(all), undefined)).toBe(0)
    expect(effortIndexOf(effortVariants(all), "high")).toBe(3)
    expect(effortValueAt(effortVariants(all), 0)).toBeUndefined()
    expect(effortValueAt(effortVariants(all), 9)).toBe("xhigh")
  })
  test("segments follow the board's order Light, Default, Balanced, Extra, Max, mapped by label", () => {
    const segments = effortSegments(all, "medium")
    expect(segments.map((s) => s.label)).toEqual([...EFFORT_ORDER])
    expect(segments.map((s) => s.value)).toEqual(["low", undefined, "medium", "high", "xhigh"])
    expect(segments.map((s) => s.lit)).toEqual([true, true, true, false, false])
    expect(segments.find((s) => s.current)?.label).toBe("Balanced")
  })
  test("Default lights two segments (it is the second one); Light lights one; Max lights all", () => {
    expect(effortSegments(all, undefined).filter((s) => s.lit).length).toBe(2)
    expect(effortSegments(all, "low").filter((s) => s.lit).length).toBe(1)
    expect(effortSegments(all, "xhigh").every((s) => s.lit)).toBe(true)
    expect(effortSegments(["low", "medium", "high", "max"], "max").every((s) => s.lit)).toBe(true)
  })
  test("a model without a level shows only the segments it has", () => {
    expect(effortSegments(["medium", "high"], "high").map((s) => s.label)).toEqual(["Default", "Balanced", "Extra"])
    expect(effortSegments(["minimal", "medium"], "minimal")[0]).toEqual({ label: "Light", value: "minimal", lit: true, current: true })
  })
  test("createEffort writes through the variant setter, by segment or by today's index", () => {
    const written: (string | undefined)[] = []
    createRoot((dispose) => {
      const effort = createEffort({ list: () => all, current: () => "medium", set: (value) => written.push(value) })
      expect(effort.label()).toBe("Balanced")
      expect(effort.isMax()).toBe(false)
      expect(effort.visible()).toBe(true)
      expect(effort.description()).toBe("Balances response speed with careful reasoning for everyday engineering work.")
      effort.select(effort.segments()[0]!)
      effort.select(effort.segments()[1]!)
      effort.selectIndex(4)
      dispose()
    })
    expect(written).toEqual(["low", undefined, "xhigh"])
  })
  test("no variants hides the chip", () => {
    createRoot((dispose) => {
      expect(createEffort({ list: () => [], current: () => undefined, set: () => {} }).visible()).toBe(false)
      dispose()
    })
  })
})

describe("speed", () => {
  test("labels and dots come from research-model", () => {
    expect(speedMeta("normal").label).toBe("Normal")
    expect(speedMeta("research").preview).toBe(true)
    expect(speedMeta("fast").dot).toBe("#9b6cff")
  })
})

describe("send", () => {
  test("Stop while working with an empty draft, Queue when Enter queues, Run in shell mode, else Send", () => {
    expect(sendKind({ working: true, blank: true, queueing: false, shell: false })).toBe("stop")
    expect(sendKind({ working: true, blank: false, queueing: true, shell: false })).toBe("queue")
    expect(sendKind({ working: false, blank: false, queueing: false, shell: true })).toBe("run")
    expect(sendKind({ working: false, blank: true, queueing: false, shell: false })).toBe("send")
  })
  test("createSendState: blank counts text, images and comments; disabled only when idle and blank", () => {
    createRoot((dispose) => {
      const idle = createSendState({ text: () => "  ", images: () => 0, comments: () => 0, working: () => false, shell: () => false, queues: () => true })
      expect(idle.blank()).toBe(true)
      expect(idle.disabled()).toBe(true)
      expect(idle.queueing()).toBe(false)
      const image = createSendState({ text: () => "", images: () => 1, comments: () => 0, working: () => true, shell: () => false, queues: () => true })
      expect(image.blank()).toBe(false)
      expect(image.queueing()).toBe(true)
      expect(image.kind()).toBe("queue")
      const stop = createSendState({ text: () => "", images: () => 0, comments: () => 0, working: () => true, shell: () => false, queues: () => true })
      expect(stop.stopping()).toBe(true)
      expect(stop.disabled()).toBe(false)
      dispose()
    })
  })
})
