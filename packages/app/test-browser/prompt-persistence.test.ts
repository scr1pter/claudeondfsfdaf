import { beforeEach, describe, expect, mock, test } from "bun:test"
import type { AsyncStorage } from "@solid-primitives/storage"
import { base64Encode } from "@vectordevai/core/util/encode"
import { createEffect, createRoot, createSignal, on } from "solid-js"
import type { Platform } from "@/context/platform"
import type { Prompt as Parts } from "@/context/prompt"
import type { Tab } from "@/context/tabs"
import { ServerScope } from "@/utils/server-scope"
// The desktop's own: it keeps the main window and its chat card on the same draft.
import { createStoreSync } from "../../desktop/src/renderer/surface"

let Prompt: typeof import("@/context/prompt")
let ServerConnection: typeof import("@/context/server").ServerConnection
let platform: Pick<Platform, "platform" | "storage" | "syncStore">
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

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  mock.module("@solidjs/router", () => ({
    useBeforeLeave: () => undefined,
    useIsRouting: () => () => false,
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
    usePlatform: () => platform,
  }))

  Prompt = await import("@/context/prompt")
  ServerConnection = (await import("@/context/server")).ServerConnection
}

beforeEach(() => (platform = { platform: "desktop", storage: () => storage }))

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

  test("what is written, attached or sent in the other copy of the app is a new prompt here", async () => {
    const ends: EventTarget[] = []
    const copy = (surface: boolean) => {
      const end = new EventTarget()
      ends.push(end)
      const channel = Object.assign(end, {
        postMessage: (data: unknown) =>
          ends
            .filter((other) => other !== end)
            .forEach((other) => queueMicrotask(() => other.dispatchEvent(new MessageEvent("message", { data })))),
      })
      platform = {
        platform: "desktop",
        storage: () => ({ ...storage, getItem: async () => null }),
        syncStore: createStoreSync(surface, channel as unknown as BroadcastChannel),
      }
      return Prompt.createPromptSession(ServerScope.local, { dir: "ZGly", id: "ses_1" })
    }
    const text = (content: string) => ({ type: "text" as const, content, start: 0, end: content.length })
    const pill = { type: "file" as const, path: "src/a.ts", content: "@src/a.ts", start: 0, end: 9 }
    const picture = { type: "image" as const, id: "one", filename: "a.png", mime: "image/png", dataUrl: "data:," }
    const plain = (prompt: Parts) => prompt.map((part) => ({ ...part }))
    const drawn: Parts[] = []

    await createRoot(async (dispose) => {
      const main = copy(false)
      const card = copy(true)
      await Promise.all([main.ready.promise, card.ready.promise])
      // As the message box does.
      createEffect(
        on(
          () => main.current(),
          (prompt) => drawn.push(plain(prompt)),
        ),
      )
      await Promise.resolve()

      card.set([text("fix the login page")], 18)
      await Promise.resolve()
      expect(drawn.at(-1)).toMatchObject([{ content: "fix the login page" }])
      expect(main.cursor()).toBe(18)

      // A message on its way keeps its words.
      const sent = main.current()
      card.set([text("fix the login page and "), pill, picture], 32)
      await Promise.resolve()
      expect(drawn.at(-1)).toMatchObject([
        { content: "fix the login page and " },
        { path: "src/a.ts" },
        { type: "image", id: "one" },
      ])
      expect(plain(sent)).toMatchObject([{ content: "fix the login page" }])

      card.set([text("fix the login page and "), pill], 32)
      await Promise.resolve()
      expect(drawn.at(-1)).toHaveLength(2)

      card.reset()
      await Promise.resolve()
      expect(drawn.at(-1)).toMatchObject([{ type: "text", content: "" }])

      // One change is one new prompt, and what this copy writes does not come back to it.
      expect(drawn).toHaveLength(5)
      main.set([text("a")], 1)
      await Promise.resolve()
      expect(drawn).toHaveLength(6)
      expect(plain(card.current())).toMatchObject([{ content: "a" }])
      dispose()
    })
  })
})
