import { describe, expect, test } from "bun:test"
import { resolveTemplate } from "@solid-primitives/i18n"
import { dict } from "@/i18n/en"
import { automationModel, chatHeld } from "./automation-model"

const provider = (
  id: string,
  npm: string,
  models: Record<string, { name: string; codium?: { locked: { plan: string; name: string } } }>,
  source = "api",
) => ({
  id,
  name: `The ${id}`,
  source,
  options: {},
  models: Object.fromEntries(
    Object.entries(models).map(([key, model]) => [key, { ...model, api: { npm, url: "https://example.test/v1" } }]),
  ),
})

const providers = [
  provider("anthropic", "@ai-sdk/anthropic", { opus: { name: "Opus (latest)" } }),
  provider("google", "@ai-sdk/google", { gemini: { name: "Gemini" } }),
  provider("openai", "@ai-sdk/openai", { gpt: { name: "GPT" } }, "custom"),
  provider("vector-plan", "@ai-sdk/openai-compatible", {
    max: { name: "Max", codium: { locked: { plan: "pro", name: "Pro" } } },
  }),
]
const opus = { providerID: "anthropic", modelID: "opus" }
const gemini = { providerID: "google", modelID: "gemini" }
const gpt = { providerID: "openai", modelID: "gpt" }

describe("the model an automation runs on", () => {
  test("is the one used last", () => {
    expect(automationModel([opus, gemini], providers)).toEqual({ model: opus, name: "Opus", held: undefined })
  })

  test("is the next one its engine can run, and the one used last is named with why", () => {
    expect(automationModel([gemini, gpt, opus], providers)).toEqual({
      model: opus,
      name: "Opus",
      held: { id: "google", name: "The google", reason: "api", some: undefined, model: "Gemini" },
    })
  })

  test("is none when no model used before can run there", () => {
    expect(automationModel([gpt, gemini], providers)).toEqual({
      model: undefined,
      name: undefined,
      held: { id: "openai", name: "The openai", reason: "signIn", some: undefined, model: "GPT" },
    })
  })

  test("is none, with nothing to name, before a model was used or once its provider or plan is gone", () => {
    const none = { model: undefined, name: undefined, held: undefined }
    expect(automationModel([], providers)).toEqual(none)
    expect(automationModel([{ providerID: "vector-plan", modelID: "max" }], providers)).toEqual(none)
    expect(automationModel([{ providerID: "gone", modelID: "one" }], providers)).toEqual(none)
  })
})

describe("a session that every run continues", () => {
  const words = (model?: { providerID: string; id: string }) =>
    chatHeld({ title: "Fix the tray", model }, providers, (key, params) =>
      resolveTemplate(dict[key as keyof typeof dict], params),
    )

  test("is left alone without a model, or with one an automation can run", () => {
    expect(words()).toBeUndefined()
    expect(words({ providerID: "anthropic", id: "opus" })).toBeUndefined()
  })

  test("is named with its model and why, when no automation can run that", () => {
    expect(words({ providerID: "google", id: "gemini" })).toBe(
      "“Fix the tray” uses Gemini, which can’t run an automation. The google: Agents in a new workspace can’t use this provider yet. A normal session can. Send a message there with another model first.",
    )
    expect(words({ providerID: "vector-plan", id: "max" })).toBe(
      "“Fix the tray” uses Max, which your Codium plan does not include. Send a message there with another model first.",
    )
    expect(words({ providerID: "gone", id: "one" })).toBe(
      "“Fix the tray” uses one, which is not connected here. Connect it, or send a message there with another model first.",
    )
  })
})
