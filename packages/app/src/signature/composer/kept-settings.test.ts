import { describe, expect, test } from "bun:test"
import { sameChoice, type KeptSettings } from "./kept-settings"

const model = (modelID: string) => ({ providerID: "p", modelID })
const shown: KeptSettings = {
  shell: false,
  agent: "build",
  model: model("default"),
  picked: false,
  free: false,
  variant: undefined,
  access: "default",
  speed: "standard",
  depth: "standard",
  scope: { kind: "web" },
} as unknown as KeptSettings

describe("a message that waits", () => {
  test("follows the model the repository's config names when nobody picked one", () => {
    expect(sameChoice(shown, { ...shown, model: model("config") })).toBe(true)
  })

  test("never goes from a free model to a paid one by itself", () => {
    const free = { ...shown, free: true }
    expect(sameChoice(free, { ...free, model: model("paid"), free: false })).toBe(false)
    expect(sameChoice(free, { ...free, model: model("other-free") })).toBe(true)
  })

  test("stays when the person picks another model", () => {
    expect(sameChoice(shown, { ...shown, model: model("other"), picked: true })).toBe(false)
  })

  test("stays when the picked model is replaced or gone", () => {
    const picked = { ...shown, picked: true }
    expect(sameChoice(picked, { ...picked, model: model("fallback") })).toBe(false)
    expect(sameChoice(picked, { ...picked, model: undefined })).toBe(false)
  })

  test("stays when the agent or the access changes", () => {
    expect(sameChoice(shown, { ...shown, agent: "plan" })).toBe(false)
    expect(sameChoice(shown, { ...shown, access: "full" as KeptSettings["access"] })).toBe(false)
  })
})
