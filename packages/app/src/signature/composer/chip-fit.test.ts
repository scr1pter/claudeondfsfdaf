import { describe, expect, test } from "bun:test"
import { chipFit, chipWidths, whereWidth, type ChipFitInput, type ChipText } from "./chip-fit"

// The names' widths in the row's 13 px type, rounded.
const TW = { vector: 39, model: 90, manual: 45, full: 70, fast: 26, balanced: 57, main: 30, ring: 24 }

const text = (more: Partial<ChipText> = {}): ChipText => ({
  model: TW.model,
  mode: TW.manual,
  effort: TW.balanced,
  speed: { width: 45, normal: true },
  usage: { share: TW.ring },
  ...more,
})

const session = { text: text(), project: TW.vector }

/** The widest composer at which the row has reached `step`. */
function reached(step: number, input: Omit<ChipFitInput, "composer">) {
  for (let composer = 900; composer >= 200; composer--)
    if (chipFit({ ...input, composer }).step >= step) return composer
  return undefined
}

const steps = (input: Omit<ChipFitInput, "composer">) => [1, 2, 3, 4].map((step) => reached(step, input))

describe("chip widths", () => {
  test("a chip is its word and 7 px on each side", () => {
    expect(chipWidths(0, text(), TW.model)).toEqual({
      model: 104,
      mode: 59,
      effort: 71,
      speed: 59,
      codium: 0,
      usage: 57,
      how: 104 + 59 + 71 + 59 + 57 + 4 * 4,
      least: 28 + 28 * 3 + 32,
    })
  })

  test("Normal speed is its glyph from the first step on", () => {
    expect([0, 1, 2, 3, 4].map((step) => chipWidths(step, text(), 72).speed)).toEqual([59, 28, 28, 28, 28])
  })

  test("the ring loses its percentage, then at last the price behind it, and stays", () => {
    const used = text({ usage: { share: TW.ring, price: 30 } })
    expect([0, 1, 2, 3, 4, 5].map((step) => chipWidths(step, used, 72).usage)).toEqual([
      57 + 38,
      57 + 38,
      28 + 38,
      28 + 38,
      28 + 38,
      28,
    ])
    // A model that lists no context window has no share.
    expect(chipWidths(0, text({ usage: {} }), 72).usage).toBe(28)
    expect(chipWidths(0, used, 72).least).toBe(chipWidths(0, text({ usage: undefined }), 72).least + 32)
  })

  test("a Codium plan that runs low has its words, then only its share, at every step", () => {
    const low = text({ codium: { label: 97, share: 28 } })
    expect([0, 1, 2, 3, 4].map((step) => chipWidths(step, low, 72).codium)).toEqual([111, 111, 42, 42, 42])
    expect(chipWidths(0, low, 72).how).toBe(chipWidths(0, text(), 72).how + 111 + 4)
    expect(chipWidths(4, low, 72).least).toBe(chipWidths(4, text(), 72).least + 42 + 4)
  })

  test("a speed that is not Normal shows its name at every step", () => {
    const fast = text({ speed: { width: TW.fast, normal: false } })
    expect([0, 1, 2, 3, 4].map((step) => chipWidths(step, fast, 72).speed)).toEqual([40, 40, 40, 40, 40])
  })

  test("the mode takes the room of its turning ring only until the engine has taken it", () => {
    expect(chipWidths(0, text({ busy: true }), TW.model).mode).toBe(59 + 14)
  })

  test("a short model name takes its own width, down to its glyph", () => {
    expect([0, 1, 2, 3, 4].map((step) => chipWidths(step, text(), 40).model)).toEqual([54, 54, 54, 54, 28])
  })

  test("the where group", () => {
    expect(whereWidth(TW.vector)).toBe(28 + 4 + 14 + 39)
    expect(whereWidth(TW.vector, TW.main)).toBe(28 + 4 + 14 + 39 + 4 + 14 + 19 + 30)
  })
})

describe("the steps", () => {
  test("Normal is a glyph first, then the ring's percentage goes, then the model's name is cut, then it is a glyph", () => {
    // 97 for the where group and the space beside it, 366 for the chips.
    expect(steps(session)).toEqual([462, 431, 402, 384])
    expect(chipFit({ ...session, composer: 760 })).toEqual({ step: 0, branch: false })
    expect(chipFit({ ...session, composer: 463 })).toEqual({ step: 0, branch: false })
    expect(chipFit({ ...session, composer: 462 })).toEqual({ step: 1, branch: false })
    expect(chipFit({ ...session, composer: 431 })).toEqual({ step: 2, branch: false })
    expect(chipFit({ ...session, composer: 402 })).toEqual({ step: 3, branch: false, model: 89 })
    expect(chipFit({ ...session, composer: 385 })).toEqual({ step: 3, branch: false, model: 72 })
    expect(chipFit({ ...session, composer: 384 })).toEqual({ step: 4, branch: false })
  })

  test("with a price and a plan that runs low the row still fits a message box of 760", () => {
    const used = {
      ...session,
      text: text({ usage: { share: TW.ring, price: 30 }, codium: { label: 97, share: 28 } }),
    }
    expect(chipFit({ ...used, composer: 760 }).step).toBe(0)
    expect(steps(used)).toEqual([462 + 153, 431 + 153, 402 + 84, 384 + 84])
  })

  test("the price goes last of all: the model is its glyph before it, and only then the names give way", () => {
    const used = { ...session, text: text({ usage: { share: TW.ring, price: 30 } }) }
    expect(chipFit({ ...used, composer: 384 + 38 })).toEqual({ step: 4, branch: false })
    expect(chipFit({ ...used, composer: 97 + 230 + 38 })).toEqual({ step: 4, branch: false })
    expect(chipFit({ ...used, composer: 97 + 229 + 38 })).toEqual({ step: 5, branch: false })
    expect(chipFit({ ...used, composer: 97 + 230 })).toEqual({ step: 5, branch: false })
    expect(chipFit({ ...used, composer: 97 + 229 })).toEqual({ step: 5, branch: false, tight: 144 })
  })

  test("a new session shows its branch while the whole row fits with it", () => {
    const input = { ...session, branch: TW.main }
    expect(chipFit({ ...input, composer: 530 })).toEqual({ step: 0, branch: true })
    expect(chipFit({ ...input, composer: 529 })).toEqual({ step: 0, branch: false })
    expect(steps(input)).toEqual(steps(session))
  })

  test("Full access moves every step up by what its name is longer", () => {
    expect(steps({ ...session, text: text({ mode: TW.full }) })).toEqual([462 + 25, 431 + 25, 402 + 25, 384 + 25])
  })

  test("a name shorter than 72 px is not cut", () => {
    const short = { ...session, text: text({ model: 40 }) }
    expect(steps(short)).toEqual([412, 381, 352, 352])
    expect(chipFit({ ...short, composer: 353 }).model).toBeUndefined()
  })

  test("a row narrower than its chips is tight, and one that holds them is not", () => {
    // The glyph 28, mode 59, effort 71, speed 28, ring 28 and four gaps.
    expect(chipFit({ ...session, composer: 97 + 230 }).tight).toBeUndefined()
    expect(chipFit({ ...session, composer: 97 + 229 })).toEqual({ step: 4, branch: false, tight: 144 })
    expect(chipFit({ ...session, text: text({ usage: undefined }), composer: 216 }).tight).toBe(112)
    expect(chipFit({ text: text({ effort: undefined, speed: undefined }), composer: 80 }).tight).toBe(88)
  })
})

describe("what the row leaves out", () => {
  test("no effort chip, no speed chip (terminal) and no ring each give their width back", () => {
    const full = chipWidths(0, text(), TW.model).how
    expect(chipWidths(0, text({ effort: undefined }), TW.model).how).toBe(full - 71 - 4)
    expect(chipWidths(0, text({ speed: undefined }), TW.model).how).toBe(full - 59 - 4)
    expect(chipWidths(0, text({ usage: undefined }), TW.model).how).toBe(full - 57 - 4)
  })

  test("with no where group the how group has the whole row", () => {
    expect(chipFit({ text: text(), composer: 366 }).step).toBe(0)
    expect(chipFit({ text: text(), composer: 365 }).step).toBe(1)
  })

  test("a long model name counts as the 200 px it is drawn at", () => {
    // 14 + 200, then mode 59, effort 71, speed 59 and three gaps: 415.
    const long = text({ usage: undefined, model: 250 })
    expect(chipFit({ text: long, composer: 415 }).step).toBe(0)
    expect(chipFit({ text: long, composer: 383 })).toEqual({ step: 3, branch: false, model: 199 })
  })

  test("a compact row (no where group) draws the model name at most 96 wide", () => {
    const long = text({ usage: undefined, model: 150 })
    expect(chipFit({ text: long, modelMax: 96, composer: 311 }).step).toBe(0)
    expect(chipFit({ text: long, modelMax: 96, composer: 279 })).toEqual({ step: 3, branch: false, model: 95 })
  })

  test("the zero data retention chip counts at every step, in a tight row too", () => {
    const kept = text({ retention: true })
    expect(chipFit({ text: kept, composer: 366 + 32 }).step).toBe(0)
    expect(chipFit({ text: kept, composer: 365 + 32 }).step).toBe(1)
    expect(chipFit({ text: kept, composer: 100 }).tight).toBe(chipFit({ text: text(), composer: 100 }).tight! + 32)
  })
})
