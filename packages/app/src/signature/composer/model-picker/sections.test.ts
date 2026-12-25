import { describe, expect, test } from "bun:test"
import { FREE_ROUTER_ID } from "@vectordevai/schema/free-model"
import { OFF_IN_LOCAL } from "@vectordevai/schema/provider-unavailable"
import { pickerKeyAction, type PickerModel } from "@/utils/provider-brand"
import {
  CONNECT_KEY,
  entryNavigation,
  firstSentence,
  fixedEntries,
  freeLimitUsed,
  groupOf,
  groupOpen,
  keyedProviders,
  lowerContext,
  MANAGE_KEY,
  offRows,
  pickerEntries,
  pickerGroups,
  pickerRecents,
  PLANS_KEY,
  SIGN_IN_KEY,
  toggleGroup,
} from "./sections"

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
const free = (id: string, training?: boolean) =>
  model("vector", id, {
    source: "custom",
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    freeModel: { source: "shared", ...(training === undefined ? {} : { training }) },
  })
const codium = (id: string, listing?: Record<string, unknown>) =>
  model("vector-plan", id, { source: "custom", ...(listing ? { codium: listing } : {}) })
const ultra = { locked: { plan: "vector-200", name: "Ultra" } }

const all = [
  codium("vector/codium-auto", { auto: {} }),
  codium("plain-one"),
  codium("plain-two"),
  codium("hidden-one", { manualOnly: true }),
  codium("locked-one", ultra),
  free("free-a"),
  free("free-b"),
  free("free-c"),
  free("free-d"),
  free("free-e"),
  free(FREE_ROUTER_ID),
  ...["k1", "k2", "k3", "k4", "k5", "k6"].map((id) => model("anthropic", id)),
  model("acme", "gateway-one", { source: "config" }),
  model("gpu-box", "coder", { source: "config", cost: { input: 0, output: 0, cache: { read: 0, write: 0 } } }),
]
const groupsOf = (models: PickerModel[], term = "") =>
  pickerGroups({ models, term, now: NOW, popular: ["anthropic"], hosted: (item) => item.provider.id === "gpu-box" })
const ids = (models: readonly PickerModel[]) => models.map((item) => item.id)
const entriesOf = (input: Partial<Parameters<typeof pickerEntries>[0]> = {}) =>
  pickerEntries({
    groups: groupsOf(all),
    searching: false,
    current: all[0],
    recents: [],
    isOpen: (_, first) => first,
    expanded: new Set(),
    offPlan: false,
    signIn: false,
    limited: false,
    off: [],
    zdr: [],
    ...input,
  })
const keys = (entries: ReturnType<typeof entriesOf>) => entries.map((entry) => entry.key)

describe("sections", () => {
  test("come in the board's order, whatever order the list has", () => {
    expect(groupsOf(all.toReversed()).map((group) => group.id)).toEqual(["codium", "free", "key", "custom", "local"])
  })

  test("a hosted server's models are Vector Local's, even from a provider with a key", () => {
    const item = model("anthropic", "x")
    expect(groupOf(item, { hosted: () => true, keyed: new Set(["anthropic"]) })).toBe("local")
    expect(groupOf(item, { hosted: () => false, keyed: new Set(["anthropic"]) })).toBe("key")
  })

  test("a provider signed in to without a key keeps a section of its own", () => {
    const signedIn = model("anthropic", "claude", { by: "Anthropic", source: "custom", cost: { input: 0, output: 0 } })
    expect(keyedProviders([signedIn]).size).toBe(0)
    const [group] = groupsOf([signedIn])
    expect(group?.id).toBe("provider:anthropic")
    expect(group?.provider).toBe("Anthropic")
  })

  test("Codium shows its models, then the ones behind Show more, then the ones the plan lacks", () => {
    const group = groupsOf(all).find((item) => item.id === "codium")!
    expect(ids(group.lead)).toEqual(["vector/codium-auto", "plain-one", "plain-two"])
    expect(ids(group.more)).toEqual(["hidden-one"])
    expect(ids(group.tail)).toEqual(["locked-one"])
  })

  test("Auto (free) leads the free models and four show before Show more", () => {
    const group = groupsOf(all).find((item) => item.id === "free")!
    expect(group.lead[0]?.id).toBe(FREE_ROUTER_ID)
    expect(group.lead).toHaveLength(4)
    expect(group.more).toHaveLength(2)
  })

  test("five of a key's models show before Show more, and every own server's model does", () => {
    const groups = groupsOf(all)
    expect(groups.find((item) => item.id === "key")).toMatchObject({ lead: { length: 5 }, more: { length: 1 } })
    expect(groups.find((item) => item.id === "local")?.more).toEqual([])
  })

  test("a search keeps the matches, and still knows the whole section", () => {
    const [group] = groupsOf([model("anthropic", "k1"), model("openai", "o1")], "openai")
    expect(ids(group!.items)).toEqual(["o1"])
    expect(ids(group!.whole).toSorted()).toEqual(["k1", "o1"])
  })

  test("no model is lost between a section's parts", () => {
    const groups = groupsOf(all)
    expect(
      groups
        .flatMap((group) => [...group.lead, ...group.more, ...group.tail])
        .map((item) => item.id)
        .toSorted(),
    ).toEqual(ids(all).toSorted())
  })

  test("a search keeps the section order and puts the best match first in each", () => {
    const groups = groupsOf([model("anthropic", "big-coder"), model("openai", "coder"), codium("coder-plan")], "coder")
    expect(groups.map((group) => group.id)).toEqual(["codium", "key"])
    expect(ids(groups[1]!.items)).toEqual(["coder", "big-coder"])
  })
})

describe("recently used", () => {
  test("three at most, without the current one, without a model that is gone, and each once", () => {
    const wanted = [all[1], all[0], undefined, model("gone", "gone"), all[2], all[2], all[5], all[6]]
    expect(ids(pickerRecents(all, wanted, "vector-plan:vector/codium-auto"))).toEqual([
      "plain-one",
      "plain-two",
      "free-a",
    ])
  })
})

describe("the list", () => {
  test("the current model's section is the one that opens by itself", () => {
    const heads = (current?: PickerModel) =>
      entriesOf({ current }).flatMap((entry) => (entry.kind === "head" && entry.open ? [entry.id] : []))
    expect(heads(all[0])).toEqual(["codium"])
    expect(heads(all.at(-1))).toEqual(["local"])
    expect(heads(undefined)).toEqual(["codium"])
  })

  test("Show more adds the rest above the locked models, and turns into Show fewer", () => {
    const shut = keys(entriesOf())
    expect(shut).toContain("more:codium")
    expect(shut).not.toContain("vector-plan:hidden-one")
    const open = keys(entriesOf({ expanded: new Set(["more:codium"]) }))
    expect(open.indexOf("vector-plan:hidden-one")).toBeLessThan(open.indexOf("more:codium"))
    expect(open.indexOf("more:codium")).toBeLessThan(open.indexOf("vector-plan:locked-one"))
  })

  test("off a plan, See plans stands for the locked models, and a search still finds them", () => {
    const locked = [codium("locked-one", ultra), ...all.slice(5)]
    const list = keys(entriesOf({ groups: groupsOf(locked), current: undefined, offPlan: true }))
    expect(list[0]).toBe(PLANS_KEY)
    expect(list).not.toContain("section:codium")
    const found = entriesOf({ groups: groupsOf(locked, "locked"), searching: true, offPlan: true })
    expect(keys(found)).toEqual(["caption:codium", "vector-plan:locked-one"])
  })

  test("locked models stay listed while the plan is not known", () => {
    const list = keys(entriesOf({ groups: groupsOf([codium("locked-one", ultra)]), current: undefined }))
    expect(list).toEqual(["section:codium", "vector-plan:locked-one"])
  })

  test("a preview model the account may use keeps the Codium section off a plan", () => {
    const list = keys(entriesOf({ groups: groupsOf([codium("open")]), current: undefined, offPlan: true }))
    expect(list).toContain("section:codium")
    expect(list).not.toContain(PLANS_KEY)
  })

  test("signing in stands after the key's models", () => {
    const list = keys(entriesOf({ groups: groupsOf(all.slice(11)), current: undefined, signIn: true }))
    expect(list.indexOf(SIGN_IN_KEY)).toBeGreaterThan(list.indexOf("section:key"))
    expect(list.indexOf(SIGN_IN_KEY)).toBeLessThan(list.indexOf("section:custom"))
  })

  test("the used-up free limit is said on top of the open free models only", () => {
    expect(keys(entriesOf({ limited: true }))).not.toContain("limit")
    const list = keys(entriesOf({ limited: true, current: all[5] }))
    expect(list[list.indexOf("section:free") + 1]).toBe("limit")
  })

  test("a search shows every match under a caption, and says when there is none", () => {
    expect(keys(entriesOf({ groups: groupsOf(all, "hidden"), searching: true }))).toEqual([
      "caption:codium",
      "vector-plan:hidden-one",
    ])
    expect(entriesOf({ groups: [], searching: true })).toEqual([{ kind: "empty", key: "empty", none: false }])
    expect(entriesOf({ groups: [], current: undefined })).toEqual([{ kind: "empty", key: "empty", none: true }])
  })

  test("no key is used twice, so a row in two places is two rows", () => {
    const list = keys(entriesOf({ recents: all.slice(1, 4), expanded: new Set(["more:codium"]) }))
    expect(new Set(list).size).toBe(list.length)
  })

  test("a host's fixed list has the current model on top and nothing to open or connect", () => {
    const models = ["one", "two", "three"].map((id) => model("agent", id, { source: "config" }))
    const list = fixedEntries({ models, term: "", now: NOW, current: "agent:two" })
    expect(keys(list)).toEqual([
      "caption:current",
      "current:agent:two",
      "caption:provider:agent",
      "agent:one",
      "agent:three",
    ])
    const recent = fixedEntries({ models, term: "", now: NOW, current: "agent:two", recent: [models[2]] })
    expect(keys(recent)).toEqual([
      "caption:current",
      "current:agent:two",
      "caption:recent",
      "recent:agent:three",
      "caption:provider:agent",
      "agent:one",
    ])
    expect(fixedEntries({ models, term: "zzz", now: NOW })).toMatchObject([{ kind: "empty", none: false }])
  })
})

describe("open sections", () => {
  test("a section that opens by itself stays closed once closed, and opens again", () => {
    const start: ReadonlySet<string> = new Set(["anthropic"])
    const shut = toggleGroup(start, "codium", true)
    expect(groupOpen(shut, "codium", true)).toBe(false)
    expect(groupOpen(toggleGroup(shut, "codium", false), "codium", true)).toBe(true)
  })

  test("what today's picker remembers in the same list is left alone", () => {
    const next = toggleGroup(toggleGroup(new Set(["anthropic", "free"]), "free", false), "free", true)
    expect([...next]).toEqual(expect.arrayContaining(["anthropic", "free"]))
    expect(groupOpen(new Set(["free"]), "free", false)).toBe(false)
  })
})

describe("Vector Local", () => {
  const cloud = OFF_IN_LOCAL.cloud("api.example.com")
  test("Vector's services come first, cloud providers share a row, and every reason is kept", () => {
    const rows = offRows([
      { id: "anthropic", name: "Anthropic", why: cloud },
      { id: "vector", name: "Free models inside of Vector", why: OFF_IN_LOCAL.vector },
      { id: "box", name: "Box", why: OFF_IN_LOCAL.unknown },
      { id: "openai", name: "OpenAI", why: cloud },
      { id: "vector-plan", name: "Vector Codium", why: OFF_IN_LOCAL.vector },
    ])
    expect(rows.map((row) => row.kind)).toEqual(["codium", "free", "key", "other"])
    expect(rows[2]?.reasons).toEqual([
      { name: "Anthropic", why: cloud },
      { name: "OpenAI", why: cloud },
    ])
    expect(rows[3]).toMatchObject({ name: "Box", reasons: [{ why: OFF_IN_LOCAL.unknown }] })
  })

  test("a row says the first sentence of a longer reason", () => {
    expect(firstSentence("It is at api.example.com. Turn it on.")).toBe("It is at api.example.com.")
    expect(firstSentence("No stop")).toBe("No stop")
  })
})

describe("models the picker's host cannot start", () => {
  const withheld = [
    { id: "google", kind: "other" as const, name: "Google", reasons: [{ name: "Google", why: "One. Two." }] },
  ]
  test("are named after the others, each reason one step away", () => {
    const list = entriesOf({ withheld, isOpen: (_, first) => first })
    expect(list.at(-1)).toMatchObject({ kind: "head", key: "section:withheld", open: false, count: 1 })
    expect(entriesOf({ withheld, isOpen: () => true }).at(-1)).toMatchObject({ kind: "off", key: "withheld:google" })
    expect(entriesOf({ withheld: [], isOpen: () => true }).map((entry) => entry.key)).not.toContain("section:withheld")
  })

  test("open by themselves when nothing else is listed", () => {
    expect(
      entriesOf({ withheld, groups: [], current: undefined, isOpen: (_, first) => first }).map((entry) => entry.key),
    ).toEqual(["section:withheld", "withheld:google"])
  })
})

describe("the free limit", () => {
  const limit = (reason: string, resetAt: number) => ({ name: "FreeModelsLimitError", data: { reason, resetAt } })
  test("counts only today's limits that are not reset yet", () => {
    expect(freeLimitUsed([limit("user_daily", NOW + 1)], NOW)).toBe(true)
    expect(freeLimitUsed([limit("shared_daily", NOW + 1)], NOW)).toBe(true)
    expect(freeLimitUsed([limit("user_daily", NOW)], NOW)).toBe(false)
    expect(freeLimitUsed([limit("user_minute", NOW + 1), { name: "UnknownError" }, undefined], NOW)).toBe(false)
  })
})

describe("the keyboard", () => {
  test("goes through every row and button that does something, then the footer", () => {
    const list = entriesOf({
      off: offRows([{ id: "vector", name: "Free", why: OFF_IN_LOCAL.vector }]),
      zdr: [
        { key: "a", agreement: true },
        { key: "b", agreement: false },
      ],
      isOpen: () => true,
      limited: true,
      signIn: true,
    })
    const navigation = entryNavigation(list, [CONNECT_KEY, MANAGE_KEY])
    expect(navigation.keys).toEqual(expect.arrayContaining(["more:key", "off:free", SIGN_IN_KEY, "zdr:a", "zdr:b"]))
    expect(navigation.keys.filter((key) => /^(caption|note|limit)/.test(key))).toEqual([])
    expect(navigation.keys.slice(-2)).toEqual([CONNECT_KEY, MANAGE_KEY])
  })

  test("Enter opens a section and picks a model", () => {
    const navigation = entryNavigation(entriesOf(), [])
    const press = (key: string, at: string) => pickerKeyAction(new KeyboardEvent("keydown", { key }), navigation, at)
    expect(press("Enter", "section:codium")).toEqual({ toggle: "section:codium" })
    expect(press("Enter", "vector-plan:plain-one")).toEqual({ select: "vector-plan:plain-one" })
    expect(press("ArrowDown", "section:codium")).toEqual({ move: "vector-plan:vector/codium-auto" })
  })

  test("the keys of a word an input method is still writing are not the list's", () => {
    const navigation = entryNavigation(entriesOf(), [])
    const press = (key: string) =>
      pickerKeyAction(new KeyboardEvent("keydown", { key, isComposing: true }), navigation, "section:codium")
    expect(["ArrowDown", "ArrowUp", "Enter"].map(press)).toEqual([undefined, undefined, undefined])
  })
})

test("a context size is written with a small k", () => {
  expect(lowerContext("200K")).toBe("200k")
  expect(lowerContext("1M")).toBe("1M")
})
