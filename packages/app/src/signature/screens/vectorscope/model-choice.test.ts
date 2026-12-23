import { describe, expect, test } from "bun:test"
import { mergeReviewConfig } from "@vectordevai/core/review/config"
import type { AgentsStatus } from "@/features/github-agents/agents-model"
import type { ReviewModel } from "@/features/pull-requests/ai-review"
import { automaticReviews, secretsUrl } from "./automatic"
import { chooseReviewModel, countRules, sendsTo } from "./model-choice"

const providers = new Map([
  [
    "vector-plan",
    { id: "vector-plan", name: "Vector Codium", models: { "vector/codium-auto": { name: "Codium Auto" } } },
  ],
  ["ollama", { id: "ollama", name: "Ollama", models: { coder: { name: "coder-large" } } }],
  ["acme", { id: "acme", name: "Acme", models: { fast: { name: "Fast" }, free: { name: "Free" } } }],
])
const model = (name: string, costKind: ReviewModel["costKind"]): ReviewModel => {
  const slash = name.indexOf("/")
  return { providerID: name.slice(0, slash), modelID: name.slice(slash + 1), context: 200_000, costKind }
}
const codium = "vector-plan/vector/codium-auto"
const catalog = [
  model(codium, "codium"),
  model("ollama/coder", "unknown"),
  model("acme/fast", "unknown"),
  model("acme/free", "free"),
]
const hosted = [{ providerID: "ollama", modelID: "coder", origin: "http://gpu-box:11434/v1", local: true }]
const config = (json: object) =>
  mergeReviewConfig({ surface: "local", json: { at: "working-tree", text: JSON.stringify(json) }, trigger: "desktop" })
    .config
const choose = (patch: Partial<Parameters<typeof chooseReviewModel>[0]> = {}) =>
  chooseReviewModel({ catalog, providers, hosted, agent: [], defaults: [], localOn: false, ...patch })

describe("the model of the next review", () => {
  test("the repository's own setting wins, and says so", () => {
    const choice = choose({ config: config({ model: "ollama/coder" }), chosen: codium, role: codium })
    expect(choice).toMatchObject({
      name: "coder-large",
      why: "vxs.vectorscope.model.why.repository",
      sends: [{ to: "your-network", server: "gpu-box" }],
      cost: [{ key: "vxs.vectorscope.model.cost.local" }],
      configured: "ollama/coder",
      off: false,
    })
  })

  test("a cheaper first pass or a judge on another model is named too: the diff goes there as well", () => {
    const own = config({ model: "ollama/coder" })
    expect(choose({ config: { ...own, triageModel: "acme/fast" } })).toMatchObject({
      name: "coder-large",
      sends: [
        { to: "provider", name: "Acme" },
        { to: "your-network", server: "gpu-box" },
      ],
      triage: "Fast",
    })
    // One place, one line, however many of its models take part.
    expect(choose({ config: { ...own, triageModel: "ollama/coder" } }).sends).toHaveLength(1)
    // review.json names a model that is not connected: the whole review runs on the review model.
    expect(choose({ config: { ...own, triageModel: "acme/gone" } }).sends).toHaveLength(1)
  })

  test("then the role, the agent's model and a default", () => {
    expect(choose({ chosen: codium, role: codium }).why).toBe("vxs.vectorscope.model.why.role")
    expect(choose({ chosen: codium, agent: [codium] }).why).toBe("vxs.vectorscope.model.why.agent")
    expect(choose({ chosen: "acme/fast", defaults: ["acme/fast"] }).why).toBe("vxs.vectorscope.model.why.first")
  })

  test("a repository setting that is not connected is still named", () => {
    const choice = choose({ config: config({ model: "acme/gone" }), chosen: codium, role: codium })
    expect(choice.name).toBe("Codium Auto")
    expect(choice.configured).toBe("acme/gone")
  })

  test("with nothing connected there is no model, and nothing is off", () => {
    expect(choose({ catalog: [], role: codium })).toEqual({
      sends: [],
      cost: [],
      off: false,
      notes: [],
    })
  })

  test("Vector Local on and only cloud models: names the one that was picked and what it would cost", () => {
    expect(choose({ catalog: [], role: codium, localOn: true })).toMatchObject({
      name: "Codium Auto",
      why: "vxs.vectorscope.model.why.role",
      cost: [{ text: "Codium" }],
      off: true,
    })
    expect(choose({ catalog: [], role: codium, localOn: true }).model).toBeUndefined()
  })

  test("evidence notes come only when the repository asks for them", () => {
    expect(choose({ chosen: codium, config: config({}) }).notes).toEqual([])
    const notes = choose({ chosen: codium, config: config({ modelEvidence: "warn" }) }).notes
    expect(notes.length).toBeGreaterThan(0)
    expect(notes.join(" ")).not.toContain("`")
    expect(notes.join(" ")).not.toContain("VectorScope")
  })
})

test("where a diff goes", () => {
  const to = (origin: string) => sendsTo("ollama/coder", { providers, hosted: [{ ...hosted[0]!, origin }] })
  expect(to("http://localhost:11434")).toEqual({ to: "this-computer" })
  expect(to("http://127.0.0.1:1234/v1")).toEqual({ to: "this-computer" })
  expect(to("http://[::1]:1234")).toEqual({ to: "this-computer" })
  // Names that only look like this computer are not.
  expect(to("http://localhost.example.com")).toEqual({ to: "your-network", server: "localhost.example.com" })
  expect(to("http://gpu-box:8000")).toEqual({ to: "your-network", server: "gpu-box" })
  expect(sendsTo(codium, { providers, hosted })).toEqual({ to: "codium" })
  expect(sendsTo("acme/fast", { providers, hosted })).toEqual({ to: "provider", name: "Acme" })
  expect(sendsTo("other/x", { providers, hosted })).toEqual({ to: "provider", name: "other" })
})

test("rules are counted in Vector's block, or in the whole file", () => {
  expect(countRules(undefined)).toBeUndefined()
  expect(countRules(" \n")).toBeUndefined()
  expect(countRules("# Rules\n- one\n* two\n  - nested\n-not a rule\n")).toBe(2)
  expect(
    countRules("- mine\n<!-- vector:managed-rules:start -->\n- a\n- b\n<!-- vector:managed-rules:end -->\n- mine"),
  ).toBe(2)
})

test("automatic reviews in one line", () => {
  const status = (patch: Partial<AgentsStatus>): AgentsStatus => ({
    signedIn: true,
    canDispatch: true,
    workflow: "missing",
    listed: { agents: false, scheduled: false, noSecret: false, brain: false },
    bound: "not-yours-or-unknown",
    ...patch,
  })
  const options = {
    mode: "codium" as const,
    provider: "vector-plan",
    model: "vector/codium-auto",
    keys: [],
    schedules: [],
    version: "1.0.0",
  }
  const words = (patch: Partial<AgentsStatus>) => {
    const line = automaticReviews(status(patch))
    return [line.on, line.words.replace("vxs.vectorscope.automatic.", "")]
  }
  expect(words({ workflow: "current", options: { ...options, autoReview: true } })).toEqual([true, "every"])
  expect(words({ workflow: "current", options: { ...options, autoReview: false } })).toEqual([true, "comment"])
  expect(words({ workflow: "old" })).toEqual([true, "old"])
  expect(words({ workflow: "cli-too-old" })).toEqual([false, "cli"])
  expect(words({})).toEqual([false, "off"])
  expect(words({ canDispatch: false })).toEqual([false, "noAccess"])
  expect(secretsUrl("you/vector")).toBe("https://github.com/you/vector/settings/secrets/actions")
  expect(secretsUrl("you/vector/../../evil")).toBeUndefined()
  expect(secretsUrl(undefined)).toBeUndefined()
})
