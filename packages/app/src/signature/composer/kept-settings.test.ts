import { describe, expect, test } from "bun:test"
import { restoreSettings, sameChoice, type KeptSettings } from "./kept-settings"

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

describe("a message kept until a repository is chosen", () => {
  const composer = (current: string) => {
    const set: string[] = []
    const chips = {
      controls: () => ({
        agents: { current: "build", options: ["build"], select: () => {} },
        model: {
          selection: {
            current: () => ({ id: set.at(-1) ?? current, provider: { id: "p" } }),
            set: (next: { modelID: string }) => set.push(next.modelID),
            picked: () => set.length > 0,
            variant: { current: () => undefined, set: () => {} },
          },
        },
      }),
      shell: () => false,
      setShell: () => {},
      access: () => shown.access,
      setAccess: () => {},
      speed: { value: () => shown.speed, set: () => {}, modes: () => [] },
      depth: () => shown.depth,
      setDepth: () => {},
      scope: () => shown.scope,
      setScope: () => {},
    } as unknown as Parameters<typeof restoreSettings>[0]
    return { chips, set }
  }

  test("keeps its model for good, also when the new composer shows the same one by itself", async () => {
    const next = composer("default")
    expect(await restoreSettings(next.chips, shown)).toBe(true)
    expect(next.set).toEqual(["default"])
  })

  test("gets its model back when the new composer shows another", async () => {
    const next = composer("config")
    expect(await restoreSettings(next.chips, shown)).toBe(true)
    expect(next.set).toEqual(["default"])
  })
})
