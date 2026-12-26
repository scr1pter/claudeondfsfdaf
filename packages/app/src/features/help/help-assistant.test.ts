import { afterEach, describe, expect, test } from "bun:test"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { askAssistant } from "./help-assistant"

const question = [{ role: "user" as const, content: "secret code" }]
const window: { api?: unknown } = globalThis.window as never
const api = window.api

afterEach(() => {
  window.api = api
})

/** Stands in for the desktop's bridge to the help service, and keeps what is sent through it. */
function service() {
  const sent: unknown[] = []
  window.api = {
    askHelpAssistant: async (input: unknown) => {
      sent.push(input)
      return { reply: "Open Settings, then Models." }
    },
  }
  return sent
}

describe("help assistant", () => {
  test("sends nothing while zero data retention is on, or while nothing says it is off", async () => {
    const sent = service()
    expect(await askAssistant(question, "context", async () => "on")).toEqual({
      error: ZdrCopy.outside("help-assistant", "on"),
      held: true,
    })
    expect(await askAssistant(question, "context", async () => "unknown")).toEqual({
      error: ZdrCopy.outside("help-assistant", "unknown"),
      held: true,
    })
    expect(sent).toEqual([])
  })

  test("waits for the engine's answer, then sends once it says off", async () => {
    const sent = service()
    const answer = Promise.withResolvers<undefined>()
    const asked = askAssistant(question, "context", () => answer.promise)
    await Bun.sleep(20)
    expect(sent).toEqual([])
    answer.resolve(undefined)
    expect(await asked).toEqual({ reply: "Open Settings, then Models." })
    expect(sent).toEqual([{ messages: question, context: "context" }])
  })
})
