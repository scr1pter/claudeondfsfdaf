// FRAME 8.4's steps table, reproduced with the board's measured widths. Run: bun test src/signature/composer/chip-fit.test.ts
import { describe, expect, test } from "bun:test"
import { branchFits, chipSteps, chipWidths, rowRoom, whereWidth, type HowInput } from "./chip-fit"

// The board's text widths for its 12 px chips (FRAME 8.4).
const TW = { vector: 35.9, "vectordev.ai": 68.6, "Codium Auto": 73, Manual: 41.9, "Full access": 64.2, Normal: 41.9, Quick: 33.3, "Deep research": 84.2, Balanced: 52.2 }
const MW = { main: 29.7 }

const how = (over: Partial<HowInput> = {}): HowInput => ({
  name: TW["Codium Auto"],
  mode: TW.Manual,
  effort: TW.Balanced,
  speed: TW.Normal,
  speedNormal: true,
  ring: true,
  ...over,
})
const stepAt = (composer: number, project = TW.vector, over: Partial<HowInput> = {}) =>
  chipSteps({ ...how(over), room: rowRoom(composer, whereWidth(project)) }).step

describe("chip widths", () => {
  test("step 0 is the board's full row", () => {
    const w = chipWidths(0, TW["Codium Auto"], how())
    expect(w.model).toBe(120)
    expect(w.mode).toBeCloseTo(80.9, 5)
    expect(w.effort).toBeCloseTo(80.2, 5)
    expect(w.speed).toBeCloseTo(80.9, 5)
    expect(w.ring).toBe(55.5)
    expect(w.how).toBeCloseTo(425.5, 5)
  })
  test("later steps drop the ring text, chevrons, the speed label and the model name", () => {
    expect(chipWidths(1, 73, how()).ring).toBe(26)
    expect(chipWidths(3, 72, how()).mode).toBeCloseTo(64.9, 5)
    expect(chipWidths(4, 72, how()).speed).toBe(24)
    expect(chipWidths(4, 72, how({ speed: TW.Quick, speedNormal: false })).speed).toBeCloseTo(56.3, 5)
    expect(chipWidths(5, 72, how()).model).toBe(26)
  })
  test("Deep research is capped at 184 with its Preview pill, others at 116", () => {
    expect(chipWidths(0, 73, how({ speed: TW["Deep research"], speedNormal: false, research: true })).speed).toBe(179.2)
    expect(chipWidths(0, 73, how({ speed: 200, speedNormal: false })).speed).toBe(116)
  })
  test("no effort and no speed remove their chips and gaps", () => {
    const full = chipWidths(0, 73, how()).how
    expect(chipWidths(0, 73, how({ effort: undefined })).how).toBeCloseTo(full - 80.2 - 2, 5)
    expect(chipWidths(0, 73, how({ speed: undefined })).how).toBeCloseTo(full - 80.9 - 2, 5)
  })
})

describe("FRAME 8.4 breakpoints, pickers below", () => {
  test("session, project vector: step 0 to 528, 1 at 527, 3 at 496, 4 at 464, 5 at 423", () => {
    expect(stepAt(720)).toBe(0)
    expect(stepAt(536)).toBe(0)
    expect(stepAt(528)).toBe(0)
    expect(stepAt(527)).toBe(1)
    expect(stepAt(497)).toBe(2)
    expect(stepAt(496)).toBe(3)
    expect(stepAt(465)).toBe(3)
    expect(stepAt(464)).toBe(4)
    expect(stepAt(424)).toBe(4)
    expect(stepAt(423)).toBe(5)
  })
  test("project vectordev.ai: step 1 at 560, 3 at 529, 4 at 497, 5 at 456", () => {
    const p = TW["vectordev.ai"]
    expect(stepAt(561, p)).toBe(0)
    expect(stepAt(560, p)).toBe(1)
    expect(stepAt(529, p)).toBe(3)
    expect(stepAt(497, p)).toBe(4)
    expect(stepAt(456, p)).toBe(5)
  })
  test("Full access shifts them up by about 22: 549, 519, 487, 446", () => {
    const full = { mode: TW["Full access"] }
    expect(stepAt(550, TW.vector, full)).toBe(0)
    expect(stepAt(549, TW.vector, full)).toBe(1)
    expect(stepAt(519, TW.vector, full)).toBe(3)
    expect(stepAt(487, TW.vector, full)).toBe(4)
    expect(stepAt(446, TW.vector, full)).toBe(5)
  })
  test("the board's drawn widths: 720 and 536 need no step, 465 needs 3, 363 needs 5", () => {
    expect(stepAt(705)).toBe(0)
    expect(stepAt(465)).toBe(3)
    expect(stepAt(363)).toBe(5)
  })
  test("step 2 truncates the model name to what is missing, never under 72", () => {
    const result = chipSteps({ ...how(), room: rowRoom(497, whereWidth(TW.vector)) })
    expect(result.step).toBe(2)
    expect(result.nameWidth).toBeCloseTo(72.1, 5)
    expect(chipSteps({ ...how({ name: 120 }), room: 400 }).nameWidth).toBeCloseTo(77, 5)
    expect(chipSteps({ ...how(), room: 300 }).nameWidth).toBe(72)
  })
  test("New session keeps the branch chip while the full row fits with it (604.1 px for vector and main)", () => {
    const input = { ...how(), project: TW.vector, branch: MW.main }
    expect(whereWidth(TW.vector, MW.main)).toBeCloseTo(166.6, 5)
    expect(branchFits({ ...input, composer: 720 })).toBe(true)
    expect(branchFits({ ...input, composer: 605 })).toBe(true)
    expect(branchFits({ ...input, composer: 604 })).toBe(false)
  })
})
