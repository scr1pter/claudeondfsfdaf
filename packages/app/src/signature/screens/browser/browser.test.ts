// The Browser's pure parts (U20): who is using the page, the tabs, the steps and the dev servers.
// Run: bun test src/signature/screens/browser/browser.test.ts
import { describe, expect, test } from "bun:test"
import type { Message, Part, ToolPart, ToolState } from "@vectordevai/sdk/v2"
import type { BrowserAgentTab } from "@/features/browser-agent/types"
import { addressParts, applyPage, browserPhase, failure, failureCode, pages, tabTitle } from "./browser-state"
import { devServers, elsewhereOf, packageManager, portOf, startedOn } from "./dev-servers"
import { browserSteps, currentTurn, rowCall, shortAddress, stepTime, typingNow, type BrowserTurn } from "./steps"

const START = 1_000_000

const tool = (id: string, state: ToolState, name = "browser"): ToolPart => ({
  id,
  sessionID: "ses",
  messageID: "msg_a",
  type: "tool",
  callID: `call_${id}`,
  tool: name,
  state,
})
const done = (
  id: string,
  input: Record<string, unknown>,
  extra: { url?: string; output?: string; title?: string; shot?: string; seconds?: number } = {},
) =>
  tool(id, {
    status: "completed",
    input,
    output: extra.output ?? "",
    title: extra.title ?? String(input.action),
    metadata: { url: extra.url ?? "" },
    time: { start: START, end: START + (extra.seconds ?? 1) * 1000 },
    attachments: extra.shot
      ? [{ id: `f_${id}`, sessionID: "ses", messageID: "msg_a", type: "file", mime: "image/png", url: extra.shot }]
      : undefined,
  })
const running = (id: string, input: Record<string, unknown>) =>
  tool(id, { status: "running", input, time: { start: START } })
const turn = (...tools: ToolPart[]): BrowserTurn => ({ start: START, tools })
const LOOKED = done(
  "look",
  { action: "observe" },
  { output: 'Controls (click takes the ref):\nref_4 button "Max"\nref_7 searchbox (search) "Search docs"' },
)

describe("who is using the browser", () => {
  const facts = { hasPage: true, working: false, onBrowser: false, asking: false, takenOver: false, handedOff: false }

  test("a page nobody drives is idle, and no page is empty", () => {
    expect(browserPhase(facts)).toBe("idle")
    expect(browserPhase({ ...facts, hasPage: false })).toBe("empty")
  })

  test("Vector drives only while its last call is the browser's", () => {
    expect(browserPhase({ ...facts, working: true, onBrowser: true })).toBe("driving")
    expect(browserPhase({ ...facts, working: true })).toBe("idle")
    // The run is over; the last call being the browser's says nothing.
    expect(browserPhase({ ...facts, onBrowser: true })).toBe("idle")
  })

  test("the user's control holds while the stopped run winds down", () => {
    expect(browserPhase({ ...facts, working: true, onBrowser: true, takenOver: true })).toBe("control")
  })

  test("an open ask comes first, also before the first page", () => {
    expect(browserPhase({ ...facts, working: true, onBrowser: true, asking: true })).toBe("waiting")
    expect(browserPhase({ ...facts, hasPage: false, asking: true })).toBe("waiting")
  })

  test("a page Vector handed over is the user's", () => {
    expect(browserPhase({ ...facts, working: true, onBrowser: true, handedOff: true })).toBe("control")
  })
})

describe("tabs and the address", () => {
  const tab = (id: string, url: string, active = false): BrowserAgentTab => ({
    id,
    url,
    title: "",
    active,
    loading: false,
  })
  const page = { title: "Docs", loading: false }

  test("the title carries the host, and a page with no title is its host", () => {
    expect(tabTitle({ title: "Codium", url: "http://localhost:4321/codium" })).toBe("Codium · localhost:4321")
    expect(tabTitle({ title: "", url: "https://vectordev.ai/docs" })).toBe("vectordev.ai")
  })

  test("a page that did not load names its site once", () => {
    const words = "https://www.google.com/search?q=some%20words"
    expect(tabTitle({ title: "localhost:4321/codium", url: "http://localhost:4321/codium" })).toBe("localhost:4321")
    expect(tabTitle({ title: "google.com/search?q=some words", url: words })).toBe("www.google.com")
    expect(tabTitle({ title: "vectordev.ai", url: "https://vectordev.ai/" })).toBe("vectordev.ai")
    expect(tabTitle({ title: "codium", url: "http://localhost:4321/codium" })).toBe("codium · localhost:4321")
  })

  test("why a page did not load is read from Chromium's code", () => {
    const code = failureCode("Could not open https://a.test/: ERR_NAME_NOT_RESOLVED (-105) loading 'https://a.test/'")
    expect(failure(code!)).toBe("vxs.browser.failed.name")
    expect([-106, -118, -102, -130, -201, -2].map(failure)).toEqual([
      "vxs.browser.failed.offline",
      "vxs.browser.failed.slow",
      "vxs.browser.failed.silent",
      "vxs.browser.failed.proxy",
      "vxs.browser.failed.unsafe",
      "vxs.browser.failed.other",
    ])
    expect(failureCode("This browser already has 8 tabs open, the most it holds. Close one first.")).toBeUndefined()
  })

  test("a tab with no page is not a page", () => {
    expect(
      pages([tab("a", ""), tab("b", "about:blank"), tab("c", "http://localhost:1/")]).map((item) => item.id),
    ).toEqual(["c"])
  })

  test("a page event moves the front tab on, or brings the tab that has its address to the front", () => {
    const tabs = [tab("a", "http://localhost:1/", true), tab("b", "https://b.test/")]
    const moved = applyPage(tabs, { url: "http://localhost:1/next", ...page })
    expect(moved.map((item) => [item.id, item.url, item.active])).toEqual([
      ["a", "http://localhost:1/next", true],
      ["b", "https://b.test/", false],
    ])
    const switched = applyPage(tabs, { url: "https://b.test/", ...page })
    expect(switched.map((item) => [item.id, item.active])).toEqual([
      ["a", false],
      ["b", true],
    ])
    expect(switched[1]?.title).toBe("Docs")
  })

  test("a page event that names its tab is that tab's, also one the panel does not know yet", () => {
    const tabs = [tab("a", "http://localhost:1/", true), tab("b", "http://localhost:1/")]
    expect(applyPage(tabs, { id: "b", url: "http://localhost:1/", ...page }).map((item) => item.active)).toEqual([
      false,
      true,
    ])
    const opened = applyPage(tabs, { id: "c", url: "", ...page })
    expect(opened.map((item) => [item.id, item.url, item.active])).toEqual([
      ["a", "http://localhost:1/", false],
      ["b", "http://localhost:1/", false],
      ["c", "", true],
    ])
    // The address the user entered stays while its page has none yet.
    const entered = applyPage([], { url: "http://localhost:1/", ...page })
    const named = applyPage(entered, { id: "a", url: "", ...page })
    expect(named.map((item) => [item.id, item.url])).toEqual([["a", "http://localhost:1/"]])
    expect(applyPage(named, { id: "a", url: "", ...page })[0]!.url).toBe("http://localhost:1/")
  })

  test("the address splits into host and path, and only this computer is local", () => {
    expect(addressParts("https://vectordev.ai/docs/browser?q=1")).toEqual({
      host: "vectordev.ai",
      path: "/docs/browser?q=1",
      secure: true,
      local: false,
    })
    expect(addressParts("http://localhost:4321/")).toEqual({
      host: "localhost:4321",
      path: "",
      secure: false,
      local: true,
    })
    expect(addressParts("http://localhost.evil.test/").local).toBe(false)
  })
})

describe("steps", () => {
  test("a click and a field read by the name Vector saw, not by its handle", () => {
    const steps = browserSteps(
      turn(
        LOOKED,
        done("c", { action: "click", ref: "ref_4" }),
        done("t", { action: "type", ref: "ref_7", text: "x" }),
      ),
    )
    expect(steps.map((step) => step.target)).toEqual(["", "“Max”", "“Search docs”"])
  })

  test("a row in the chat finds its call from the newest back, and reads the session no further than it has to", () => {
    const parts = (index: number): Part[] => [
      ...(index === 0 ? [LOOKED] : []),
      done(`c${index}`, { action: "click", selector: "#pay" }),
      done(`r${index}`, { action: "click", ref: "ref_4" }),
    ]
    const session = new Map<string, Part[]>(
      Array.from({ length: 50 }, (_, index) => [`msg_${index}`, parts(index)] as const),
    )
    const messages = [...session.keys()].map((id) => ({ id }))
    const read: string[] = []
    const partsOf = (id: string) => {
      read.push(id)
      return session.get(id)!
    }
    const input = (id: string, index: number) => (session.get(id)!.at(index) as ToolPart).state.input
    expect(rowCall(messages, partsOf, input("msg_49", -2))?.target).toBe("“#pay”")
    expect(new Set(read)).toEqual(new Set(["msg_49"]))
    // The name of an element stands in an earlier look at the page.
    expect(rowCall(messages, partsOf, input("msg_49", -1))?.target).toBe("“Max”")
    expect(rowCall(messages, partsOf, { action: "click" })).toBeUndefined()
  })

  test("a call's own row says what it does while it runs", () => {
    const input = { action: "open_url", url: "https://vectordev.ai/docs" }
    const row = rowCall([{ id: "msg_a" }], () => [running("a", input)], input)
    expect(row?.verb).toBe("vxs.browser.step.opening")
    expect(row?.target).toBe("vectordev.ai/docs")
  })

  test("a call that was refused, failed or waits for an answer is no step", () => {
    const steps = browserSteps(
      turn(
        done("a", { action: "open_url", url: "http://localhost:4321/" }, { url: "http://localhost:4321/" }),
        done("b", { action: "click", selector: "#pay" }, { title: "Not done" }),
        done("e", { action: "screenshot" }, { title: "No screenshot" }),
        tool("c", {
          status: "error",
          input: { action: "click" },
          error: "aborted",
          time: { start: START, end: START },
        }),
        running("d", { action: "open_tab", url: "https://vectordev.ai/" }),
      ),
      "call_d",
    )
    expect(steps.map((step) => step.id)).toEqual(["a"])
  })

  test("only a step that took a picture has one", () => {
    const steps = browserSteps(
      turn(
        done("a", { action: "open_url", url: "http://localhost:4321/codium" }, { url: "http://localhost:4321/codium" }),
        done("b", { action: "screenshot" }, { shot: "data:image/png;base64,AA" }),
        done("c", { action: "screenshot" }, { shot: "https://vectordev.ai/shot.png" }),
      ),
    )
    expect(steps.map((step) => step.shot)).toEqual([undefined, "data:image/png;base64,AA", undefined])
    // A step whose own report names no page is on the page before it.
    expect(steps[1]?.where).toBe("localhost:4321/codium")
  })

  test("an address drops its query, which can carry a sign-in's code", () => {
    expect(shortAddress("https://vectordev.ai/callback?code=secret#x")).toBe("vectordev.ai/callback")
  })

  test("what Vector types is told only while it types", () => {
    const typing = { action: "type", ref: "ref_7", text: "site permissions" }
    expect(typingNow(turn(LOOKED, running("t", typing)))).toEqual({ text: "site permissions", name: "Search docs" })
    expect(typingNow(turn(LOOKED, done("t", typing)))).toBeUndefined()
  })

  test("times count from the prompt", () => {
    expect([stepTime(2_400), stepTime(74_000)]).toEqual(["0:02", "1:14"])
  })
})

describe("the turn", () => {
  const user = (id: string, created: number): Message => ({
    id,
    sessionID: "ses",
    role: "user",
    time: { created },
    agent: "build",
    model: { providerID: "p", modelID: "m" },
  })
  const says = (id: string, text: string): Part => ({
    id: `${id}_t`,
    sessionID: "ses",
    messageID: id,
    type: "text",
    text,
  })
  const parts: Record<string, Part[]> = {
    u1: [says("u1", "First")],
    c1: [done("old", { action: "screenshot" })],
    u2: [says("u2", "Check the page")],
    c2: [done("one", { action: "screenshot" })],
    u3: [says("u3", "Go on")],
    c3: [done("two", { action: "screenshot" })],
  }
  // The tools hang off the user rows' neighbours here; only the order of the messages matters to the turn.
  const messages = [user("u1", 1), user("c1", 2), user("u2", 3), user("c2", 4), user("u3", 5), user("c3", 6)]

  test("a Give back carries the turn on, and any other prompt starts a new one", () => {
    const read = (goesOn: (text: string) => boolean) =>
      currentTurn(
        messages.filter((message) => message.id.startsWith("u")),
        (id) => [...(parts[id] ?? []), ...(parts[id.replace("u", "c")] ?? [])],
        goesOn,
      )
    const carried = read((text) => text === "Go on")
    expect(carried.start).toBe(3)
    expect(carried.tools.map((part) => part.id)).toEqual(["one", "two"])
    // Control belongs to the newest prompt, so a Give back ends it.
    expect(carried.user?.id).toBe("u3")
    expect(read(() => false).tools.map((part) => part.id)).toEqual(["two"])
  })

  test("a message sent while Vector works joins the turn, and one sent after its end starts a new one", () => {
    const answer = (id: string, completed?: number) =>
      ({ id, sessionID: "ses", role: "assistant", time: { created: 2, completed } }) as Message
    const calls: Record<string, Part[]> = {
      a1: [done("one", { action: "observe" })],
      a2: [done("two", { action: "observe" })],
    }
    const read = (...list: Message[]) => {
      const turn = currentTurn(
        list,
        (id) => calls[id] ?? [],
        () => false,
      )
      return [turn.start, ...turn.tools.map((part) => part.id)]
    }
    const [first, next] = [user("u1", 1), user("u2", 5)]
    expect(read(first, answer("a1"), next)).toEqual([1, "one"])
    expect(read(first, answer("a1", 8), next, answer("a2"))).toEqual([1, "one", "two"])
    expect(read(first, answer("a1", 4), next, answer("a2"))).toEqual([5, "two"])
    // Cut off without an end, as by a crash.
    expect(read(first, answer("a1"), next, answer("a2"))).toEqual([5, "two"])
  })
})

describe("dev servers", () => {
  test("a port in the script wins over the framework's own", () => {
    expect(portOf("astro dev")).toBe(4321)
    expect(portOf("vite")).toBe(5173)
    expect(portOf("vite --host --port 4000")).toBe(4000)
    expect(portOf("PORT=8080 next dev")).toBe(8080)
    expect(portOf("next dev -p 3005")).toBe(3005)
    expect(portOf("tsc --watch")).toBeUndefined()
    expect(portOf("vite build")).toBeUndefined()
  })

  test("a lone server goes by the project's name, several by their scripts", () => {
    expect(devServers('{"name":"@site/vector-web","scripts":{"dev":"astro dev","build":"astro build"}}')).toEqual([
      { name: "vector-web", script: "dev", port: 4321 },
    ])
    expect(
      devServers('{"name":"x","scripts":{"dev":"vite","dev:docs":"vitepress dev --port 5180","start":"vite"}}').map(
        (item) => item.name,
      ),
    ).toEqual(["dev", "dev:docs"])
    expect(devServers("")).toEqual([])
    expect(devServers("not json")).toEqual([])
  })

  test("the manifest's own word for the package manager comes before a lock file", () => {
    expect(packageManager('{"packageManager":"yarn@4.1.0"}', ["pnpm-lock.yaml"])).toBe("yarn")
    expect(packageManager("{}", ["pnpm-lock.yaml"])).toBe("pnpm")
    // Never a word from the file that is not a package manager.
    expect(packageManager('{"packageManager":"rm@1"}', [])).toBe("npm")
  })
})

test("a server elsewhere is told apart from the same folder here, and this computer's own are here", () => {
  const studio = { type: "http", http: { url: "https://studio.test:4096" } } as const
  const here = { type: "http", http: { url: "http://localhost:4096" } } as const
  const app = { type: "sidecar", variant: "base", http: { url: "http://127.0.0.1:4096" } } as const
  const linux = (distro: string) => ({ ...app, variant: "wsl", distro }) as const
  expect(elsewhereOf(studio)).toBe("studio.test:4096")
  expect([here, app, linux("Ubuntu")].map(elsewhereOf)).toEqual([undefined, undefined, undefined])
  expect([here, app].map(startedOn)).toEqual(["", ""])
  expect(new Set([studio, app, linux("Ubuntu"), linux("Debian")].map(startedOn)).size).toBe(4)
})
