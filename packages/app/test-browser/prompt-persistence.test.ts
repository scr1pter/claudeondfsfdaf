import { beforeAll, describe, expect, mock, test } from "bun:test"
import type { AsyncStorage } from "@solid-primitives/storage"
import { base64Encode } from "@vectordevai/core/util/encode"
import { createEffect, createRoot, createSignal } from "solid-js"
import type { Tab } from "@/context/tabs"
import { ServerScope } from "@/utils/server-scope"

let Prompt: typeof import("@/context/prompt")
let ServerConnection: typeof import("@/context/server").ServerConnection
let read: ((value: string | null) => void) | undefined
const saved: string[] = []
// The route's server, as the address names it, and what stands around a message box.
const [serverKey, setServerKey] = createSignal<string>()
const around: Record<string, unknown> = {}

const storage: AsyncStorage = {
  getItem: () => new Promise((resolve) => (read = resolve)),
  setItem: async (_key, value) => void saved.push(value),
  removeItem: async () => undefined,
  clear: async () => undefined,
  key: async () => null,
  getLength: async () => 0,
  length: Promise.resolve(0),
}

beforeAll(async () => {
  mock.module("@solidjs/router", () => ({
    useParams: () => ({
      get serverKey() {
        return serverKey()
      },
    }),
    useSearchParams: () => [{}],
    useLocation: () => ({ pathname: "", query: {} }),
    useNavigate: () => () => undefined,
  }))
  mock.module("@vectordevai/ui/context", () => ({
    createSimpleContext: (input: { name: string; init: (props: object) => unknown }) => ({
      use: () => around[input.name],
      provider: input.init,
    }),
  }))
  mock.module("@/context/platform", () => ({
    usePlatform: () => ({ platform: "desktop", storage: () => storage }),
  }))

  Prompt = await import("@/context/prompt")
  ServerConnection = (await import("@/context/server")).ServerConnection
})

describe("prompt persistence", () => {
  test("waits for an async draft to hydrate before reporting ready", async () => {
    await new Promise<void>((resolve, reject) => {
      createRoot((dispose) => {
        const session = Prompt.createPromptSession(ServerScope.local, { draftID: "draft-async" })
        const ready = Prompt.createPromptReady(() => session)

        expect(ready()).toBe(false)
        expect(session.current()[0]).toMatchObject({ type: "text", content: "" })

        read?.(
          JSON.stringify({
            prompt: [{ type: "text", content: "persisted draft", start: 0, end: 15 }],
            cursor: 15,
            context: { items: [] },
          }),
        )

        createEffect(() => {
          if (!ready()) return
          try {
            expect(session.current()[0]).toMatchObject({ type: "text", content: "persisted draft" })
            dispose()
            resolve()
          } catch (error) {
            dispose()
            reject(error)
          }
        })
      })
    })
  })

  test("one change of the prompt is saved once, the caret with it", () => {
    createRoot((dispose) => {
      const session = Prompt.createPromptSession(ServerScope.local, { draftID: "draft-saved" })
      saved.length = 0
      session.set([{ type: "text", content: "ab", start: 0, end: 2 }], 1)
      expect(saved.map((value) => JSON.parse(value))).toMatchObject([{ prompt: [{ content: "ab" }], cursor: 1 }])
      session.set([{ type: "text", content: "abc", start: 0, end: 3 }])
      expect(JSON.parse(saved[1]!)).toMatchObject({ prompt: [{ content: "abc" }], cursor: 1 })
      session.reset()
      expect(saved.slice(2).map((value) => JSON.parse(value))).toMatchObject([
        { prompt: [{ type: "text", content: "" }], cursor: 0 },
      ])
      dispose()
    })
  })

  test("a comment on a plan step stays when the history replaces the comments on lines", () => {
    createRoot((dispose) => {
      const { context } = Prompt.createPromptState()
      const line = { type: "file" as const, path: "a.ts", comment: "Rename this", commentID: "one" }
      context.add({
        type: "file",
        path: "Plan · Step 3",
        comment: "Keep the old name",
        commentID: "plan-3",
        plan: { step: "3", number: 3, title: "Rename the field" },
      })
      context.add(line)
      // Through the sent messages and back to the draft.
      context.replaceComments([])
      expect(context.items().map((item) => item.path)).toEqual(["Plan · Step 3"])
      context.replaceComments([line])
      expect(context.items().map((item) => item.path)).toEqual(["Plan · Step 3", "a.ts"])
      dispose()
    })
  })

  test("a page that was left still finds the box of a session on its own server", () => {
    const asked: Tab[] = []
    around.SDK = () => ({ directory: "/repo" })
    around.ServerSDK = () => ({ scope: ServerScope.local, server: { type: "http", http: { url: "http://one" } } })
    around.Settings = { general: { newLayoutDesigns: () => true } }
    around.Tabs = {
      store: [{ type: "draft", draftID: "draft-1", server: "http://one", directory: "/repo" }],
      state: (tab: Tab, _name: string, init: () => unknown) => {
        asked.push(tab)
        return init()
      },
    }
    const page = createRoot((dispose) => {
      const prompt = Prompt.PromptProvider({}) as unknown as ReturnType<typeof Prompt.usePrompt>
      return { prompt, dispose }
    })
    // The draft's session is made while the person opens a session of another server.
    page.dispose()
    setServerKey(base64Encode("http://two"))
    page.prompt.capture({ dir: base64Encode("/repo"), id: "session-1" })
    expect(asked.at(-1)).toEqual({
      type: "session",
      server: ServerConnection.Key.make("http://one"),
      sessionId: "session-1",
    })
  })
})
