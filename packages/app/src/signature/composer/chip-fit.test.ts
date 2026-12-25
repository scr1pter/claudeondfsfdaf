import { describe, expect, test } from "bun:test"
import { chipFit, chipWidths, whereWidth, type ChipFitInput, type ChipText } from "./chip-fit"

// The text widths the board measures for its 12 px chips (FRAME 8.4).
const TW = {
  vector: 35.9,
  "vectordev.ai": 68.6,
  "Codium Auto": 73,
  Manual: 41.9,
  "Full access": 64.2,
  Normal: 41.9,
  Fast: 24.4,
  "Deep research": 84.2,
  Balanced: 52.2,
  main: 29.7,
  "64%": 24.5,
}

const text = (mode: "Manual" | "Full access" = "Manual"): ChipText => ({
  model: TW["Codium Auto"],
  mode: TW[mode],
  effort: TW.Balanced,
  speed: { width: TW.Normal, normal: true, research: false },
  ring: TW["64%"],
})

/** The widest composer at which the row has reached `step`. */
function reached(step: number, input: Omit<ChipFitInput, "composer">) {
  for (let composer = 800; composer >= 300; composer--)
    if (chipFit({ ...input, composer }).step >= step) return composer
  return undefined
}

const steps = (input: Omit<ChipFitInput, "composer">) => [1, 3, 4, 5].map((step) => reached(step, input))

describe("chip widths", () => {
  test("the board's default chips", () => {
    const widths = chipWidths(0, text(), TW["Codium Auto"])
    expect(widths.model).toBeCloseTo(120, 5)
    expect(widths.mode).toBeCloseTo(80.9, 5)
    expect(widths.effort).toBeCloseTo(80.2, 5)
    expect(widths.speed).toBeCloseTo(80.9, 5)
    expect(widths.ring).toBeCloseTo(55.5, 5)
    expect(widths.how).toBeCloseTo(120 + 80.9 + 80.2 + 80.9 + 55.5 + 8, 5)
  })

  test("each step gives up what the board says it does", () => {
    expect(chipWidths(1, text(), TW["Codium Auto"]).ring).toBe(26)
    expect(chipWidths(3, text(), 72).mode).toBeCloseTo(23 + TW.Manual, 5)
    expect(chipWidths(4, text(), 72).speed).toBe(24)
    expect(chipWidths(5, text(), 72).model).toBe(26)
  })

  test("a model name shorter than 72 px still takes 72, until only the glyph shows", () => {
    expect(chipWidths(0, text(), 40).model).toBe(47 + 72)
    expect(chipWidths(4, text(), 40).model).toBe(47 + 72)
    expect(chipWidths(5, text(), 40).model).toBe(26)
    const short = { text: { ...text(), model: 40 }, project: TW.vector }
    // It is never cut, and the row steps as it does for a name of 72.
    expect(chipFit({ ...short, composer: 465 }).model).toBeUndefined()
    expect(steps(short)).toEqual(steps({ ...short, text: { ...text(), model: 72 } }))
  })

  test("speed keeps its label while it is not Normal, and Deep research is capped at 184", () => {
    const fast = { ...text(), speed: { width: TW.Fast, normal: false, research: false } }
    expect(chipWidths(4, fast, 72).speed).toBeCloseTo(23 + TW.Fast, 5)
    const research = { ...text(), speed: { width: TW["Deep research"], normal: false, research: true } }
    expect(chipWidths(0, research, TW["Codium Auto"]).speed).toBeCloseTo(23 + TW["Deep research"] + 56 + 16, 5)
    expect(chipWidths(0, { ...research, speed: { ...research.speed, width: 120 } }, 73).speed).toBe(184)
  })

  test("the where group", () => {
    expect(whereWidth(TW.vector)).toBeCloseTo(24 + 2 + 35.9 + 28, 5)
    expect(whereWidth(TW.vector, TW.main)).toBeCloseTo(24 + 2 + 35.9 + 28 + 2 + 29.7 + 45, 5)
  })
})

describe("FRAME 8.4 steps table", () => {
  test("pickers below, session, project vector", () => {
    const input = { text: text(), project: TW.vector }
    expect(chipFit({ ...input, composer: 720 })).toEqual({ step: 0, branch: false, model: undefined })
    expect(chipFit({ ...input, composer: 528 }).step).toBe(0)
    expect(chipFit({ ...input, composer: 527 }).step).toBe(1)
    // Step 2 holds for one pixel only: the name gives up the 0.9 px the row is short, then the chevrons go.
    const truncated = chipFit({ ...input, composer: 497 })
    expect(truncated.step).toBe(2)
    expect(truncated.model).toBeCloseTo(72.1, 5)
    expect(steps(input)).toEqual([527, 496, 464, 423])
  })

  test("pickers below, session, project vectordev.ai", () => {
    expect(steps({ text: text(), project: TW["vectordev.ai"] })).toEqual([560, 529, 497, 456])
  })

  test("a new session shows the branch chip down to 604, then follows the session thresholds", () => {
    const input = { text: text(), project: TW.vector, branch: TW.main }
    expect(chipFit({ ...input, composer: 720 })).toEqual({ step: 0, branch: true, model: undefined })
    // The table says 604; the widths it lists, each rounded to a tenth, add up to 604.1.
    expect(whereWidth(TW.vector, TW.main) + 12 + chipWidths(0, text(), TW["Codium Auto"]).how).toBeCloseTo(604.1, 5)
    expect(chipFit({ ...input, composer: 605 })).toEqual({ step: 0, branch: true, model: undefined })
    expect(chipFit({ ...input, composer: 603 })).toEqual({ step: 0, branch: false, model: undefined })
    expect(steps(input)).toEqual([527, 496, 464, 423])
  })

  test("pickers inside the box", () => {
    expect(steps({ text: text(), project: TW.vector, inside: { pad: 8 } })).toEqual([545, 514, 482, 442])
    expect(steps({ text: text(), project: TW.vector, branch: TW.main, inside: { pad: 10 } })).toEqual([
      549, 518, 486, 446,
    ])
  })

  test("Full access moves every step up by about 22", () => {
    expect(steps({ text: text("Full access"), project: TW.vector })).toEqual([549, 519, 487, 446])
  })

  test("the composer widths the board draws", () => {
    const input = { text: text(), project: TW.vector }
    expect([720, 705, 536].map((composer) => chipFit({ ...input, composer }).step)).toEqual([0, 0, 0])
    expect(chipFit({ ...input, composer: 465 }).step).toBe(3)
    expect(chipFit({ ...input, composer: 363 }).step).toBe(5)
  })
})

describe("the project's chevron", () => {
  const research = { ...text(), speed: { width: TW["Deep research"], normal: false, research: true } }

  test("stays at every width the Chat board draws", () => {
    for (const composer of [720, 536, 465, 363])
      expect(chipFit({ text: text(), project: TW.vector, composer }).project).toBeUndefined()
  })

  test("waits for hover beside a pane with Deep research on, and then every label fits", () => {
    const fit = chipFit({ text: research, project: TW["vectordev.ai"], composer: 417 })
    expect(fit).toEqual({ step: 5, branch: false, model: undefined, project: "quiet" })
    expect(whereWidth(TW["vectordev.ai"]) - 16 + 12 + chipWidths(5, research, 72).how).toBeLessThanOrEqual(417)
  })

  test("is not counted in a row without a project", () => {
    expect(chipFit({ text: research, composer: 200 }).project).toBeUndefined()
  })

  test("a row narrower than its chips is tight, and none that a board draws is", () => {
    const least = whereWidth(TW.vector) - 16 + 12 + chipWidths(5, text(), 72).how
    expect(chipFit({ text: text(), project: TW.vector, composer: least + 1 }).tight).toBeUndefined()
    expect(chipFit({ text: text(), project: TW.vector, composer: least - 1 }).tight).toBe(148)
    expect(chipFit({ text: text(), project: TW.vector, composer: 216 })).toEqual({
      step: 5,
      branch: false,
      model: undefined,
      project: "quiet",
      tight: 148, // the glyph and the ring 26 each, three chips of 24, four gaps and one chevron
    })
    expect(chipFit({ text: { ...text(), ring: undefined }, project: TW.vector, composer: 216 }).tight).toBe(120)
    expect(chipFit({ text: { ...text(), effort: undefined, speed: undefined }, composer: 80 }).tight).toBe(96)
    for (const composer of [720, 536, 465, 417, 363])
      expect(chipFit({ text: text(), project: TW.vector, composer }).tight).toBeUndefined()
  })
})

describe("what the row leaves out", () => {
  test("no effort chip, no speed chip (terminal) and no ring each give their width back", () => {
    const full = chipWidths(0, text(), 73).how
    expect(chipWidths(0, { ...text(), effort: undefined }, 73).how).toBeCloseTo(full - 80.2 - 2, 5)
    expect(chipWidths(0, { ...text(), speed: undefined }, 73).how).toBeCloseTo(full - 80.9 - 2, 5)
    expect(chipWidths(0, { ...text(), ring: undefined }, 73).how).toBeCloseTo(full - 55.5 - 2, 5)
  })

  test("with no where group the how group has the whole row", () => {
    expect(chipFit({ text: text(), composer: 426 }).step).toBe(0)
    expect(chipFit({ text: text(), composer: 425 }).step).toBe(1)
  })

  test("a short model name is never widened by truncation", () => {
    const short = { ...text(), model: 40 }
    expect(chipFit({ text: short, project: TW.vector, composer: 440 }).model).toBeUndefined()
  })

  test("a long model name counts as the 200 px it is drawn at", () => {
    // 47 + 200, then mode 80.9, effort 80.2, speed 80.9 and three 2 px gaps: 495.
    const long = { ...text(), ring: undefined, model: 250 }
    expect(chipFit({ text: long, composer: 496 }).step).toBe(0)
    expect(chipFit({ text: long, composer: 494 }).step).toBe(2)
  })

  test("a compact row (no where group, no ring) draws the model name at most 96 wide", () => {
    // 47 + 96, then the same three chips and gaps: 391.
    const long = { ...text(), ring: undefined, model: 150 }
    expect(chipFit({ text: long, modelMax: 96, composer: 392 }).step).toBe(0)
    const tight = chipFit({ text: long, modelMax: 96, composer: 390 })
    expect(tight.step).toBe(2)
    expect(tight.model).toBeCloseTo(95, 5)
  })

  test("the zero data retention chip counts at every step, in a tight row too", () => {
    const kept = { ...text(), retention: true }
    // 28 px more than the same row without it.
    expect(chipFit({ text: kept, composer: 426 + 28 }).step).toBe(0)
    expect(chipFit({ text: kept, composer: 425 + 28 }).step).toBe(1)
    expect(chipFit({ text: kept, composer: 100 }).tight).toBe(chipFit({ text: text(), composer: 100 }).tight! + 28)
  })
})
