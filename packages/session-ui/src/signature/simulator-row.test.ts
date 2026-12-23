import { describe, expect, test } from "bun:test"
import type { ToolPart, ToolState } from "@vectordevai/sdk/v2"
import { simulatorRow, simulatorThumb } from "./simulator-row"

const part = (state: ToolState): ToolPart => ({
  id: "p1",
  sessionID: "s1",
  messageID: "m1",
  type: "tool",
  callID: "c1",
  tool: "simulator",
  state,
})
const running = (metadata: Record<string, unknown>, title?: string) =>
  part({ status: "running", input: {}, title, metadata, time: { start: 0 } })
const done = (metadata: Record<string, unknown>, title = "", seconds = 1) =>
  part({ status: "completed", input: {}, output: "", title, metadata, time: { start: 0, end: seconds * 1000 } })
const error = (metadata: Record<string, unknown>, message: string, seconds = 1) =>
  part({ status: "error", input: {}, error: message, metadata, time: { start: 0, end: seconds * 1000 } })
const app = { action: "run", target: "Vector Remote", device: "iPhone 17 Pro" }

describe("simulatorRow", () => {
  test("a build names the app, the device and how long it took", () => {
    expect(simulatorRow(running(app))).toMatchObject({
      state: "running",
      text: "Building Vector Remote · iPhone 17 Pro",
      result: undefined,
    })
    const built = { state: "done" as const, text: "Built and opened Vector Remote · iPhone 17 Pro", result: "38s" }
    expect(simulatorRow(done(app, "", 38))).toEqual(built)
    expect(simulatorRow(done(app, "Built and opened Vector Remote", 38))).toEqual(built)
    expect(simulatorRow(done(app, built.text, 38))).toEqual(built)
  })

  test("a failed build counts its errors, whether the call completed or not", () => {
    const failed = { state: "failed" as const, text: "Build failed · 2 errors", result: "41s" }
    expect(simulatorRow(done({ ...app, errors: 2 }, "", 41))).toEqual(failed)
    expect(simulatorRow(done(app, "Build failed · 2 errors", 41))).toEqual(failed)
    expect(simulatorRow(error({ ...app, errors: 2 }, "xcodebuild failed", 41))).toEqual(failed)
    expect(simulatorRow(error({ ...app, errors: 1 }, "xcodebuild failed", 41)).text).toBe("Build failed · 1 error")
  })

  test("a step uses the engine's title, else its action and label", () => {
    expect(simulatorRow(running({ action: "tap", label: "Done" }, "Tapping “Done”")).text).toBe("Tapping “Done”")
    expect(simulatorRow(running({ action: "tap", label: "Done" })).text).toBe("Tapping “Done”")
    expect(simulatorRow(done({ action: "home", device: "iPhone 17 Pro" }))).toEqual({
      state: "done",
      text: "Went Home",
      result: undefined,
    })
    expect(simulatorRow(done({ action: "constructor" })).text).toBe("")
    expect(simulatorRow(part({ status: "pending", input: { action: "tap" }, raw: "" })).text).toBe("Tapping")
  })

  test("the person's control and Stop", () => {
    expect(simulatorRow(running({ action: "tap", paused: true }, "Tapping “Done”"))).toEqual({
      state: "paused",
      text: "Vector is paused",
    })
    expect(simulatorRow(error({ ...app, interrupted: true }, "Tool execution aborted"))).toEqual({
      state: "stopped",
      text: "Stopped by you",
    })
  })

  test("another failure shows its message on one line", () => {
    expect(simulatorRow(error({ action: "tap" }, "Error: The screen\n changed"))).toMatchObject({
      state: "failed",
      text: "The screen changed",
    })
    expect(simulatorRow(error(app, "The user said no"))).toMatchObject({ state: "failed", text: "The user said no" })
  })

  test("values that are not text are ignored", () => {
    expect(simulatorRow(done({ action: "run", target: { a: 1 }, device: 4, errors: "2" })).text).toBe(
      "Built and opened",
    )
  })
})

describe("simulatorThumb", () => {
  const thumb = (value: unknown) => simulatorThumb(done({ action: "tap", thumb: value }))

  test("takes a base64 JPEG, with or without its data URL", () => {
    expect(thumb("/9j/4AAQ")).toBe("data:image/jpeg;base64,/9j/4AAQ")
    expect(thumb("data:image/jpeg;base64,/9j/4AAQ")).toBe("data:image/jpeg;base64,/9j/4AAQ")
  })

  test("takes nothing else", () => {
    for (const value of [
      undefined,
      4,
      "",
      "https://example.com/a.jpg",
      "/9j/../a.jpg",
      "data:image/svg+xml;base64,/9j/4AAQ",
      "data:image/jpeg;base64,iVBORw0KGgo=",
      "/9j/" + "A".repeat(70_000),
    ])
      expect(thumb(value)).toBeUndefined()
  })
})
