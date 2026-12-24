import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Session } from "@vectordevai/sdk/v2/client"

// Solid's browser builds: the server ones Bun resolves have neither a DOM nor a Suspense that detaches one.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserWeb = "solid-js/web/dist/web.js"
const web: typeof import("solid-js/web") = await import(browserWeb)
mock.module("solid-js/web", () => web)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const reads: string[] = []
const children = [
  { id: "ses_review", title: "Review", cost: 0.5, subagentCost: 0, metadata: {} },
  { id: "ses_child", title: "Look it up (@explore subagent)", cost: 0.25, subagentCost: 0, metadata: {} },
] as unknown as Session[]
const client = {
  session: {
    children: async (input: { sessionID: string }) => {
      reads.push(input.sessionID)
      await settle()
      return { data: children }
    },
  },
}
mock.module("@/context/sdk", () => ({ useSDK: () => () => ({ directory: "/repo", client }) }))
const { QueryClient, QueryClientProvider } = await import("@tanstack/solid-query")
const { createDelegatedSpend } = await import("./session-delegated-spend")

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  document.body.replaceChildren()
  reads.length = 0
})
afterAll(() => mock.restore())

const session = (id: string, subagentCost: number) =>
  ({ id, title: "Task", cost: 1, subagentCost, tokensOwnOnly: true, subagentTokensOwnOnly: true }) as unknown as Session

test("reading what a session delegated leaves the page it is shown on, and the composer's focus, alone", async () => {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const host = document.createElement("div")
  document.body.append(host)
  const composer = document.createElement("textarea")
  const shown = document.createElement("output")
  const [info, setInfo] = solid.createSignal<Session>(session("ses_one", 0))
  const removed: string[] = []
  const watch = new MutationObserver((records) =>
    records.forEach((record) =>
      record.removedNodes.forEach((node) => node.contains(composer) && removed.push(node.nodeName)),
    ),
  )
  watch.observe(document.body, { childList: true, subtree: true })

  function Ledger() {
    const delegated = createDelegatedSpend(info)
    solid.createRenderEffect(() => (shown.textContent = `${delegated().split} ${delegated().sessions.length}`))
    return shown
  }
  cleanups.push(
    () => watch.disconnect(),
    web.render(
      () =>
        solid.createComponent(QueryClientProvider, {
          client: queries,
          get children() {
            return solid.createComponent(solid.Suspense, {
              fallback: document.createElement("i"),
              get children() {
                const main = document.createElement("main")
                main.append(composer)
                web.insert(main, () => solid.createComponent(Ledger, {}), null)
                return main
              },
            })
          },
        }),
      host,
    ),
    () => queries.clear(),
  )
  composer.focus()
  // Nothing was delegated, so nothing is asked.
  expect(shown.textContent).toBe("false 0")
  expect(reads).toEqual([])

  // The first subagent ends while the user is typing.
  setInfo(session("ses_one", 0.25))
  expect(shown.textContent).toBe("false 0")
  await settle()
  await settle()
  expect(shown.textContent).toBe("true 2")
  // Another one: what was read stays until it is read again.
  setInfo(session("ses_one", 0.75))
  expect(shown.textContent).toBe("true 2")
  await settle()
  await settle()
  expect(reads).toEqual(["ses_one", "ses_one"])
  // Another session never shows this one's.
  setInfo(session("ses_two", 0.1))
  expect(shown.textContent).toBe("false 0")
  await settle()
  await settle()
  expect(shown.textContent).toBe("true 2")

  expect(removed).toEqual([])
  expect(document.activeElement === composer).toBe(true)
})
