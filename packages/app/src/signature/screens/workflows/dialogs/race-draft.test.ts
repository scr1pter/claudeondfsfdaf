import { expect, test } from "bun:test"
import { raceDraft } from "./race-draft"

const race = { prompt: "Stack the cards.", first: "lab/one", second: "lab/two", judge: "lab/three" }
const blank = { prompt: "", first: "", second: "", judge: "" }

test("a race's draft belongs to its session and lasts until the race starts", () => {
  raceDraft.edit("one", race)
  raceDraft.edit("two", { ...blank, prompt: "Another request." })
  expect(raceDraft.read("one")).toEqual(race)
  raceDraft.take("one")
  expect(raceDraft.read("one")).toBeUndefined()
  expect(raceDraft.read("two")).toEqual({ ...blank, prompt: "Another request." })
})

test("a refused start gives the draft back, but not over a newer one", () => {
  raceDraft.edit("three", race)
  const back = raceDraft.take("three")
  back()
  expect(raceDraft.read("three")).toEqual(race)

  const late = raceDraft.take("three")
  raceDraft.edit("three", { ...blank, prompt: "Second." })
  late()
  expect(raceDraft.read("three")).toEqual({ ...blank, prompt: "Second." })
})

test("a race typed after a refused one came back has none of its models", () => {
  raceDraft.edit("four", race)
  const back = raceDraft.take("four")
  // The dialog was opened again, blank, before the refusal.
  expect(raceDraft.read("four")).toBeUndefined()
  back()
  raceDraft.edit("four", { ...blank, prompt: "B" })
  expect(raceDraft.read("four")).toEqual({ ...blank, prompt: "B" })
})
