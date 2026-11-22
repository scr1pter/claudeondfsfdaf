import { describe, expect, test } from "bun:test"
import { RACE_TASKS, raceEstimateLine, raceEstimateRequest } from "./estimate-band"

// B06 (web-api-polish): the Race dialog asks vectordev.ai for a band only for a race on Codium models, and shows bands
// and refusals, never an amount.
const DEEPSEEK = "vector-plan/deepseek/deepseek-v4.1-flash-1017"
const LUNA = "vector-plan/openai/gpt-6-luna"
const HAIKU = "vector-plan/anthropic/claude-haiku-5.5"

describe("whether a race asks", () => {
  test("a race whose lanes and judge are all Codium refs asks with Codium's own model ids", () => {
    expect(raceEstimateRequest({ lanes: [DEEPSEEK, ` ${LUNA} `], judge: HAIKU, task: "large" })).toEqual({
      kind: "race",
      lanes: ["deepseek/deepseek-v4.1-flash-1017", "openai/gpt-6-luna"],
      judge: "anthropic/claude-haiku-5.5",
      task: "large",
    })
    expect(raceEstimateRequest({ lanes: [DEEPSEEK, LUNA], judge: HAIKU, task: "small" })?.task).toBe("small")
  })

  test("a race with any own-key lane or judge, or Codium Auto, keeps the plan view and asks nothing", () => {
    for (const race of [
      { lanes: ["openai/gpt-6-luna", LUNA], judge: HAIKU },
      { lanes: [DEEPSEEK, LUNA], judge: "anthropic/claude-haiku-5.5" },
      { lanes: [DEEPSEEK, "vector-plan/"], judge: HAIKU },
      { lanes: [DEEPSEEK, "vector-plan/vector/codium-auto"], judge: HAIKU },
      { lanes: ["anthropic/claude-sonnet-5.5", "openai/gpt-6-luna"], judge: "google/gemini-4-argon" },
    ])
      expect(raceEstimateRequest({ ...race, task: "large" })).toBeUndefined()
  })

  test("the dialog offers a large task first: its band never reads lower than a small one's", () => {
    expect(RACE_TASKS.map((task) => task.value)).toEqual(["large", "small"])
  })
})

describe("the line the dialog shows", () => {
  test("bands of the month and of today, in percentages only", () => {
    expect(raceEstimateLine({ ok: true, estimate: { share: "2–5%", todayShare: "10–20%" } })).toBe(
      "About 2–5% of your Codium month, and 10–20% of today's limit.",
    )
    expect(raceEstimateLine({ ok: true, estimate: { share: "under 1%" } })).toBe("Under 1% of your Codium month.")
    expect(raceEstimateLine({ ok: true, estimate: { share: "over 40%", todayShare: "under 1%" } })).toBe(
      "Over 40% of your Codium month, and under 1% of today's limit.",
    )
    expect(raceEstimateLine({ ok: true, estimate: { share: "20–40%", todayShare: "more than your month" } })).toBe(
      "About 20–40% of your Codium month, and more than today's limit.",
    )
    expect(raceEstimateLine({ ok: true, estimate: { share: "more than your month" } })).toBe(
      "This race could use more than your Codium month.",
    )
    for (const share of ["1–2%", "5–10%", "over 40%"]) {
      const line = raceEstimateLine({ ok: true, estimate: { share, todayShare: share } })!
      expect(line).toContain("%")
      expect(line).not.toMatch(/\$|token|credit|usd|cents/i)
    }
  })

  test("an answer without a known band shows nothing; nothing asked shows nothing", () => {
    expect(raceEstimateLine(undefined)).toBeUndefined()
    expect(raceEstimateLine({ ok: true, estimate: { share: "12%" } })).toBeUndefined()
    expect(raceEstimateLine({ ok: true, estimate: { share: 0.12 } })).toBeUndefined()
    expect(raceEstimateLine({ ok: true, estimate: null })).toBeUndefined()
  })

  test("refusals read as every Codium surface words that code; others keep vectordev.ai's or Vector's words", () => {
    expect(raceEstimateLine({ ok: false, code: "CODIUM_ESTIMATE_KIND", message: "Not available yet." })).toBe(
      "Vector cannot estimate this kind of work yet. Choose another model.",
    )
    expect(
      raceEstimateLine({
        ok: false,
        code: "MODEL_PLAN_UPGRADE_REQUIRED",
        message: "Change your Codium plan to use this model.",
      }),
    ).toBe("Change your Codium plan to use this model. Change plan at https://vectordev.ai/account")
    const signIn = "Sign in to Vector to see Codium estimates."
    expect(raceEstimateLine({ ok: false, code: "SIGN_IN", message: signIn })).toBe(signIn)
    expect(raceEstimateLine({ ok: false, message: "Vector could not reach vectordev.ai." })).toBe(
      "Vector could not reach vectordev.ai.",
    )
  })
})
