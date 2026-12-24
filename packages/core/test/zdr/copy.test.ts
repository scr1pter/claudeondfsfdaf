import { describe, expect, test } from "bun:test"
import { ROUTE_REFUSALS } from "@vectordevai/core/review/privacy"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"

// The words every zero data retention refusal is shown with: the server's 400, the transport's error, the composer's
// banner and the model picker's rows. The Record type forces copy for every refusal; these check it reads right.

const FULL = {
  provider: "Anthropic",
  detail: "GOOGLE_VERTEX_PROJECT isn't set",
  actual: "acme-dev",
  attested: "acme-prod",
}
const CONTEXTS = [undefined, {}, FULL, { provider: " ", detail: "", actual: "\n", attested: "\t" }]

describe("ZdrCopy", () => {
  test("every refusal has a why, a fix and a short label", () => {
    expect(Object.keys(ZdrCopy.COPY).sort()).toEqual([...ROUTE_REFUSALS].sort())
    for (const refusal of ROUTE_REFUSALS) {
      const copy = ZdrCopy.COPY[refusal]
      // `why` follows "and", so it reads on from there and ends a sentence; `fix` is a sentence of its own.
      expect(copy.why).toMatch(/^[a-z{]|^(?:Vector|OpenAI|Anthropic|Google) /)
      expect(copy.why).toEndWith(".")
      expect(copy.fix).toMatch(/^[A-Z]/)
      expect(copy.fix).toEndWith(".")
      expect(copy.short).toMatch(/^[A-Z0-9]/)
      expect(copy.short).not.toEndWith(".")
      expect(copy.short.length).toBeLessThanOrEqual(28)
      expect(ZdrCopy.short(refusal)).toBe(copy.short)
    }
  })

  test("no placeholder is left after rendering, with or without context", () => {
    for (const refusal of ROUTE_REFUSALS)
      for (const context of CONTEXTS) {
        const message = ZdrCopy.message(refusal, context)
        expect(message).toStartWith("Not sent: zero data retention is on, and ")
        expect(message).toContain(" Nothing left this computer. ")
        expect(message).toEndWith(` ${ZdrCopy.COPY[refusal].fix}`)
        expect(message).not.toMatch(/[{}]/)
        // Plain words only: no config keys in code spans, no doubled or stray spaces, one line.
        expect(message).not.toContain("`")
        expect(message).not.toMatch(/\s{2}|\s[.,)]|\(\s|\n/)
      }
  })

  test("says what the settings tab and the composer say", () => {
    expect(ZdrCopy.message("unattested-provider", { provider: "Anthropic" })).toBe(
      "Not sent: zero data retention is on, and Vector has no record that your agreement with Anthropic covers zero data retention. Nothing left this computer. Add it in Settings › Zero data retention, or pick a model marked Ready.",
    )
    expect(ZdrCopy.message("free-model")).toBe(
      "Not sent: zero data retention is on, and free models may keep or train on what they are sent. Nothing left this computer. Pick a model marked Ready.",
    )
    expect(ZdrCopy.message("codium-unaccepted")).toBe(
      "Not sent: zero data retention is on, and Vector Codium isn't a zero data retention route yet. Nothing left this computer. Pick a model marked Ready.",
    )
    expect(ZdrCopy.message("gateway", { provider: "Vercel AI Gateway" })).toBe(
      "Not sent: zero data retention is on, and Vercel AI Gateway is a gateway that passes your request to another company Vector can't see. Nothing left this computer. Use the provider directly and add your agreement with it.",
    )
    expect(ZdrCopy.message("subscription-sign-in", { provider: "GitHub Copilot" })).toBe(
      "Not sent: zero data retention is on, and GitHub Copilot is signed in with a subscription, and subscriptions don't offer zero data retention. Nothing left this computer. Use an API key covered by a zero data retention agreement.",
    )
    expect(ZdrCopy.message("forwarding-provider")).toBe(
      "Not sent: zero data retention is on, and this provider sends requests through its own code, so Vector can't see where they go. Nothing left this computer. Pick a model marked Ready.",
    )
    expect(ZdrCopy.message("destination-unresolved", { provider: "Google Vertex AI", detail: FULL.detail })).toBe(
      "Not sent: zero data retention is on, and Vector can't tell which server Google Vertex AI would send this to (GOOGLE_VERTEX_PROJECT isn't set). Nothing left this computer. Set it, then try again.",
    )
    expect(ZdrCopy.message("unchecked-request", { provider: "Venice" })).toBe(
      "Not sent: zero data retention is on, and Vector can't check this kind of request to Venice yet. Nothing left this computer. Pick a model marked Ready.",
    )
    expect(ZdrCopy.message("account-unpinned", { provider: "Google Vertex AI" })).toBe(
      "Not sent: zero data retention is on, and your agreement with Google Vertex AI names no project, so Vector can't check the request goes to the covered one. Nothing left this computer. Add the project in Settings › Zero data retention.",
    )
    expect(ZdrCopy.message("account-mismatch", FULL)).toBe(
      "Not sent: zero data retention is on, and this request goes to acme-dev, but your agreement covers acme-prod. Nothing left this computer. Fix the project in your provider settings or in Settings › Zero data retention.",
    )
    expect(ZdrCopy.message("web-access-off")).toBe(
      "Not sent: zero data retention is on, and this request asks the provider to search or fetch the web, and web access is off. Nothing left this computer. Turn on “Let the agent use the web” in Settings › Zero data retention, or ask without it.",
    )
    expect(ZdrCopy.message("attestation-unverified")).toBe(
      "Not sent: zero data retention is on, and your agreement asks Vector to check the account itself, and Vector can't check accounts yet. Nothing left this computer. Remove the account check from that agreement.",
    )
  })

  test("reads without its context", () => {
    expect(ZdrCopy.message("unattested-provider")).toContain("your agreement with this provider covers")
    expect(ZdrCopy.message("gateway")).toContain("and this provider is a gateway")
    expect(ZdrCopy.message("destination-unresolved")).toContain(
      "Vector can't tell which server this provider would send this to (a setting it needs isn't set).",
    )
    expect(ZdrCopy.message("account-mismatch")).toContain(
      "this request goes to another project, but your agreement covers a different one.",
    )
  })

  test("fills each placeholder once, on one line, from the context it is given", () => {
    // A provider name comes from configuration: it is shown as written, never read as another placeholder.
    const odd = ZdrCopy.message("destination-unresolved", { provider: "acme {detail}", detail: "x" })
    expect(odd).toContain("server acme {detail} would send this to (x).")
    // Blank text reads as absent, and a value is one line with single spaces.
    expect(ZdrCopy.message("gateway", { provider: "  " })).toBe(ZdrCopy.message("gateway"))
    expect(ZdrCopy.message("gateway", { provider: " Acme\n\tRouter\u0000 " })).toContain("and Acme Router is a gateway")
  })

  test("labels picker rows in a word or two", () => {
    expect(ZdrCopy.short("free-model")).toBe("Free model")
    expect(ZdrCopy.short("unattested-provider")).toBe("Needs your agreement")
    expect(ZdrCopy.short("unattested-network-server")).toBe("Needs your agreement")
    expect(ZdrCopy.short("gateway")).toBe("Gateway")
    expect(ZdrCopy.short("subscription-sign-in")).toBe("Subscription sign-in")
    expect(ZdrCopy.short("codium-unaccepted")).toBe("Vector Codium")
  })

  test("a remote MCP server is off while it is on, and in a conversation that started under it", () => {
    expect(ZdrCopy.remoteMcp("docs")).toBe(
      "Remote MCP server docs is off: zero data retention is on and web access is off. Turn on “Let the agent use the web” in Settings › Zero data retention.",
    )
    expect(ZdrCopy.remoteMcp("docs", "started")).toBe(
      "Remote MCP server docs is off in this conversation: it started under zero data retention and web access is off. Turn on “Let the agent use the web” in Settings › Zero data retention.",
    )
  })

  test("a service no agreement covers says what is off, why, and what to use instead", () => {
    expect(ZdrCopy.outside("help-assistant", "on")).toBe(
      "The help assistant is off while zero data retention is on, because it sends your question to vectordev.ai. The Vector docs answer most questions without it.",
    )
    expect(ZdrCopy.outside("bug-report", "on")).toBe(
      "Sending a bug report is off while zero data retention is on, because it sends what you write to vectordev.ai.",
    )
    expect(ZdrCopy.outside("cloud-computer", "started")).toBe(
      "Running on your cloud computer is off in this conversation, because it started under zero data retention and it sends your prompt to vectordev.ai.",
    )
    expect(ZdrCopy.outside("dictation", "started")).toBe(
      "Dictation is off in this conversation, because it started under zero data retention and your browser may send what you say to its maker's speech service. The desktop app writes it out on your computer.",
    )
    expect(ZdrCopy.outside("cloud-computer", "unknown")).toBe(
      "Vector can't tell whether zero data retention is on. Running on your cloud computer stays off until it can, because it sends your prompt to vectordev.ai.",
    )
  })
})
