import { afterEach, expect, test } from "bun:test"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { NetworkGuard } from "../../../core/test/lib/network-guard"
import { askHelpAssistant } from "./help-assistant"

// Any connection off this computer throws, so a help request Vector Local let through would fail here, not reach
// vectordev.ai.
const guard = NetworkGuard.use()
const QUESTION = { messages: [{ role: "user" as const, content: "How do I add a model?" }], context: "" }

afterEach(() => {
  Egress.configure(LocalPolicy.OFF)
})

test("answers that the help assistant is off with Vector Local on, before anything is sent", async () => {
  Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
  const result = await askHelpAssistant(QUESTION, async () => undefined)
  expect(result.error).toBe(
    "The help assistant is off while Vector Local is on, because it sends your question to vectordev.ai. The Vector docs answer most questions without it.",
  )
  expect(Egress.events({ blocked: true }).map((event) => `${event.source} ${event.origin}`)).toEqual([
    "help-assistant https://vectordev.ai",
  ])
  expect(guard.outside()).toEqual([])
})

test("sends no question under zero data retention, or while the engine cannot say", async () => {
  expect(await askHelpAssistant(QUESTION, async () => "on")).toEqual({
    error:
      "The help assistant is off while zero data retention is on, because it sends your question to vectordev.ai. The Vector docs answer most questions without it.",
    held: true,
  })
  expect(await askHelpAssistant(QUESTION, async () => "unknown")).toEqual({
    error:
      "Vector can't tell whether zero data retention is on. The help assistant stays off until it can, because it sends your question to vectordev.ai. The Vector docs answer most questions without it.",
    held: true,
  })
  expect(guard.outside()).toEqual([])
})
