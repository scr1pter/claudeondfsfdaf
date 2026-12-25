import { describe, expect, test } from "bun:test"
import type { Connect } from "@vectordevai/schema/connect"
import { memberRows } from "@/features/connect/connect-model"
import { signature, type VxsKey } from "../../i18n"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import {
  placeCounts,
  refusal,
  toolRows,
  underPolicy,
  visibleRows,
  reviewsGoTo,
  type Sources,
  type Translate,
} from "./connections-model"

const t: Translate = (key: VxsKey, params = {}) =>
  signature[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name] ?? `{{${name}}}`))

const codium = { name: "Codium Auto", to: "vector-codium" as const }
const now = Date.UTC(2026, 11, 9, 10)

const base: Sources = {
  now,
  desktop: true,
  connected: false,
  members: [],
  runs: [],
  mcp: [],
  workflows: [],
}
const rows = (patch: Partial<Sources> = {}) => toolRows({ ...base, ...patch }, t)
const row = (id: string, patch: Partial<Sources> = {}) => rows(patch).find((item) => item.id === id)
const actions = (id: string, patch: Partial<Sources> = {}) => row(id, patch)?.actions.map((item) => item.id)

const member = (patch: Partial<Connect.Member> & Pick<Connect.Member, "id" | "kind">): Connect.Member => ({
  title: patch.id,
  summary: "What it does",
  owner: "main",
  place: "local",
  state: "ready",
  reach: "connect",
  ...patch,
})
const run = (patch: Partial<Connect.Run> = {}) =>
  ({
    id: "con_1",
    request: { action: "review", to: "vectorscope", target: { kind: "uncommitted" }, background: true },
    status: "done",
    time: { created: now - 600_000, ended: now - 240_000 },
    result: { state: "completed", summary: "", findings: [], verdict: "blocking" },
    ...patch,
  }) as unknown as Connect.Run

const explore = { id: "explore", name: "Explore", on: true }
const hands: NonNullable<Sources["hands"]> = {
  state: "busy",
  app: "Vector Dev",
  session: "ses_hands",
  permissions: { screen: "granted", accessibility: "granted" },
  mode: "Alongside me",
  screenshots: "7 days",
  always: ["Vector Dev", "Finder"],
}
const cloud: NonNullable<Sources["cloud"]> = {
  running: [{ id: "job_1", title: "Reproduce Windows packaging limit", minutes: 40 }],
  queued: [{ title: "Upgrade the site’s framework on vectordev.ai", at: "6:00" }],
  used: 0.22,
  overnight: true,
}
const local = {
  "cloud-computer": { off: true, allowable: true },
  github: { off: true, allowable: true },
  "mcp-remote": { off: true, allowable: true },
}

describe("what is listed", () => {
  test("only what is really there gets a row", () => {
    expect(rows().map((item) => item.id)).toEqual(["vectorscope", "browser"])
  })

  test("rows come group by group, in the board's order", () => {
    const listed = rows({
      specialists: [explore],
      hands,
      cloud,
      research: { model: codium },
      autoReview: { state: "on", path: ".github/workflows/vector.yml", url: "https://github.com/a/b" },
      mcp: [
        { name: "tracker", status: "connected", type: "local", plugin: { name: "Issue tracker", token: true } },
        { name: "filesystem", status: "connected", type: "local" },
      ],
      workflows: [{ name: "release", title: "Release checklist", source: "repository" }],
      skills: 4,
    })
    expect(listed.map((item) => item.id)).toEqual([
      "vectorscope",
      "specialists",
      "browser",
      "hands",
      "research",
      "cloud",
      "autoreview",
      "mcp:filesystem",
      "mcp:tracker",
      "workflow:release",
      "skills",
    ])
    expect(placeCounts(listed)).toEqual({ all: 11, computer: 9, actions: 1, vectorcloud: 1, remote: 0 })
  })

  test("a member with no row of its own is added to its group; one that has a row is not listed twice", () => {
    const members = memberRows([
      member({ id: "vectorscope", kind: "agent" }),
      member({ id: "agent:explore", kind: "agent" }),
      member({ id: "agent:docs-writer", kind: "agent", title: "docs-writer" }),
      member({ id: "mcp:files", kind: "mcp" }),
      member({ id: "external:codex", kind: "service", place: "local" }),
    ])
    const listed = rows({
      connected: true,
      members,
      specialists: [explore],
      mcp: [{ name: "files", status: "connected", type: "local" }],
    })
    expect(listed.map((item) => item.id).toSorted()).toEqual([
      "agent:docs-writer",
      "browser",
      "external:codex",
      "mcp:files",
      "specialists",
      "vectorscope",
    ])
    expect(listed.find((item) => item.id === "external:codex")?.sends.text).toBe("Uses this agent’s own settings")
  })
})

describe("where code goes", () => {
  test("Vector Codium is a chip; a provider and a model server are named", () => {
    expect(row("vectorscope", { reviewModel: { ...codium, why: "role" } })?.sends).toEqual({
      kind: "chip",
      text: "Vector Codium",
      tip: "Vector Codium · follows the review model",
    })
    expect(row("vectorscope", { reviewModel: { name: "M", to: "provider:acme", why: "recent" } })?.sends.text).toBe(
      "Your provider: acme",
    )
    expect(
      row("vectorscope", { reviewModel: { name: "M", to: "model-server:gpu-box", why: "recent" } })?.sends.text,
    ).toContain("gpu-box")
  })

  test("the engine's own destination wins over the model the app would pick", () => {
    const members = memberRows([member({ id: "vectorscope", kind: "agent", sendsTo: "provider:acme" })])
    expect(row("vectorscope", { members, reviewModel: { ...codium, why: "role" } })?.sends.text).toBe(
      "Your provider: acme",
    )
    // The review cap is shown by the same answer.
    expect(reviewsGoTo({ members, reviewModel: { ...codium, why: "role" } })).toBe("provider:acme")
    expect(reviewsGoTo({ members: [], reviewModel: { ...codium, why: "role" } })).toBe(codium.to)
  })

  test("a member that names no destination says so and is never called safe", () => {
    const members = memberRows([member({ id: "tool:lint", kind: "tool" })])
    expect(row("tool:lint", { members })?.sends.text).toBe("No destination reported")
  })
})

describe("Vectorscope", () => {
  test("says which model reviews and why it was chosen", () => {
    const facts = row("vectorscope", { reviewModel: { ...codium, why: "role" } })?.facts
    expect(facts?.slice(0, 2)).toEqual([
      { label: "Review model", value: "Codium Auto" },
      { label: "Chosen because", value: "Vectorscope role model" },
    ])
  })

  test("the last run comes from the newest review, with today's count", () => {
    const runs = [
      run(),
      run({ time: { created: now - 3 * 86_400_000, ended: now - 3 * 86_400_000 } }),
      run({ request: { action: "review", to: "github-agent", target: { kind: "branch" } } as Connect.Run["request"] }),
    ]
    expect(row("vectorscope", { runs })?.facts.slice(0, 2)).toEqual([
      { label: "Last run", verdict: "blocking", value: "4m ago · your changes" },
      { label: "Runs today", value: "1" },
    ])
  })

  test("a review still running says so, and a failed one claims no verdict", () => {
    expect(row("vectorscope", { runs: [run({ status: "running", result: undefined })] })?.facts[0]?.verdict).toBe(
      "running",
    )
    const failed = run({ result: { state: "failed", summary: "", findings: [] } as unknown as Connect.Run["result"] })
    expect(row("vectorscope", { runs: [failed] })?.facts[0]?.verdict).toBeUndefined()
  })

  test("without a model it needs you", () => {
    expect(row("vectorscope")).toMatchObject({ state: "needs", reason: "No review model yet" })
  })

  test("the /vectorscope command is named only where the engine has it", () => {
    expect(row("vectorscope")?.facts.at(-1)?.mono).toBeUndefined()
    expect(row("vectorscope", { connected: true })?.facts.at(-1)?.mono).toBe("/vectorscope")
  })
})

describe("Subagent specialists", () => {
  const review = { id: "review", name: "Review", on: true }

  test("names the ones that are on and counts them", () => {
    const some = row("specialists", { specialists: [explore, review, { id: "test", name: "Test", on: false }] })
    expect(some).toMatchObject({ summary: "Explore, Review", state: "ready", reason: "2 on" })
    expect(some?.facts[0]?.value).toBe("Explore, Review")
    expect(row("specialists", { specialists: [explore, review] })?.facts[0]?.value).toBe("All 2 specialists")
  })

  test("with every one off the row is off and still says what they are", () => {
    expect(row("specialists", { specialists: [{ ...explore, on: false }] })).toMatchObject({
      summary: "Explore",
      state: "off",
      reason: "Turned off",
    })
  })
})

describe("Hands, the cloud computer and reviews on GitHub", () => {
  test("Hands offers Watch only while it works", () => {
    expect(row("hands", { hands })).toMatchObject({ state: "busy", reason: "Working in Vector Dev" })
    expect(actions("hands", { hands })).toEqual(["hands-watch"])
    expect(actions("hands", { hands: { ...hands, state: "ready", app: undefined } })).toEqual([])
    expect(actions("hands", { hands: { ...hands, state: "needs" } })).toEqual(["hands-settings"])
  })

  test("the cloud computer counts its work and offers Watch for the first running job", () => {
    const item = row("cloud", { cloud })
    expect(item).toMatchObject({ state: "busy", reason: "1 running · 1 queued" })
    expect(item?.actions[0]).toMatchObject({ target: "job_1", tip: "Watch Reproduce Windows packaging limit" })
    expect(item?.facts.map((fact) => fact.value)).toEqual([
      "Reproduce Windows packaging limit · 40m",
      "Upgrade the site’s framework on vectordev.ai · 6:00",
      "22% of cloud computer hours used",
      "Every hand-off asks, because code goes to Vector’s cloud",
    ])
  })

  test("an idle cloud computer is ready, and Done by Morning shows only in a plan that has it", () => {
    const idle = { running: [], queued: [] }
    expect(row("cloud", { cloud: idle })).toMatchObject({ state: "ready", actions: [], buttons: [] })
    expect(row("cloud", { cloud: { ...idle, overnight: true } })?.buttons.map((item) => item.id)).toEqual([
      "cloud-morning",
    ])
  })

  test("a missing workflow offers to set it up, a present one opens it", () => {
    const path = ".github/workflows/vector.yml"
    expect(actions("autoreview", { autoReview: { state: "missing", path } })).toEqual(["github-agents"])
    expect(actions("autoreview", { autoReview: { state: "on", path, url: "https://github.com/a/b" } })).toEqual([
      "link",
    ])
    expect(actions("autoreview", { autoReview: { state: "on", path } })).toEqual([])
  })
})

describe("MCP servers and plugins", () => {
  test("a server that wants a sign-in has Authorize in place of its switch", () => {
    const item = row("mcp:docs", { mcp: [{ name: "docs", status: "needs_auth", type: "remote" }] })
    expect(item).toMatchObject({ place: "remote", state: "needs", reason: "Needs authorization" })
    expect(item?.toggle).toBeUndefined()
    expect(item?.actions).toMatchObject([{ id: "authorize", target: "docs", tint: true }])
  })

  test("a failed server keeps its switch and says why", () => {
    const item = row("mcp:x", { mcp: [{ name: "x", status: "failed", error: "exit 1", type: "local" }] })
    expect(item).toMatchObject({ state: "unavailable", toggle: { server: "x", on: false } })
    expect(item?.facts.at(-1)).toEqual({ label: "Last error", value: "exit 1" })
  })

  test("a server whose kind the config does not say claims neither kind, nor a place", () => {
    const listed = rows({ mcp: [{ name: "x", status: "connected" }] })
    const item = listed.find((entry) => entry.id === "mcp:x")
    expect(item?.summary).toBe("MCP server")
    expect(item?.place).toBeUndefined()
    expect(visibleRows(listed, { place: "all", query: "" }, t).map((entry) => entry.id)).toContain("mcp:x")
    expect(visibleRows(listed, { place: "computer", query: "" }, t).map((entry) => entry.id)).not.toContain("mcp:x")
  })

  test("a started sign-in says where to finish it, and can be started again", () => {
    const item = row("mcp:docs", { mcp: [{ name: "docs", status: "needs_auth", type: "remote", signingIn: true }] })
    expect(item?.reason).toBe("Finish signing in in your browser")
    expect(item?.actions).toMatchObject([{ id: "authorize" }])
  })

  test("a plugin reads as a plugin, and only one with a token mentions the vault", () => {
    const plugin = (token: boolean) =>
      row("mcp:p", { mcp: [{ name: "p", status: "connected", type: "local", plugin: { name: "P", token } }] })
    expect(plugin(true)).toMatchObject({ group: "plugins", name: "P" })
    expect(plugin(true)?.facts.map((fact) => fact.label)).toContain("Token")
    expect(plugin(false)?.facts.map((fact) => fact.label)).not.toContain("Token")
  })
})

describe("Vector Local", () => {
  const on = {
    local,
    agentModel: codium,
    reviewModel: { ...codium, why: "role" as const },
    specialists: [explore],
    hands,
    cloud,
    research: { model: codium },
    autoReview: { state: "on" as const, path: ".github/workflows/vector.yml", url: "https://github.com/a/b" },
    mcp: [
      { name: "filesystem", status: "connected" as const, type: "local" as const },
      {
        name: "docs",
        status: "needs_auth" as const,
        refused: "Vector Local blocks this service unless you list its host or allow it.",
        type: "remote" as const,
      },
    ],
    workflows: [{ name: "release", title: "Release checklist", source: "repository" as const, running: "Warn" }],
    skills: 4,
  }

  test("turns off what would send code to a cloud model and leaves the rest alone", () => {
    expect(Object.fromEntries(rows(on).map((item) => [item.id, item.state]))).toEqual({
      vectorscope: "off",
      specialists: "off",
      browser: "ready",
      hands: "off",
      research: "off",
      cloud: "off",
      autoreview: "cantcheck",
      "mcp:filesystem": "ready",
      "mcp:docs": "off",
      "workflow:release": "off",
      skills: "ready",
    })
  })

  test("a refused tool offers no way to start it, and a blocked one offers Why and Allow…", () => {
    expect(actions("hands", on)).toEqual([])
    expect(actions("workflow:release", on)).toEqual([])
    expect(row("vectorscope", on)?.buttons[0]).toMatchObject({ id: "review", disabled: true })
    expect(["cloud", "autoreview", "mcp:docs"].map((id) => actions(id, on))).toEqual([
      ["why", "allow"],
      ["why", "allow"],
      ["why", "allow"],
    ])
    // An entry for other hosts is there already: this server is still refused, and Allow… still helps.
    const other = { ...on, "mcp-remote": { off: false, allowable: true } }
    expect(row("mcp:docs", other)?.state).toBe("off")
    expect(actions("mcp:docs", other)).toEqual(["why", "allow"])
  })

  test("a remote server is refused by its host, whatever its status says from before", () => {
    const policy = { ...LocalPolicy.OFF, enabled: true }
    const why = "Vector Local blocks this service unless you list its host or allow it."
    const at = (url: string, patch: Partial<Parameters<typeof refusal>[1]> = {}) =>
      refusal(policy, { status: "needs_auth", type: "remote", url, ...patch })
    expect(at("https://mcp.example.com/sse")).toBe(why)
    expect(at("https://mcp.example.com/sse", { status: "disabled" })).toBe(why)
    // Every request it makes is refused, so one that was connected before works no more.
    expect(at("https://mcp.example.com/sse", { status: "connected" })).toBe(why)
    expect(at("http://127.0.0.1:9911/mcp")).toBeUndefined()
    expect(at("https://mcp.example.com/sse", { type: "local" })).toBeUndefined()
    // Without an address the engine's own word is all there is.
    expect(at("", { status: "failed", error: "Off in Vector Local: not here" })).toBe("not here")
    // An entry covers the hosts it names.
    const allow = [
      { source: "mcp-remote", reason: "Tickets", hosts: ["mcp.linear.example"], added_at: 1, added_by: "app" as const },
    ]
    const under = (url: string) => refusal({ ...policy, allow }, { status: "needs_auth", type: "remote", url })
    expect(under("https://mcp.linear.example/sse")).toBeUndefined()
    expect(under("https://mcp.example.com/sse")).toBe(why)
  })

  test("a server that was refused and may run now is off until it is turned on", () => {
    const server = {
      name: "docs",
      status: "failed" as const,
      type: "remote" as const,
      url: "https://mcp.example.com/sse",
      error: "Off in Vector Local: not here",
    }
    expect(underPolicy(LocalPolicy.OFF, server)).toMatchObject({ status: "disabled", error: undefined })
    expect(underPolicy({ ...LocalPolicy.OFF, enabled: true }, server)).toMatchObject({ status: "failed" })
    expect(underPolicy(LocalPolicy.OFF, { ...server, error: "spawn ENOENT" })).toMatchObject({
      status: "failed",
      error: "spawn ENOENT",
    })
  })

  test("a remote server the engine let through keeps its sign-in and its switch", () => {
    const remote = (status: "needs_auth" | "disabled" | "failed", error?: string) =>
      rows({ ...on, mcp: [{ name: "wiki", status, error, type: "remote" }] }).find((item) => item.id === "mcp:wiki")
    expect(remote("needs_auth")).toMatchObject({ state: "needs", actions: [{ id: "authorize", target: "wiki" }] })
    expect(remote("disabled")?.toggle).toEqual({ server: "wiki", on: false })
    expect(remote("failed", "connect ECONNREFUSED")).toMatchObject({ state: "unavailable", toggle: { on: false } })
  })

  test("a source nobody may allow offers only Why, and an allowed source is not off", () => {
    expect(actions("cloud", { ...on, local: { "cloud-computer": { off: true, allowable: false } } })).toEqual(["why"])
    expect(row("cloud", { ...on, local: { "cloud-computer": { off: false, allowable: true } } })?.state).toBe("busy")
  })

  test("a model on a server of the person's own keeps every tool on", () => {
    const own = { name: "Qwen", to: "model-server:gpu-box" as const }
    const listed = rows({
      ...on,
      agentModel: own,
      reviewModel: { ...own, why: "configured" },
      research: { model: own },
    })
    expect(listed.filter((item) => item.state === "off").map((item) => item.id)).toEqual(["cloud", "mcp:docs"])
  })
})

describe("where a tool runs and what is not known yet", () => {
  test("with the engine on another computer, its tools name that computer and this one's do not", () => {
    const listed = rows({
      engine: "studio",
      hands,
      agentModel: codium,
      mcp: [{ name: "files", status: "connected", type: "local" }],
      skills: 2,
    })
    const place = (id: string) => listed.find((item) => item.id === id)
    expect(place("mcp:files")).toMatchObject({ place: "remote", placeName: "studio" })
    expect(place("skills")).toMatchObject({ place: "remote", placeName: "studio" })
    expect(place("hands")).toMatchObject({ place: "computer" })
    expect(place("hands")?.placeName).toBeUndefined()
    expect(visibleRows(listed, { place: "all", query: "studio" }, t).map((item) => item.id)).toContain("mcp:files")
  })

  test("Vectorscope does not claim to be ready while the engine's list could not be read", () => {
    expect(row("vectorscope", { connected: true, unread: true, reviewModel: { ...codium, why: "role" } })?.state).toBe(
      "cantcheck",
    )
  })

  test("no review model is said only once the models are known", () => {
    expect(row("vectorscope", { modelsRead: false })?.state).not.toBe("needs")
    expect(row("vectorscope", { modelsRead: true })?.state).toBe("needs")
  })
})

describe("an account the deploy console connected", () => {
  test("stands under Services with its name and only a Disconnect", () => {
    expect(rows().filter((item) => item.id.startsWith("account:"))).toEqual([])
    expect(row("account:vercel", { accounts: [{ provider: "vercel", account: "acme" }] })).toMatchObject({
      group: "services",
      name: "Vercel",
      state: "ready",
      reason: "acme",
      actions: [],
      disconnect: { provider: "vercel", pending: false },
      facts: [{ label: "Account", value: "acme" }],
    })
    expect(row("account:supabase", { accounts: [{ provider: "supabase" }] })?.reason).toBe("Connected")
  })

  test("that cannot be read is still there to disconnect, and names no account", () => {
    expect(row("account:supabase", { accounts: [{ provider: "supabase", unread: true }] })).toMatchObject({
      state: "cantcheck",
      reason: "Could not be read",
      disconnect: { provider: "supabase", pending: false },
      facts: [],
    })
  })
})

describe("the filter", () => {
  const listed = rows({
    cloud,
    mcp: [{ name: "docs", status: "needs_auth", type: "remote" }],
  })
  const ids = (place: Parameters<typeof visibleRows>[1]["place"], query = "") =>
    visibleRows(listed, { place, query }, t).map((item) => item.id)

  test("keeps one place, or every place", () => {
    expect(ids("all")).toHaveLength(4)
    expect(ids("remote")).toEqual(["mcp:docs"])
    expect(ids("actions")).toEqual([])
  })

  test("looks in every word a row shows, whatever the case", () => {
    expect(ids("all", "  AUTHORIZATION ")).toEqual(["mcp:docs"])
    expect(ids("all", "vector cloud")).toEqual(["cloud"])
    expect(ids("computer", "docs")).toEqual([])
  })
})
