import { describe, expect, test } from "bun:test"
import { pickerModelKey, type PickerModel } from "@/utils/provider-brand"
import { firstOpen, manageGroups, modelSwitch, unusable } from "./manage-groups"

const NOW = Date.parse("2026-12-09T10:00:00.000Z")

const model = (provider: string, id: string, fields: Record<string, unknown> = {}) => {
  const { source, by, ...rest } = fields
  return {
    id,
    name: id,
    provider: { id: provider, name: by ?? provider, source: source ?? "api" },
    cost: { input: 3, output: 3, cache: { read: 0, write: 0 } },
    limit: { context: 128_000 },
    capabilities: { toolcall: true, output: { text: true } },
    ...rest,
  } as unknown as PickerModel
}
const codium = (id: string, listing?: Record<string, unknown>) =>
  model("vector-plan", id, { source: "custom", ...(listing ? { codium: listing } : {}) })
const noTools = { capabilities: { toolcall: false, output: { text: true } } }

const auto = codium("vector/codium-auto", { auto: {} })
const locked = codium("locked-one", { locked: { plan: "vector-200", name: "Ultra" } })
const plan = [auto, codium("plain-one"), locked, codium("by-hand", { manualOnly: true }), codium("plain-two")]
const keys = ["k1", "k2", "k3", "k4", "k5", "k6"].map((id) => model("anthropic", id))
const embedding = model("anthropic", "text-embedding", noTools)
const server = model("gpu-box", "coder", {
  source: "config",
  cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
})

const groupsOf = (models: PickerModel[], found?: PickerModel[]) =>
  manageGroups({
    models,
    found: found && new Set(found.map(pickerModelKey)),
    now: NOW,
    popular: ["anthropic"],
    hosted: (item) => item.provider.id === "gpu-box",
  })
const ids = (models: readonly PickerModel[]) => models.map((item) => item.id)

describe("manageGroups", () => {
  test("Codium keeps the models of a larger plan in view and the ones chosen by hand behind the button", () => {
    const [group] = groupsOf(plan)
    expect(group!.id).toBe("codium")
    expect(group!.listed).toHaveLength(plan.length)
    expect(ids(group!.parts[0]!.first)[0]).toBe(auto.id)
    expect(ids(group!.parts[0]!.first).toSorted()).toEqual(["plain-one", "plain-two", auto.id].toSorted())
    expect(ids(group!.parts[0]!.more)).toEqual(["by-hand"])
    expect(ids(group!.parts[0]!.last)).toEqual(["locked-one"])
  })

  test("a key's section shows four models, and one that can't chat stands last and is not counted", () => {
    const [group] = groupsOf([embedding, ...keys])
    const part = group!.parts[0]!
    expect(group!.listed).toHaveLength(6)
    expect(part.first).toHaveLength(4)
    expect(ids(part.more).at(-1)).toBe("text-embedding")
    expect(part.provider).toBeUndefined()
  })

  test("two keys stand under one section, each with its provider and its own button", () => {
    const [group] = groupsOf([...keys, model("openai", "o1"), model("openai", "o2")])
    expect(group!.providers.map((item) => item.id)).toEqual(["anthropic", "openai"])
    expect(group!.parts.map((part) => [part.provider?.id, part.first.length, part.more.length])).toEqual([
      ["anthropic", 4, 2],
      ["openai", 2, 0],
    ])
  })

  test("two providers of one's own stand apart with all their models, and Vector Local's servers stay one list", () => {
    const own = (provider: string, count: number) =>
      Array.from({ length: count }, (_, index) =>
        model(provider, `${provider}-${index}`, { source: "config", cost: undefined }),
      )
    const groups = manageGroups({
      models: [...own("acme", 6), ...own("north", 2), ...own("gpu-box", 5), ...own("ollama", 2)],
      now: NOW,
      popular: [],
      hosted: (item) => ["gpu-box", "ollama"].includes(item.provider.id),
    })
    expect(groups.map((group) => [group.id, group.providers.length, group.items.length])).toEqual([
      ["custom", 2, 8],
      ["local", 2, 7],
    ])
    expect(groups[0]!.parts.map((part) => [part.provider?.id, part.first.length, part.more.length])).toEqual([
      ["acme", 6, 0],
      ["north", 2, 0],
    ])
    expect(groups[1]!.parts.map((part) => [part.provider, part.first.length, part.more.length])).toEqual([
      [undefined, 7, 0],
    ])
  })

  test("a provider with nothing the picker lists still has its section", () => {
    const groups = groupsOf([...keys, model("gpu-box", "embed-small", { source: "config", ...noTools })])
    expect(groups.map((group) => [group.id, group.listed.length])).toEqual([
      ["key", 6],
      ["local", 0],
    ])
  })

  test("a search shows only what it found, in the same order and without a button, and the count stays whole", () => {
    const groups = groupsOf([...plan, ...keys], [keys[5]!, keys[1]!])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.listed).toHaveLength(6)
    // What the section's switch turns stays whole too.
    expect(groups[0]!.items).toHaveLength(6)
    expect(groups[0]!.parts).toHaveLength(1)
    expect(groups[0]!.parts[0]!.more).toEqual([])
    const whole = groupsOf(keys)[0]!.parts[0]!
    expect(ids(groups[0]!.parts[0]!.first)).toEqual(
      ids([...whole.first, ...whole.more]).filter((id) => id === "k6" || id === "k2"),
    )
  })

  test("a search keeps providers apart, and leaves out those it found nothing of, also from what the switch turns", () => {
    const own = (provider: string, count: number) =>
      Array.from({ length: count }, (_, index) =>
        model(provider, `${provider}-${index}`, { source: "config", cost: undefined }),
      )
    const other = [model("openai", "o1"), model("openai", "o2")]
    const [acme, zeta] = [own("acme", 3), own("zeta", 2)]
    const groups = groupsOf([...keys, ...other, ...acme, ...zeta], [...other, zeta[1]!])
    expect(groups.map((group) => [group.id, ids(group.items), ids(group.listed)])).toEqual([
      ["key", ids(other), ids(other)],
      ["custom", ids(zeta), ids(zeta)],
    ])
    expect(groups.map((group) => group.providers.map((item) => item.id))).toEqual([["openai"], ["zeta"]])
    // The one provider that is left of several still says its name.
    expect(
      groups.flatMap((group) => group.parts.map((part) => [part.provider?.id, ids(part.first), part.more])),
    ).toEqual([
      ["openai", ids(other), []],
      ["zeta", ["zeta-1"], []],
    ])
    // Both found: each has its own rows, all of them, without a button.
    const both = groupsOf([...keys, ...other], [...keys, ...other])[0]!
    expect(both.parts.map((part) => [part.provider?.id, part.first.length, part.more.length])).toEqual([
      ["anthropic", 6, 0],
      ["openai", 2, 0],
    ])
  })

  test("every model is somewhere, once", () => {
    const models = [...plan, embedding, ...keys, server, model("openai", "o1")]
    const shown = groupsOf(models).flatMap((group) =>
      group.parts.flatMap((part) => [...part.first, ...part.more, ...part.last]),
    )
    expect(shown.map(pickerModelKey).toSorted()).toEqual(models.map(pickerModelKey).toSorted())
  })
})

test("unusable says why the picker never lists a model", () => {
  expect(unusable(keys[0]!)).toBeUndefined()
  expect(unusable(embedding)).toBe("embed")
  expect(
    unusable(model("openai", "image", { capabilities: { toolcall: false, output: { image: true, text: false } } })),
  ).toBe("chat")
  expect(unusable(model("openai", "old", noTools))).toBe("tools")
})

test("modelSwitch: what keeps a switch from turning, and that a hidden model can always be shown again", () => {
  const shown = { visible: true, off: false }
  const hidden = { visible: false, off: false }
  expect(modelSwitch(keys[0]!, shown)).toEqual({ on: true, kept: undefined })
  expect(modelSwitch(keys[0]!, hidden)).toEqual({ on: false, kept: undefined })
  expect(modelSwitch(auto, shown)).toEqual({ on: true, kept: "default" })
  expect(modelSwitch(auto, hidden)).toEqual({ on: false, kept: undefined })
  expect(modelSwitch(locked, shown)).toEqual({ on: true, kept: "plan" })
  expect(modelSwitch(locked, hidden)).toEqual({ on: false, kept: undefined })
  expect(modelSwitch(keys[0]!, { visible: true, off: true })).toEqual({ on: true, kept: "local" })
  expect(modelSwitch(embedding, shown)).toEqual({ on: false, kept: "embed" })
})

test("the first section with a model that can be used now is open", () => {
  const groups = groupsOf([locked, ...keys, server])
  expect(firstOpen(groups, () => false)).toBe("key")
  expect(firstOpen(groups, (item) => item.provider.id !== "gpu-box")).toBe("local")
  expect(firstOpen(groups, () => true)).toBeUndefined()
})
