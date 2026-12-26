import { afterEach, beforeEach, expect, mock, test } from "bun:test"
import type { SessionPlan } from "@vectordevai/schema/session-plan"
import { createRoot } from "solid-js"
import type { PlanMessage } from "@/components/prompt-input/plan-send"
import type { UsePlan } from "./use-plan"

// The plan's buttons on their own: the composer's part and the contexts are stand-ins that record what they are asked.
const session = { id: "ses_plan", directory: "/repo" }
let state: string
const notes: SessionPlan.Op[] = []
const sent: PlanMessage[] = []
const told: string[] = []
let modeTaken: Promise<boolean>
const toasts: { title?: string }[] = []
let planning: boolean
let modules: Awaited<ReturnType<typeof load>>
let close: () => void

const load = async () => ({
  actions: await import("./plan-actions"),
  send: await import("@/components/prompt-input/plan-send"),
  stop: await import("@/utils/stop-signal"),
})

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  const client = {
    session: {
      prompt: async (input: { parts: { metadata: { vector_plan: SessionPlan.Op } }[] }) => {
        notes.push(...input.parts.flatMap((part) => Object.values(part.metadata)))
      },
    },
  }
  mock.module("@/context/sdk", () => ({ useSDK: () => () => ({ client }) }))
  // The conversation as this window has it: no other window did anything to the plan.
  const conversation = {
    data: { message: {}, part: {}, session_status: {} },
    session: { sync: async () => undefined, get: () => undefined },
  }
  mock.module("@/context/sync", () => ({ useSync: () => () => conversation }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/plan-mode", () => ({
    usePlanMode: () => ({ enabled: () => planning, setEnabled: (value: boolean) => (planning = value) }),
  }))
  mock.module("@/context/permission", () => {
    const tell = (mode: string) => () => (told.push(mode), modeTaken)
    return { usePermission: () => ({ enableAutoAccept: tell("full"), disableAutoAccept: tell("manual") }) }
  })
  mock.module("@/context/platform", () => ({ usePlatform: () => ({}) }))
  const box = { context: { items: () => [], remove: () => undefined } }
  mock.module("@/context/prompt", () => ({ usePrompt: () => ({ ...box, capture: () => box }) }))
  mock.module("./use-plan-drafts", () => ({ planUnsaved: () => false, planReading: () => undefined }))
  mock.module("@/utils/toast", () => ({ showToast: (toast: { title?: string }) => void toasts.push(toast) }))
  modules = await load()
}
beforeEach(() => {
  state = "ready"
  planning = true
  modeTaken = Promise.resolve(true)
  for (const list of [notes, sent, told, toasts]) list.length = 0
})
afterEach(() => close())

/** The pane's buttons, with a composer on the page. */
const buttons = () =>
  createRoot((dispose) => {
    close = dispose
    modules.send.providePlanComposer({
      sessionID: () => session.id,
      send: async (message) => sent.push(message) > 0,
      submit: () => undefined,
      focus: () => undefined,
      stop: async () => true,
    })
    return modules.actions.usePlanActions({
      session: () => session,
      view: () => ({ state, plan: { version: "v1", steps: [] } }),
    } as unknown as UsePlan)
  })

test("Discard ends every wait of the conversation, also of a ready plan that nothing works on", async () => {
  const plan = buttons()
  const waits = modules.stop.stopSignal(session.id)
  expect(await plan.discard()).toBe(true)
  expect(waits.aborted).toBe(true)
  expect(notes).toEqual([{ op: "discard" }])
})

test("Approve sends nothing once the conversation was stopped while the engine was told the mode", async () => {
  const plan = buttons()
  const gate = Promise.withResolvers<boolean>()
  modeTaken = gate.promise
  const approving = plan.approve()
  modules.stop.stopWaits(session.id)
  gate.resolve(true)
  expect(await approving).toBe(false)
  expect(sent).toEqual([])
  expect(toasts.map((toast) => toast.title)).toEqual(["vxs.plan.sendFailed"])
  // The plan waits again, in Plan mode and with nothing accepted on its own.
  expect(told).toEqual(["manual", "manual"])
  expect(planning).toBe(true)
  expect(await plan.approve()).toBe(true)
  expect(sent.map((message) => message.op)).toEqual([{ op: "approve", version: "v1", mode: "manual" }])
})
