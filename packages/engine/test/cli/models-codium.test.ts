// The `vector models` line for Vector Codium, from the listing the engine provider builds (A20). Pure: no process.
import { expect, test } from "bun:test"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { ModelPlans } from "@vectordevai/core/model-plans"
import * as Codium from "../../src/cli/cmd/codium"
import { codiumLines, modelForOutput } from "../../src/cli/cmd/models"
import { fromModelPlans } from "../../src/provider/provider"

test("vector models names Codium Auto and the models a higher plan includes, never a price or credits", () => {
  const listed = fromModelPlans([
    {
      id: "deepseek/deepseek-v4.1-flash",
      name: "DeepSeek V4.1 Flash",
      contextLength: 131_072,
      maxOutputTokens: 8_192,
      lab: "deepseek",
      role: "default",
      weight: 1,
    },
    {
      id: ModelPlans.AUTO_ID,
      name: "Codium Auto",
      contextLength: 131_072,
      maxOutputTokens: 8_192,
      auto: { floor: "openai/gpt-6-luna", default: "deepseek/deepseek-v4.1-flash", ceiling: "openai/gpt-6-sol" },
    },
    {
      id: "openai/gpt-6-luna",
      name: "GPT-6 Luna",
      contextLength: 262_144,
      maxOutputTokens: 8_192,
      lab: "openai",
      role: "floor",
    },
    {
      id: "deepseek/deepseek-v4.1-flash:long",
      name: "DeepSeek Long",
      contextLength: 524_288,
      maxOutputTokens: 8_192,
      manualOnly: true,
    },
    {
      id: "anthropic/claude-sonnet-5.5",
      name: "Claude Sonnet 5.5",
      contextLength: 200_000,
      maxOutputTokens: 16_384,
      locked: { plan: "vector-100", name: "Max" },
    },
    {
      id: "anthropic/claude-opus-5.5",
      name: "Claude Opus 5.5",
      contextLength: 200_000,
      maxOutputTokens: 32_768,
      locked: { plan: "vector-200", name: "Ultra" },
    },
  ])
  const lines = codiumLines(Object.values(listed.models))
  // Included: DeepSeek, Luna and the manual-only lane; Auto and the locked models are named on their own lines.
  expect(lines).toEqual([
    'Vector Codium: 3 models included in your plan (vector-plan/…). Run "vector codium" for your plan and usage.',
    "  Codium Auto picks a model for each message (vector-plan/vector/codium-auto)",
    "  Locked: Claude Sonnet 5.5 (Max), Claude Opus 5.5 (Ultra). Change plan to use them: https://vectordev.ai/account",
  ])
  expect(lines.join("\n")).not.toMatch(/credit|\$|weight|price/i)
  // A plan without Auto or locked models gets the count alone.
  expect(codiumLines([{ id: "deepseek/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" }])).toEqual([
    'Vector Codium: 1 model included in your plan (vector-plan/…). Run "vector codium" for your plan and usage.',
  ])
})
test("verbose Codium model JSON marks billing instead of advertising zero prices", () => {
  const model = { id: "test", cost: { input: 0, output: 0, cache: { read: 0, write: 0 } }, limit: { context: 100000 } }
  expect(modelForOutput("vector-plan", model)).toEqual({ id: "test", billing: "codium", limit: { context: 100000 } })
  expect(modelForOutput("own-provider", model)).toBe(model)
  expect(model).toHaveProperty("cost")
})

test("vector codium names the roadmap vote only when the signed-in plan includes the listed vote", () => {
  // website-cli-codium-polish: the line follows the desktop's Roadmap vote tab (WP A34). The status is a fake, decoded
  // the way fetchStatus decodes vectordev.ai's answer.
  const remote = {
    enabled: true,
    access: true,
    plan: { id: "vector-100", name: "Max", renewsAt: 1_790_000_000_000, cancelAtPeriodEnd: false },
    purchased: { bought: false },
    empty: false,
    low: false,
  }
  const status = (body: Record<string, unknown>) => ModelPlanStatus.fromRemote(remote, { ...remote, ...body })
  const voting = status({ listed: ["vote"], entitlements: { vote: true, nominate: false } })
  expect(Codium.codiumVoteLine(voting)).toBe(
    "Your plan includes the roadmap vote: open Settings › Roadmap vote in Vector.",
  )
  // Not listed, not included, or listed without the plan's answer: no line.
  for (const body of [
    {},
    { listed: ["vote"], entitlements: { vote: false } },
    { listed: [], entitlements: { vote: true } },
    { listed: ["vote"] },
  ])
    expect(Codium.codiumVoteLine(status(body))).toBeUndefined()
  // Signed out, a status that could not be read, or no plan: no line either.
  const signedOut = {
    signedIn: false,
    enabled: true,
    access: false,
    purchased: { bought: false },
    empty: false,
    low: false,
  }
  expect(Codium.codiumVoteLine(signedOut)).toBeUndefined()
  expect(Codium.codiumVoteLine({ ...voting, error: "Vector could not load your Codium usage." })).toBeUndefined()
  expect(Codium.codiumVoteLine({ ...voting, plan: undefined })).toBeUndefined()
  expect(Codium.codiumVoteLine(voting)).not.toMatch(/\d|credit|\$|token/i)
})
