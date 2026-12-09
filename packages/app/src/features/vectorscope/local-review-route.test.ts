import { describe, expect, test } from "bun:test"
import { localReviewOpensChanges } from "./local-review-route"

describe("Review my changes", () => {
  test("opens Local reviews only when VectorScope is on and the engine can run a local review on its host", () => {
    expect(localReviewOpensChanges({ vectorscope: true, runs: true })).toBe(true)
    // An engine on macOS or Windows cannot start one (no pinned-directory adapter), so the desktop review stays.
    expect(localReviewOpensChanges({ vectorscope: true, runs: false })).toBe(false)
    expect(localReviewOpensChanges({ vectorscope: true, runs: undefined })).toBe(false)
    expect(localReviewOpensChanges({ vectorscope: false, runs: true })).toBe(false)
    expect(localReviewOpensChanges({ vectorscope: undefined, runs: true })).toBe(false)
  })
})
