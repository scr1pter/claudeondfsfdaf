import { expect, test } from "bun:test"
import { Result, Schema } from "effect"
import { ModelCatalog } from "@vectordevai/schema/model-catalog"

// These hold the hand-written readers in packages/schema/src/model-catalog.ts equal to the Schema beside them. They are
// here because CI runs core's tests; packages/schema has no test script.
const catalog = await Bun.file(new URL("../../engine/test/tool/fixtures/models-api.json", import.meta.url)).json()

const decode = Schema.decodeUnknownResult(ModelCatalog.Catalog, { onExcessProperty: "preserve" })
// The value with its text, so that the order of the properties counts too.
const answer = (value: unknown) => ({ value, text: Bun.inspect(value, { depth: 20 }) })

test("the whole catalog is read as its schema decodes it, into a copy", () => {
  const before = JSON.stringify(catalog)
  const providers = ModelCatalog.readProviders(catalog)

  expect(Object.values(providers ?? {}).flatMap((item) => Object.keys(item.models)).length).toBeGreaterThan(4000)
  expect(answer(providers)).toStrictEqual(answer(Result.getOrThrow(decode(catalog))))
  expect(JSON.stringify(catalog)).toBe(before)
  expect(providers?.openai).not.toBe(catalog.openai)
  expect(providers?.openai.models["gpt-5"].limit).not.toBe(catalog.openai.models["gpt-5"].limit)
})

// A package of a model's own that names no address asks the company it is made for, with the key of the provider.
test("a model with OpenAI's or Anthropic's package has an address, unless its provider is that company", async () => {
  const shipped = await Bun.file(new URL("../../web/public/models/api.json", import.meta.url)).json()
  const unaddressed = Object.entries(ModelCatalog.normalizePackages(shipped)).flatMap(([id, provider]) =>
    Object.entries(provider.models).flatMap(([model, info]) => {
      const npm = info.provider?.npm ?? provider.npm
      const own = { "@ai-sdk/openai": "openai", "@ai-sdk/anthropic": "anthropic" }[npm ?? ""]
      return own && own !== id && !(info.provider?.api ?? provider.api) ? [`${id}/${model}`] : []
    }),
  )
  expect(unaddressed).toEqual([])
  expect(ModelCatalog.normalizePackages(shipped)["cloudflare-ai-gateway"].models["openai/gpt-4.1"].provider?.npm).toBe(
    undefined,
  )
})

// One of everything a catalog can hold, with a property the schema does not name at every level.
const cost = { extra: 1, input: 1, output: 2.5, cache_read: 0, cache_write: 3 }
const everything = {
  one: {
    doc: "https://one.example",
    id: "one",
    models: {
      m: {
        provider: { shape: "responses", api: "https://m.one.example/v1", npm: "@ai-sdk/openai" },
        id: "m",
        name: "M",
        family: "m",
        release_date: "2026-01-01",
        attachment: true,
        reasoning: false,
        temperature: true,
        tool_call: true,
        interleaved: { field: "reasoning_content", extra: 1 },
        reasoning_options: [{ type: "toggle" }, { type: "effort", values: ["low", "high"] }],
        cost: {
          ...cost,
          tiers: [{ ...cost, tier: { type: "context", size: 200_000, extra: 1 } }],
          context_over_200k: cost,
        },
        limit: { context: 1, input: 2, output: 3, extra: 4 },
        modalities: { input: ["text", "image"], output: ["text"], extra: [] },
        experimental: {
          modes: {
            fast: { cost, provider: { body: { a: { b: [1, null] } }, headers: { c: "d" }, extra: 1 }, extra: 1 },
          },
          extra: 1,
        },
        status: "beta",
      },
    },
    name: "One",
    env: ["ONE_API_KEY"],
    npm: "@ai-sdk/anthropic",
    api: "https://one.example/v1",
  },
}

type Path = readonly (string | number)[]
const paths = (value: unknown, path: Path = []): Path[] =>
  typeof value === "object" && value !== null
    ? [path, ...Object.entries(value).flatMap(([key, item]) => paths(item, [...path, key]))]
    : [path]
// The same catalog with one place changed.
const changed = (value: unknown, path: Path, change: (parent: Record<string, unknown>, key: string) => void) => {
  const root = { root: structuredClone(value) }
  const parent = path.slice(0, -1).reduce<unknown>((item, key) => Reflect.get(Object(item), key), root.root)
  change((path.length ? parent : root) as Record<string, unknown>, String(path.at(-1) ?? "root"))
  return root.root
}

test("whatever stands in any place of a catalog, it is read as its schema decodes it or left to the schema", () => {
  const strange = [
    undefined,
    null,
    true,
    false,
    0,
    -0,
    -1.5,
    NaN,
    Infinity,
    1n,
    "",
    "1",
    "context",
    "reasoning",
    "text",
    "alpha",
    Symbol.iterator,
    [],
    [undefined],
    ["text"],
    ["smell"],
    [{}],
    {},
    { field: "reasoning" },
    { field: "thinking" },
    { input: 1, output: 1 },
    { __proto__: null, id: "x" },
    { __proto__: { input: 1 }, output: 1 },
    JSON.parse('{"__proto__":{"id":"x"}}'),
    new Date(0),
    () => 1,
  ]
  const places = paths(everything)
  expect(places.length).toBeGreaterThan(70)
  const values = places.flatMap((path) => [
    changed(everything, path, (parent, key) => delete parent[key]),
    changed(everything, path, (parent) => (parent["unnamed"] = { a: 1 })),
    ...strange.map((item) => changed(everything, path, (parent, key) => (parent[key] = item))),
  ])
  const read = values.flatMap((value) => {
    const providers = ModelCatalog.readProviders(value)
    return providers ? [{ providers, value }] : []
  })
  expect(read.length).toBeGreaterThan(places.length)
  for (const item of read) expect(answer(item.providers)).toStrictEqual(answer(Result.getOrThrow(decode(item.value))))
})

test("a model's efforts are the ones its entry lists, weakest first, whatever else stands there", () => {
  const efforts = (reasoning_options: unknown) => {
    const models = { m: { ...everything.one.models.m, reasoning_options } }
    return ModelCatalog.efforts(Result.getOrThrow(decode({ one: { ...everything.one, models } })).one.models.m)
  }

  expect(efforts([{ type: "effort", values: ["max", "high", "low"] }])).toEqual(["low", "high", "max"])
  expect(efforts([{ type: "effort", values: ["high", "none"] }])).toEqual(["none", "high"])
  expect(efforts([{ type: "effort", values: ["low"] }, { type: "toggle" }])).toEqual(["none", "low"])
  expect(efforts([{ type: "budget_tokens", min: 128, max: 32_768 }])).toEqual([])
  expect(efforts([])).toEqual([])
  expect(
    efforts([null, "low", { type: "effort", values: "low" }, { type: "effort", values: [null, 3, "high"] }]),
  ).toEqual(["high"])
  for (const odd of [undefined, null, "low", { type: "toggle" }]) expect(efforts(odd)).toBeUndefined()
})

test("a catalog that cannot be read is refused with the schema's own reason", () => {
  expect(() =>
    ModelCatalog.decodeCatalog(
      changed(everything, ["one", "models", "m", "limit", "context"], (parent, key) => (parent[key] = "1")),
    ),
  ).toThrow('["one"]["models"]["m"]["limit"]["context"]')
})
