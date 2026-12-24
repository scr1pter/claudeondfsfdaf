// The /workflow form's state (saved-workflow.ts), as both designs' dialogs run it, without a page.
// Run: bun test --conditions=browser --preload ./happydom.ts test-browser/saved-workflow.test.ts
import { afterEach, expect, mock, test } from "bun:test"
import { createRoot } from "solid-js"
import type { WorkflowClient } from "@/features/background-tasks/workflow-model"

mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => ({ close: () => {} }) }))
const { createSavedWorkflow } = await import("@/features/background-tasks/saved-workflow")

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((dispose) => dispose()))

const settled = () => new Promise((resolve) => setTimeout(resolve, 5))
const saved = (name: string) => ({ name, title: name, inputs: [{ name: "topic" }] })

/** The form over an engine that answers each check when told to. */
async function form() {
  const checks: { name: string; answer: (value: unknown) => void; fail: (error: Error) => void }[] = []
  const client = {
    zdr: { get: async () => ({ response: { ok: true }, data: { enabled: false, models: [], held: [] } }) },
    experimental: {
      workflow: {
        saved: async () => ({ data: { workflows: [saved("one"), saved("two")] } }),
        validate: (input: { workflowValidateInput: { name: string } }) =>
          new Promise((answer, fail) =>
            checks.push({ name: input.workflowValidateInput.name, answer: (data) => answer({ data }), fail }),
          ),
        start: async () => ({ data: { runID: "run", title: "Run" } }),
      },
    },
  } as unknown as WorkflowClient
  const state = createRoot((dispose) => {
    cleanups.push(dispose)
    return createSavedWorkflow(
      { client, sessionID: "ses", busy: () => false, settle: async () => true, compose: () => {} },
      { started: () => {}, composed: () => {} },
    )
  })
  await settled()
  return { state, checks, item: (name: string) => state.list()!.find((entry) => entry.name === name)! }
}
const plan = (name: string) => ({ ok: true, plan: { name }, issues: [], warnings: [] })

test("a checked plan is shown only for the workflow and the values it was asked for", async () => {
  const { state, checks, item } = await form()
  state.pick(item("one"))
  void state.check()
  state.back()
  state.pick(item("two"))
  checks[0]!.answer(plan("one"))
  await settled()
  expect(state.state.plan).toBeUndefined()

  void state.check()
  expect(checks.map((entry) => entry.name)).toEqual(["one", "two"])
  state.change("topic", "Whales")
  checks[1]!.answer(plan("two"))
  await settled()
  expect(state.state.plan).toBeUndefined()

  void state.check()
  await settled()
  checks[2]!.answer(plan("two"))
  await settled()
  expect(state.state.plan).toMatchObject({ name: "two" })
  expect(state.state.checking).toBe(false)
})

test("a check that failed for one workflow says nothing under another, whose own check goes on", async () => {
  const { state, checks, item } = await form()
  state.pick(item("one"))
  void state.check()
  state.back()
  state.pick(item("two"))
  void state.check()
  checks[0]!.fail(new Error("Gone"))
  await settled()
  expect(state.state.error).toBeUndefined()
  expect(state.state.checking).toBe(true)
  checks[1]!.answer(plan("two"))
  await settled()
  expect(state.state.plan).toMatchObject({ name: "two" })
})

test("what was typed for a workflow stays its own until it runs, also once the form was closed", async () => {
  const { state, checks, item } = await form()
  state.pick(item("one"))
  state.change("topic", "Whales")
  state.back()
  state.pick(item("two"))
  state.change("topic", "Owls")

  const later = await form()
  later.state.pick(later.item("one"))
  expect(later.state.values.topic).toBe("Whales")
  void state.check()
  checks[0]!.answer(plan("two"))
  await settled()
  await state.run()
  later.state.back()
  later.state.pick(later.item("two"))
  expect(later.state.values.topic).toBeUndefined()
  later.state.back()
  later.state.pick(later.item("one"))
  expect(later.state.values.topic).toBe("Whales")
})
