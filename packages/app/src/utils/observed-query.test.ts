import { afterAll, afterEach, expect, mock, test } from "bun:test"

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
const { QueryClient, QueryClientProvider } = await import("@tanstack/solid-query")
const { createObservedQuery } = await import("./observed-query")

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  document.body.replaceChildren()
})
afterAll(() => mock.restore())

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

/** A page inside Suspense: a composer, and beside it a reader of the query that opens on a click, as the tab does. */
function page(answer: (key: string) => Promise<string>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const host = document.createElement("div")
  document.body.append(host)
  const composer = document.createElement("textarea")
  const [key, setKey] = solid.createSignal("one")
  const [open, setOpen] = solid.createSignal(false)
  const shown = document.createElement("output")
  const blurred: string[] = []
  composer.addEventListener("blur", () => blurred.push(key()))
  // Whether the composer left the document, even within one task.
  const removed: string[] = []
  const watch = new MutationObserver((records) =>
    records.forEach((record) =>
      record.removedNodes.forEach((node) => node.contains(composer) && removed.push(node.nodeName)),
    ),
  )
  watch.observe(document.body, { childList: true, subtree: true })

  function Reader() {
    const query = createObservedQuery(() => {
      const now = key()
      return {
        queryKey: ["reading", now] as const,
        queryFn: () => answer(now),
        placeholderData: (previous: string | undefined) => previous,
      }
    })
    const text = solid.createMemo(() => query().data ?? (query().isError ? "failed" : "reading"))
    solid.createRenderEffect(() => (shown.textContent = text()))
    return shown
  }

  cleanups.push(
    () => watch.disconnect(),
    web.render(
      () =>
        solid.createComponent(QueryClientProvider, {
          client,
          get children() {
            return solid.createComponent(solid.Suspense, {
              fallback: document.createElement("i"),
              get children() {
                const main = document.createElement("main")
                main.append(composer)
                web.insert(main, () => open() && solid.createComponent(Reader, {}), null)
                return main
              },
            })
          },
        }),
      host,
    ),
    () => client.clear(),
  )
  composer.focus()
  return { client, shown, setKey, setOpen, composer, removed, blurred }
}

test("an answer from the cache, and the ones after it, leave the page around the reader alone", async () => {
  const view = page(async (key) => {
    await settle()
    return `answer ${key}`
  })
  view.client.setQueryData(["reading", "one"], "cached one")
  view.setOpen(true)
  expect(view.shown.textContent).toBe("cached one")
  await settle()
  view.setKey("two")
  // The numbers there are stay until the next ones arrive.
  expect(view.shown.textContent).not.toBe("reading")
  await settle()
  await settle()
  await settle()
  expect(view.shown.textContent).toBe("answer two")
  expect(view.removed).toEqual([])
  expect(view.blurred).toEqual([])
  expect(document.activeElement === view.composer).toBe(true)
})

test("a first read still on its way and one that fails do not suspend the page either", async () => {
  const view = page(async (key) => {
    await settle()
    if (key === "one") throw new Error("no answer")
    return `answer ${key}`
  })
  view.setOpen(true)
  expect(view.shown.textContent).toBe("reading")
  await settle()
  await settle()
  expect(view.shown.textContent).toBe("failed")
  view.setKey("two")
  await settle()
  await settle()
  expect(view.shown.textContent).toBe("answer two")
  expect(view.removed).toEqual([])
  expect(document.activeElement === view.composer).toBe(true)
})
