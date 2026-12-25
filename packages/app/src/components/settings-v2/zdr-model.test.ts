import { describe, expect, test } from "bun:test"
import type { ZdrModel, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { FREE_MODELS_DATA_POLICY } from "@vectordevai/core/free-model-choice"
import { surfaceNote } from "./local-model"
import {
  STICKY,
  SURFACE,
  agreementEntry,
  agreementForm,
  legacyText,
  logCardText,
  logCounts,
  pickerGroupLabel,
  pickerRows,
  preview,
  providerRows,
  readyNow,
  refusalOf,
  withheld,
} from "./zdr-model"

test("the desktop app says its switch is its own, and how to turn it on in a terminal", () => {
  const http = { url: "http://127.0.0.1:4096" }
  expect(surfaceNote({ desktop: true, connection: { type: "sidecar", variant: "base", http } }, SURFACE)).toBe(SURFACE)
  // A terminal's `vector serve` reads the terminal's folders, and a browser has no desktop app to tell apart.
  expect(surfaceNote({ desktop: true, connection: { type: "http", http } }, SURFACE)).toBeUndefined()
  expect(
    surfaceNote({ desktop: false, connection: { type: "sidecar", variant: "base", http } }, SURFACE),
  ).toBeUndefined()
  expect(SURFACE).toContain("vector zdr on turns it on there")
})

const ready = (providerID: string, modelID: string): ZdrModel => ({
  providerID,
  modelID,
  name: modelID,
  status: "ready",
})
const free: ZdrModel = {
  providerID: "vector",
  modelID: "free-1",
  name: "Free one",
  status: "not-available",
  refusal: "free-model",
  short: "Free model",
  why: "free models may keep or train on what they are sent.",
  fix: "Pick a model marked Ready.",
}
const claude: ZdrModel = {
  providerID: "anthropic",
  modelID: "claude",
  name: "Claude",
  status: "needs-agreement",
  refusal: "unattested-provider",
  short: "Needs your agreement",
  why: "Vector has no record that your agreement with Anthropic covers zero data retention.",
  fix: "Add it in Settings › Zero data retention, or pick a model marked Ready.",
}

// A model server on your network: only an agreement naming its host admits it.
const lan: ZdrModel = {
  providerID: "ollama",
  modelID: "llama",
  name: "Llama",
  status: "needs-agreement",
  refusal: "unattested-network-server",
  agreement: "192.168.1.50",
}

function status(input: Partial<ZdrStatus> = {}): ZdrStatus {
  return {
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
    models: [ready("ollama", "llama"), ready("ollama", "qwen"), free, claude],
    log: { directory: "/home/someone/.local/share/vector/local", retain_days: 30 },
    ...input,
  }
}

describe("zero data retention settings", () => {
  test("the preview counts the models it keeps, and says what to do when it keeps none", () => {
    expect(preview(status())).toBe("Keeps 2 of 4 models. The rest are hidden from the model picker while this is on.")
    expect(preview(status({ models: [free, claude] }))).toBe(
      "No models are ready yet. Add an agreement below, or run a model on this computer.",
    )
  })

  test("one row per provider, Ready first, with Add agreement only where an agreement could admit it", () => {
    const rows = providerRows(status(), (id) => ({ ollama: "Ollama", vector: "Vector", anthropic: "Anthropic" })[id]!)
    expect(rows.map((row) => [row.id, row.tag, row.reason, row.agreement])).toEqual([
      ["ollama", "ready", "Runs on this computer.", false],
      // The badge says "Needs your agreement", so the line under it says why instead of saying it again.
      [
        "anthropic",
        "needs-agreement",
        "Vector has no record that your agreement with Anthropic covers zero data retention.",
        true,
      ],
      ["vector", "not-available", "Free model", false],
    ])
    const attested = providerRows(
      status({
        models: [ready("anthropic", "claude")],
        attested: [{ id: "anthropic", operator: "Anthropic", attestedAt: "2026-12-04" }],
      }),
      () => "Anthropic",
    )
    expect(attested[0]).toMatchObject({ tag: "ready", reason: "Your agreement, added 2026-12-04.", agreement: false })
    expect(attested[0]!.attested?.id).toBe("anthropic")
  })

  test("a server on your network is offered an agreement naming its host, which an agreement naming its provider never is", () => {
    // An agreement naming the provider does not admit it, so Add agreement stays, for the host.
    const refused = providerRows(
      status({ models: [lan], attested: [{ id: "ollama", operator: "Ollama" }] }),
      () => "Ollama",
    )
    expect(refused[0]).toMatchObject({ tag: "needs-agreement", agreement: true, host: "192.168.1.50" })
    expect(refused[0]!.attested).toBeUndefined()
    // Its why, from the engine, says what the badge does not; without one, the badge says it alone.
    expect(refused[0]!.reason).toBe("")
    const why = providerRows(
      status({ models: [{ ...lan, why: "office is on a server on your network that you haven't added." }] }),
      () => "Ollama",
    )
    expect(why[0]!.reason).toBe("Office is on a server on your network that you haven't added.")
    // Ready by the host's agreement: it says so, and Remove takes away that agreement, not the provider's.
    const admitted = providerRows(
      status({
        models: [{ ...ready("ollama", "llama"), agreement: "192.168.1.50" }],
        attested: [{ id: "192.168.1.50", operator: "Me", attestedAt: "2026-12-04" }],
      }),
      () => "Ollama",
    )
    expect(admitted[0]).toMatchObject({ tag: "ready", reason: "Your agreement, added 2026-12-04.", agreement: false })
    expect(admitted[0]!.attested?.id).toBe("192.168.1.50")
  })

  test("the network log's card says what it holds, for how long, and what it does not list", () => {
    const text = logCardText(30)
    expect(text).toContain("Kept for 30 days on this computer.")
    expect(text).toContain("It doesn't list connections that commands, MCP servers and other programs")
    expect(text).toContain("or a message the composer stops before it is sent.")
    expect(text).not.toMatch(/\bproves?\b/i)
  })

  test("the composer's popover counts what the session sent and what was not sent", () => {
    const allow = { decision: "allow" } as const
    const block = { decision: "block" } as const
    expect(logCounts([allow, block, allow], true)).toBe(
      "Network log for this session, its subagents and helpers: 2 requests sent, 1 not sent.",
    )
    expect(logCounts([allow], false)).toBe("Network log: 1 request sent, 0 not sent.")
    // It speaks of the log: a session can have sent requests before the log was cleared, or before the setting was on.
    expect(logCounts([], true)).toBe("Network log for this session, its subagents and helpers: no requests.")
    expect(logCounts([block, ...Array.from({ length: 1_999 }, () => allow)], false)).toBe(
      "Network log: 1,999 requests sent, 1 not sent of the latest 2,000.",
    )
    expect(logCounts(undefined, true)).toBe("Vector could not read the network log.")
  })

  test("the legacy card counts the review agreements it would copy", () => {
    expect(legacyText(status())).toBeUndefined()
    expect(legacyText(status({ legacy: [{ id: "anthropic", operator: "Anthropic" }] }))).toBe(
      "Your review settings list 1 zero data retention agreement. Copy them here so they also cover conversations?",
    )
    expect(
      legacyText(
        status({
          legacy: [
            { id: "anthropic", operator: "Anthropic" },
            { id: "openai", operator: "OpenAI" },
          ],
        }),
      ),
    ).toContain("list 2 zero data retention agreements.")
  })
})

describe("zero data retention in the composer", () => {
  test("a selected model that is not Ready is refused with the engine's why and fix", () => {
    expect(refusalOf(status(), false, { providerID: "vector", modelID: "free-1" })).toBe(
      "Not sent: zero data retention is on, and free models may keep or train on what they are sent. Nothing left this computer. Pick a model marked Ready.",
    )
    expect(refusalOf(status(), false, { providerID: "ollama", modelID: "llama" })).toBeUndefined()
    // A model the engine did not decide is left to the engine, which still holds the request.
    expect(refusalOf(status(), false, { providerID: "other", modelID: "x" })).toBeUndefined()
  })

  test("off, nothing is refused unless the conversation started under zero data retention", () => {
    const off = status({ enabled: false })
    expect(refusalOf(off, false, { providerID: "vector", modelID: "free-1" })).toBeUndefined()
    expect(refusalOf(off, true, { providerID: "vector", modelID: "free-1" })).toStartWith("Not sent:")
    expect(refusalOf(undefined, true, { providerID: "vector", modelID: "free-1" })).toBeUndefined()
    expect(STICKY.title).toBe("This conversation started under zero data retention and stays under it.")
  })

  test("with no model selected, Send is held and the fix depends on whether any model is Ready", () => {
    expect(refusalOf(status(), false, undefined)).toBe(
      "Not sent: zero data retention is on, and no model marked Ready is selected. Nothing left this computer. Pick a model marked Ready.",
    )
    expect(refusalOf(status({ models: [] }), false, undefined)).toBe(
      "Not sent: zero data retention is on, and no model marked Ready is selected. Nothing left this computer. No models are ready yet. Add an agreement in Settings › Zero data retention, or run a model on this computer.",
    )
    expect(refusalOf(status({ enabled: false }), false, undefined)).toBeUndefined()
    expect(refusalOf(status({ enabled: false }), true, undefined)).toStartWith("Not sent:")
  })

  test("a saved model it keeps off stays the choice, so Send is held with why; one gone for another reason does not", () => {
    // A conversation's own model that needs an agreement, or that nothing can admit, free or not.
    expect(withheld(status(), { providerID: "anthropic", modelID: "claude" })).toBe(true)
    expect(withheld(status(), { providerID: "vector", modelID: "free-1" })).toBe(true)
    // Ready, or not decided by the engine (removed from the config, or its provider is gone): not kept.
    expect(withheld(status(), { providerID: "ollama", modelID: "llama" })).toBe(false)
    expect(withheld(status(), { providerID: "archive", modelID: "gone" })).toBe(false)
    // Off, or not read yet: the ordinary "saved model unavailable" fallback applies.
    expect(withheld(status({ enabled: false }), { providerID: "anthropic", modelID: "claude" })).toBe(false)
    expect(withheld(undefined, { providerID: "anthropic", modelID: "claude" })).toBe(false)
  })

  test("Ready now offers up to three Ready models, never the selected one", () => {
    const many = status({ models: [1, 2, 3, 4].map((n) => ready("ollama", `m${n}`)) })
    expect(readyNow(many).map((model) => model.modelID)).toEqual(["m1", "m2", "m3"])
    expect(readyNow(many, { providerID: "ollama", modelID: "m1" }).map((model) => model.modelID)).toEqual([
      "m2",
      "m3",
      "m4",
    ])
    expect(readyNow(undefined)).toEqual([])
  })
})

describe("the model picker's Not zero data retention group", () => {
  test("holds every model not Ready while on, with its reason, and the free rows carry the data policy verbatim", () => {
    const rows = pickerRows(status())
    expect(pickerGroupLabel(rows.length)).toBe("Not zero data retention (2)")
    expect(rows.map((row) => [row.key, row.short, row.agreement])).toEqual([
      ["vector/free-1", "Free model", false],
      ["anthropic/claude", "Needs your agreement", true],
    ])
    expect(rows[0]!.caption).toBe(FREE_MODELS_DATA_POLICY)
    expect(rows[1]!.caption).toBeUndefined()
    expect(pickerRows(status({ enabled: false }))).toEqual([])
    expect(pickerRows(undefined)).toEqual([])
    expect(pickerRows(status({ models: [lan] }))[0]).toMatchObject({ agreement: true, host: "192.168.1.50" })
    expect(rows[1]!.host).toBeUndefined()
  })

  test("a chat that started under it keeps the group once it is off, as the engine decided each model", () => {
    const off = status({ enabled: false })
    expect(pickerRows(off, true)).toEqual(pickerRows(status()))
    expect(pickerRows(off, false)).toEqual([])
    expect(pickerRows(undefined, true)).toEqual([])
  })
})

describe("a refusal code this app does not know, from a newer engine", () => {
  // As it comes over the wire: the types only list the codes this app was built with.
  const newer = (refusal: string): ZdrModel =>
    JSON.parse(JSON.stringify({ providerID: "acme", modelID: "one", name: "One", status: "not-available", refusal }))

  test("the model stays refused, in plain words", () => {
    expect(pickerRows(status({ models: [newer("new-code")] }))).toEqual([
      { key: "acme/one", providerID: "acme", modelID: "one", name: "One", short: "Not available", agreement: false },
    ])
    expect(providerRows(status({ models: [newer("new-code")] }), (id) => id)).toMatchObject([
      { id: "acme", tag: "not-available", agreement: false },
    ])
    expect(refusalOf(status({ models: [newer("new-code")] }), false, { providerID: "acme", modelID: "one" })).toBe(
      "Not sent: zero data retention is on, and Vector can't confirm this model keeps nothing. Nothing left this computer. Pick a model marked Ready.",
    )
  })

  test("a code named like an object's own method is no known code either", () => {
    expect(pickerRows(status({ models: [newer("toString")] }))[0]?.short).toBe("Not available")
  })
})

describe("the agreement dialog", () => {
  test("says what to check for each provider and pre-fills who processes the data", () => {
    const anthropic = agreementForm("anthropic", "Anthropic")
    expect(anthropic.title).toBe("Add your agreement with Anthropic")
    expect(anthropic.check).toBe(
      "Anthropic has signed a zero data retention addendum for the organization this API key belongs to.",
    )
    expect(anthropic.body).toBe(
      "Only add this if Anthropic has confirmed zero data retention for your account. Vector can't check this for you; you're telling Vector it's true.",
    )
    expect(anthropic.project).toBeUndefined()
    expect(anthropic.extendedCache).toBe(false)
    expect(agreementForm("openai", "OpenAI").extendedCache).toBe(true)
    expect(agreementForm("google-vertex", "Vertex")).toMatchObject({
      operator: "Google Cloud",
      project: { label: "Google Cloud project ID", required: true },
    })
    expect(agreementForm("azure", "Azure").project).toEqual({ label: "Azure resource name", required: true })
    expect(agreementForm("amazon-bedrock", "Bedrock").project).toEqual({
      label: "AWS account ID (recorded, not checked on each request)",
      required: false,
    })
    expect(agreementForm("mistral", "Mistral").check).toBe(
      "Mistral has confirmed in writing that it doesn't keep prompts or outputs from this account.",
    )
  })

  test("for a server on your network, names its host and asks who runs it", () => {
    const form = agreementForm("ollama", "Ollama", "192.168.1.50")
    expect(form).toMatchObject({ title: "Add the server 192.168.1.50", operator: "", extendedCache: false })
    expect(form.project).toBeUndefined()
    const today = new Date(2026, 11, 4, 0, 30)
    expect(agreementEntry("192.168.1.50", form, { operator: "", project: "", extendedCache: false }, today)).toEqual({
      problem: "Say who processes the data.",
    })
    // Dated the day it is where the user is, not in UTC.
    expect(agreementEntry("192.168.1.50", form, { operator: "Me", project: "", extendedCache: false }, today)).toEqual({
      entry: { id: "192.168.1.50", operator: "Me", attestedAt: "2026-12-04" },
    })
  })

  test("records today's date, and asks for the project where the provider needs one", () => {
    const today = new Date(2026, 11, 4, 10)
    const vertex = agreementForm("google-vertex", "Vertex")
    expect(
      agreementEntry("google-vertex", vertex, { operator: "Google Cloud", project: " ", extendedCache: false }, today),
    ).toEqual({
      problem: "Enter the Google Cloud project ID.",
    })
    expect(
      agreementEntry(
        "google-vertex",
        vertex,
        { operator: "Google Cloud", project: "acme-prod", extendedCache: true },
        today,
      ),
    ).toEqual({
      entry: { id: "google-vertex", operator: "Google Cloud", project: "acme-prod", attestedAt: "2026-12-04" },
    })
    const openai = agreementForm("openai", "OpenAI")
    expect(agreementEntry("openai", openai, { operator: "OpenAI", project: "", extendedCache: true }, today)).toEqual({
      entry: { id: "openai", operator: "OpenAI", extendedCache: true, attestedAt: "2026-12-04" },
    })
    expect(agreementEntry("openai", openai, { operator: " ", project: "", extendedCache: false }, today)).toEqual({
      problem: "Say who processes the data.",
    })
  })
})
