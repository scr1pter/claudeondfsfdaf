import { beforeAll, describe, expect, mock, test } from "bun:test"
import type { AsyncStorage } from "@solid-primitives/storage"
import { createEffect, createRoot } from "solid-js"
import { ServerScope } from "@/utils/server-scope"

let Prompt: typeof import("@/context/prompt")
let read: ((value: string | null) => void) | undefined
const saved: string[] = []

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
    useParams: () => ({}),
    useSearchParams: () => [{}],
    useLocation: () => ({ pathname: "", query: {} }),
    useNavigate: () => () => undefined,
  }))
  mock.module("@vectordevai/ui/context", () => ({
    createSimpleContext: () => ({
      use: () => undefined,
      provider: () => undefined,
    }),
  }))
  mock.module("@/context/platform", () => ({
    usePlatform: () => ({ platform: "desktop", storage: () => storage }),
  }))

  Prompt = await import("@/context/prompt")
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
})
