import { describe, expect, test } from "bun:test"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
import { askAssistant, ZDR_REFUSAL } from "./help-assistant"

const status = (enabled: boolean): ZdrStatus => ({
  enabled,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
  models: [],
  log: { directory: "/home/someone/.local/share/vector/local", retain_days: 30 },
})

describe("help assistant", () => {
  test("sends nothing while zero data retention is on", async () => {
    // No window.api and no server here: a request would fail with a different error.
    expect(await askAssistant([{ role: "user", content: "secret code" }], "context", status(true))).toEqual({
      error: ZDR_REFUSAL,
    })
  })
})
