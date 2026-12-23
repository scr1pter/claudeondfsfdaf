import { expect, test } from "bun:test"
import { raceDraft } from "./race-draft"

test("a race's draft belongs to its session and lasts until the race starts", () => {
  raceDraft.edit("one", "prompt", "Stack the cards.")
  raceDraft.edit("one", "judge", "lab/three")
  raceDraft.edit("two", "prompt", "Another request.")
  expect(raceDraft.read("one")).toEqual({ prompt: "Stack the cards.", judge: "lab/three" })
  raceDraft.take("one")
  expect(raceDraft.read("one")).toEqual({})
  expect(raceDraft.read("two")).toEqual({ prompt: "Another request." })
})

test("a refused start gives the draft back, but not over a newer one", () => {
  raceDraft.edit("three", "prompt", "First.")
  const back = raceDraft.take("three")
  back()
  expect(raceDraft.read("three")).toEqual({ prompt: "First." })

  const late = raceDraft.take("three")
  raceDraft.edit("three", "prompt", "Second.")
  late()
  expect(raceDraft.read("three")).toEqual({ prompt: "Second." })
})
