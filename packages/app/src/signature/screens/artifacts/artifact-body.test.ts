import { afterEach, describe, expect, test } from "bun:test"
import type { Artifact } from "@vectordevai/schema/artifact"
import { createVectorClient, type Part } from "@vectordevai/sdk/v2/client"
import { createBodyLoader, MAX_PREVIEW, MAX_TEXT } from "./artifact-body"
import type { CaptureInput, CaptureResult } from "./page-assets"

const PNG = "data:image/png;base64,AAAA"

const item = (over: Partial<Artifact.Info>): Artifact.Info => ({
  id: "x",
  kind: "document",
  title: "x",
  sessionID: "ses_1",
  messageID: "msg_1",
  partID: "prt_1",
  created: 1,
  updated: 1,
  source: { type: "file", path: "x", exists: true, size: 1 },
  ...over,
})
const doc = (path: string, over: { exists?: boolean; size?: number } = { exists: true, size: 1 }) =>
  item({ id: path, source: { type: "file", path, ...over } })

// The real client over a fake engine: `answer` gets each request.
function setup(answer: (url: URL) => unknown | Promise<unknown>, part?: Part) {
  const asked: string[] = []
  const texts: string[] = []
  const client = createVectorClient({
    baseUrl: "http://engine.test",
    fetch: Object.assign(
      async (request: RequestInfo | URL) => {
        const url = new URL(request instanceof Request ? request.url : String(request))
        asked.push(`${url.pathname}?${url.searchParams.get("path") ?? ""}`)
        const signal = request instanceof Request ? request.signal : new AbortController().signal
        // As a real fetch does, it gives up when the request is stopped.
        const stopped = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))
        return Response.json((await Promise.race([answer(url), stopped])) ?? null)
      },
      { preconnect: () => undefined },
    ),
  })
  const loader = createBodyLoader({
    client: () => client,
    part: () => part,
    text: (_, text) => texts.push(text),
    readsQuickly: async (text) => !text.includes("slow") && text.length <= 256 * 1024,
  })
  return { loader, asked, texts, load: (value: Artifact.Info) => loader.load(value, new AbortController().signal) }
}

const shot = (url: string, mime = "image/png") =>
  ({
    id: "prt_1",
    type: "tool",
    tool: "browser",
    state: { status: "completed", attachments: [{ mime, url }] },
  }) as unknown as Part

const desktop = (capture: (input: CaptureInput) => Promise<CaptureResult>) => {
  Object.assign(window, { api: { captureArtifact: capture } })
}
afterEach(() => {
  Reflect.deleteProperty(window, "api")
})

describe("files", () => {
  test("a document is Markdown, and its text reaches the pane for the title", async () => {
    const it = setup(() => ({ type: "text", content: "# Notes" }))
    expect(await it.load(doc("a.md"))).toEqual({ type: "markdown", text: "# Notes" })
    expect(it.texts).toEqual(["# Notes"])
  })

  test("a file known to be missing, too big or a PDF is never read", async () => {
    const it = setup(() => ({ type: "text", content: "" }))
    expect(await it.load(doc("a.md", { exists: false }))).toEqual({ type: "none", reason: "missing" })
    expect(await it.load(doc("b.md", { exists: true, size: MAX_PREVIEW + 1 }))).toEqual({
      type: "none",
      reason: "large",
    })
    expect(await it.load(doc("c.pdf"))).toEqual({ type: "none", reason: "pdf" })
    expect(it.asked).toEqual([])
  })

  test("without the engine's list, the folder tells a missing file from an empty one", async () => {
    const it = setup((url) =>
      url.pathname === "/file" ? [{ type: "file", name: "empty.txt" }] : { type: "text", content: "" },
    )
    expect(await it.load(doc("docs/empty.txt", {}))).toEqual({ type: "source", text: "" })
    expect(await it.load(doc("docs/gone.txt", {}))).toEqual({ type: "none", reason: "missing" })
    expect(it.asked.filter((path) => path.startsWith("/file/content"))).toEqual(["/file/content?docs/empty.txt"])
  })

  test("a plain SVG is an image; one that could repeat itself is not drawn here", async () => {
    const plain = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h9"/></svg>`
    const it = setup(() => ({ type: "text", content: plain }))
    expect(await it.load(doc("a.svg"))).toEqual({ type: "image", url: `data:image/svg+xml;base64,${btoa(plain)}` })
    const nested = `<svg xmlns="http://www.w3.org/2000/svg"><g id="a"/><use href="#a"/></svg>`
    const text = { type: "source", text: nested, reason: "desktop" } as const
    expect(await setup(() => ({ type: "text", content: nested })).load(doc("b.svg"))).toEqual(text)
    const packed = { type: "binary", content: btoa(nested), encoding: "base64" }
    expect(await setup(() => packed).load(doc("c.svg"))).toEqual(text)
  })

  test("Markdown the renderer would be stuck in shows as text", async () => {
    const read = (content: string) => setup(() => ({ type: "text", content })).load(doc("a.md"))
    expect(await read("# quick")).toEqual({ type: "markdown", text: "# quick" })
    expect(await read("# slow")).toEqual({ type: "source", text: "# slow" })
  })

  test("very long Markdown shows as text, and very long text not at all", async () => {
    const read = (content: string) => setup(() => ({ type: "text", content })).load(doc("a.md"))
    const long = "a".repeat(300 * 1024)
    expect(await read(long)).toEqual({ type: "source", text: long })
    expect(await read("a".repeat(MAX_TEXT + 1))).toEqual({ type: "none", reason: "large" })
  })
})

describe("pages", () => {
  const html = "<title>Hi</title><p>x</p>"
  const page = item({ kind: "page", source: { type: "file", path: "a.html", exists: true, size: 9 } })

  test("a browser window shows the source and says why", async () => {
    const it = setup(() => ({ type: "text", content: html }))
    expect(await it.load(page)).toEqual({ type: "source", text: html, reason: "desktop" })
  })

  test("the desktop draws a picture, once for the same content", async () => {
    const drawn: CaptureInput[] = []
    desktop(async (input) => {
      drawn.push(input)
      return { ok: true, png: PNG, height: 10 }
    })
    const it = setup(() => ({ type: "text", content: html }))
    expect(await it.load(page)).toEqual({ type: "image", url: PNG })
    expect(await it.load({ ...page, updated: 2 })).toEqual({ type: "image", url: PNG })
    expect(drawn).toHaveLength(1)
  })

  test("a failed drawing, or an answer that is not a PNG, falls back to the source", async () => {
    const it = setup(() => ({ type: "text", content: html }))
    desktop(async () => ({ ok: false }))
    expect(await it.load(page)).toEqual({ type: "source", text: html, reason: "failed" })
    desktop(async () => ({ ok: true, png: "https://evil.test/a.png", height: 1 }))
    expect(await it.load({ ...page, updated: 2 })).toEqual({ type: "source", text: html, reason: "failed" })
  })
})

describe("screenshots", () => {
  const taken = item({ kind: "screenshot", source: { type: "part" } })

  test("a loaded message's picture needs no request", async () => {
    const it = setup(() => undefined, shot(PNG))
    expect(await it.load(taken)).toEqual({ type: "image", url: PNG })
    expect(it.asked).toEqual([])
  })

  test("an attachment that is an address, or an SVG, is never shown", async () => {
    for (const url of ["https://evil.test/a.png", "data:image/svg+xml;base64,AAAA", "data:text/html;base64,AAAA"])
      expect(await setup(() => undefined, shot(url)).load(taken)).toEqual({ type: "none", reason: "missing" })
  })

  test("another session's picture comes from its one message", async () => {
    const it = setup(() => ({ info: {}, parts: [shot(PNG)] }))
    expect(await it.load(taken)).toEqual({ type: "image", url: PNG })
    expect(it.asked).toEqual(["/session/ses_1/message/msg_1?"])
  })
})

describe("the loader", () => {
  test("four at a time", async () => {
    const waiting: (() => void)[] = []
    const it = setup(() => new Promise((resolve) => waiting.push(() => resolve({ type: "text", content: "x" }))))
    const all = Array.from({ length: 6 }, (_, index) => it.load(doc(`${index}.md`)))
    await Bun.sleep(5)
    expect(waiting).toHaveLength(4)
    waiting.splice(0).forEach((done) => done())
    await Bun.sleep(5)
    expect(waiting).toHaveLength(2)
    waiting.splice(0).forEach((done) => done())
    expect(await Promise.all(all)).toHaveLength(6)
  })

  test("two askers share a request; it stops only when both have gone, and is not kept", async () => {
    const it = setup(() => new Promise(() => undefined))
    const [one, two] = [new AbortController(), new AbortController()]
    const first = it.loader.load(doc("a.md"), one.signal)
    const second = it.loader.load(doc("a.md"), two.signal)
    const stopped = Promise.allSettled([first, second])
    one.abort()
    await Bun.sleep(5)
    expect(it.asked).toHaveLength(1)
    two.abort()
    expect((await stopped).map((result) => result.status)).toEqual(["rejected", "rejected"])
    expect(it.loader.peek(doc("a.md"))).toBeUndefined()
  })

  test("a failure is tried again the next time, an answer is kept", async () => {
    const answers: unknown[] = [Promise.reject(new Error("down")), { type: "text", content: "x" }]
    const it = setup(() => answers.shift())
    expect(await it.load(doc("a.md"))).toEqual({ type: "none", reason: "unavailable" })
    expect(await it.load(doc("a.md"))).toEqual({ type: "markdown", text: "x" })
    expect(await it.load(doc("a.md"))).toEqual({ type: "markdown", text: "x" })
    expect(it.asked).toHaveLength(2)
  })
})

test("a downloaded file is only ever bytes to save", async () => {
  const it = setup(() => ({ type: "text", content: "<script>1</script>" }))
  const blob = await it.loader.file("a.html")
  expect(blob?.type).toBe("application/octet-stream")
  expect(await blob?.text()).toBe("<script>1</script>")
})

test("a file that is gone is no empty download, and an empty file is one", async () => {
  // The engine answers a file that is not there with empty text.
  const it = setup((url) =>
    url.pathname === "/file" ? [{ name: "empty.txt", type: "file" }] : { type: "text", content: "" },
  )
  expect(await it.loader.file("docs/gone.md")).toBeUndefined()
  expect((await it.loader.file("docs/empty.txt"))?.size).toBe(0)
})
