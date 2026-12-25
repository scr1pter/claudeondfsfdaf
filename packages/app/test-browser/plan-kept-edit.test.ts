import { afterAll, expect, mock, test } from "bun:test"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { batch, createRoot } from "solid-js"
import { createStore } from "solid-js/store"

type Written = { id: string; plan: SessionPlan.Plan }
const plan = (version: string, title: string): SessionPlan.Plan => ({
  version,
  title: "A plan",
  goal: "",
  steps: [{ id: "step", title, description: "", files: [], substeps: [] }],
})
const [state, setState] = createStore({
  message: {} as Record<string, unknown[]>,
  part: {} as Record<string, unknown[]>,
  complete: {} as Record<string, boolean>,
})
const textPart = (id: string, op: unknown) => ({
  id: `prt_${id}`,
  type: "text",
  text: "Words",
  metadata: { [SessionPlan.KEY]: op },
})
/** The messages read so far of a conversation, each version asked for and written, as one page of them arrives. */
function read(session: string, written: readonly Written[], complete: boolean, approved?: string) {
  batch(() => {
    for (const item of written) {
      setState("part", `${item.id}_user`, [textPart(`${item.id}_user`, { op: "request" })])
      setState("part", item.id, [
        {
          id: `prt_${item.id}`,
          type: "tool",
          tool: "plan_write",
          state: { status: "completed", input: {}, metadata: { plan: item.plan } },
        },
      ])
    }
    if (approved) setState("part", "msg_9", [textPart("msg_9", { op: "approve", version: approved, mode: "manual" })])
    setState("complete", session, complete)
    setState("message", session, [
      ...written.flatMap((item) => [
        { id: `${item.id}_user`, role: "user", time: { created: 1 } },
        { id: item.id, role: "assistant", time: { created: 1 } },
      ]),
      ...(approved ? [{ id: "msg_9", role: "user", time: { created: 2 } }] : []),
    ])
  })
}

const t = (key: string) => key
const context = { items: () => [], remove() {}, updateComment() {} }
mock.module("@/context/sync", () => ({
  useSync: () => () => ({
    data: { message: state.message, part: state.part, session_status: {} },
    session: {
      get: (id: string) => ({ id }),
      history: {
        more: (id: string) => !state.complete[id],
        complete: (id: string) => state.complete[id],
        loading: () => false,
        loadMore: () => Promise.resolve(),
      },
    },
  }),
}))
mock.module("@/context/server-sync", () => ({ useServerSync: () => () => ({ session: { whole: () => true } }) }))
mock.module("@/context/server-sdk", () => ({ useServerSDK: () => () => ({ scope: "local", server: "local" }) }))
mock.module("@/context/server", () => ({ ServerConnection: { key: String } }))
mock.module("@/context/global", () => ({ useGlobal: () => ({ servers: { health: {} } }) }))
mock.module("@/context/prompt", () => ({ usePrompt: () => ({ context, capture: () => ({ context }) }) }))
mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "web" }) }))
mock.module("@/context/language", () => ({ useLanguage: () => ({ t }) }))
mock.module("@/signature/frame/frame-context", () => ({ useFrameContext: () => ({ t }) }))
const { usePlan } = await import("@/signature/screens/plan/use-plan")
const { usePlanDrafts, usePlanTidy } = await import("@/signature/screens/plan/use-plan-drafts")
afterAll(() => {
  mock.restore()
})

const open = (session: string) =>
  createRoot((dispose) => {
    const view = usePlan(() => ({ id: session, directory: "/repository" }), { finished: true })
    usePlanTidy(view)
    const actions = { pending: () => false, save: async () => true, discard: async () => true }
    return { dispose, drafts: usePlanDrafts(session, view, actions as never) }
  })

/** What `from` left on disk, for a conversation this window has not opened: as after a reload. */
function reloaded(from: string, to: string) {
  for (const [key, value] of Object.entries(localStorage))
    if (key.includes(from)) localStorage.setItem(key.replace(from, to), value)
}

const first = { id: "msg_1", plan: plan("plan_1", "First") }
const second = { id: "msg_2", plan: plan("plan_2", "Theirs") }

test("an edit is kept while the version it began from may lie in messages that are not read yet", async () => {
  read("ses_before", [first], true)
  const before = open("ses_before")
  before.drafts.start()
  before.drafts.write("step", { title: "Mine" })
  read("ses_before", [first, second], true)
  expect(before.drafts.editing()?.steps[0]?.title).toBe("Mine")
  const drafts = (session: string) =>
    Object.entries(localStorage).flatMap(([key, value]) => (key.includes(session) ? [value] : []))
  expect(drafts("ses_before").join()).toContain("Mine")
  for (const name of ["ses_newest", "ses_gone", "ses_run"]) reloaded("ses_before", name)
  before.dispose()

  // The newest messages alone hold the second version.
  read("ses_newest", [second], false)
  const newest = open("ses_newest")
  expect(newest.drafts.editing()?.steps[0]?.title).toBe("Mine")
  expect(drafts("ses_newest").join()).toContain("Mine")
  expect(await newest.drafts.save()).toBe(false)
  expect(newest.drafts.newer()).toBe(true)
  // The older ones arrive, and hold it.
  read("ses_newest", [first, second], true)
  expect(newest.drafts.editing()?.steps[0]?.title).toBe("Mine")
  newest.dispose()

  // Every message is read, and none holds it.
  read("ses_gone", [second], false)
  const gone = open("ses_gone")
  expect(gone.drafts.editing()).toBeDefined()
  read("ses_gone", [second], true)
  expect(gone.drafts.editing()).toBeUndefined()
  // What is on disk goes once it is seen to be this window's own.
  await Bun.sleep(0)
  expect(drafts("ses_gone")).toEqual([])
  gone.dispose()

  // The plan runs: nothing is left to edit.
  read("ses_run", [second], false, "plan_2")
  const run = open("ses_run")
  await Bun.sleep(0)
  expect(drafts("ses_run")).toEqual([])
  run.dispose()
})
