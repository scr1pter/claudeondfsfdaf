import { afterEach, expect, test } from "bun:test"
import { askHelp, conversation } from "./conversation"

const window: { api?: unknown } = globalThis.window as never
const api = window.api
afterEach(() => {
  window.api = api
})

test("an outage is said as the desktop says it, without the email address", async () => {
  window.api = {
    askHelpAssistant: async () => ({
      error: "The help service is not answering. Email someone@example.com and we'll answer directly.",
    }),
  }
  await askHelp({ question: "Where are the keys?", context: "", hold: async () => undefined, noAnswer: "Nothing." })
  expect(conversation.error).toBe("The help service is not answering.")
})
