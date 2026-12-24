import { describe, expect, test } from "bun:test"
import type { ZdrStatus } from "@vectordevai/sdk/v2"
import { isZdrRefusal, notZdrModels, notZdrTitle, zdrBadge, zdrRefusal } from "../../src/context/vector-local"

// Zero data retention in the terminal UI only shows what the server decided (GET /zdr): the badge beside the prompt,
// the model picker's "Not zero data retention (n)" group, and the server's words when a model or a prompt is refused.

const status = (patch: Partial<ZdrStatus> = {}): ZdrStatus => ({
  enabled: true,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "zdr", attested: [] },
  log: { directory: "/home/me/.local/share/vector/log/network", retain_days: 30 },
  models: [
    { providerID: "anthropic", modelID: "claude", name: "Claude", status: "ready" },
    {
      providerID: "openrouter",
      modelID: "free",
      name: "Free",
      status: "not-available",
      refusal: "free-model",
      short: "Free model",
      why: "free models may keep or train on what they are sent.",
      fix: "Pick a model marked Ready.",
    },
    { providerID: "openai", modelID: "gpt", name: "GPT", status: "needs-agreement", refusal: "unattested-provider" },
  ],
  ...patch,
})

describe("zero data retention in the terminal UI", () => {
  test("the badge shows only while it is on, with web, the company lock, a waiting change and a remote server", () => {
    expect(zdrBadge(undefined)).toBeUndefined()
    expect(zdrBadge(status({ enabled: false }))).toBeUndefined()
    expect(zdrBadge(status())).toBe("ZDR")
    expect(zdrBadge(status({ web: true, locked: true, held: ["Turn off zero data retention"] }), "build-box")).toBe(
      "ZDR on build-box · web on · set by your organization · change waiting: vector zdr confirm",
    )
  })

  test("the picker lists every model the server does not allow, only while it is on, and says why in its words", () => {
    expect(notZdrModels(status({ enabled: false }))).toEqual([])
    const rows = notZdrModels(status())
    expect(rows.map((model) => model.modelID)).toEqual(["free", "gpt"])
    expect(notZdrTitle(rows.length)).toBe("Not zero data retention (2)")
    expect(zdrRefusal(rows[0]!)).toBe(
      "Not sent: zero data retention is on, and free models may keep or train on what they are sent. Nothing left this computer. Pick a model marked Ready.",
    )
    expect(zdrRefusal(rows[1]!)).toStartWith("Not sent: zero data retention is on, and Vector has no record")
  })

  test("a newer engine's refusal this app has no words for still says that nothing was sent", () => {
    const refusal = JSON.parse('"a-code-from-tomorrow"')
    expect(zdrRefusal({ refusal })).toStartWith("Not sent: zero data retention is on, and Vector can't confirm")
  })

  test("a prompt refused under zero data retention is told apart from any other failure", () => {
    const refused = new Error("Not sent", { cause: { body: { kind: "ZeroDataRetention", message: "Not sent" } } })
    expect(isZdrRefusal(refused)).toBe(true)
    expect(isZdrRefusal(new Error("Bad request", { cause: { body: { kind: "Other" } } }))).toBe(false)
    expect(isZdrRefusal({ kind: "ZeroDataRetention" })).toBe(false)
  })
})
