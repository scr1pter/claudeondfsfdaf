import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import { resolveTemplate } from "@solid-primitives/i18n"
import type { SessionContext } from "@vectordevai/sdk/v2/client"
import { dict } from "../../i18n/en"
import type { SessionContextCard, SessionContextCardProps } from "./session-context-card"
import type { ContextPopupSurface } from "./session-context-popup-surface"

// The context pop-up, rendered in happy-dom. Bun does not run Vite's Solid JSX transform, so the real pop-up and the
// components in it are compiled with the installed preset, as review-memory-panel.test.tsx does. Only the language
// context is stood in for. What needs a real browser's layout is in e2e/acceptance/chat-more/context.spec.ts.
const compiler = createRequire(createRequire(import.meta.url).resolve("vite-plugin-solid"))
const babel = compiler("@babel/core") as {
  transformSync(source: string, options: object): { code?: string | null } | null
}
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserWeb = "solid-js/web/dist/web.js"
const web: typeof import("solid-js/web") = await import(browserWeb)
mock.module("solid-js/web", () => web)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)
const translations: Record<string, string> = dict
mock.module("@/context/language", () => ({
  useLanguage: () => ({
    t: (key: string, params?: Record<string, string | number | boolean>) =>
      resolveTemplate(translations[key] ?? key, params),
    intl: () => "en-US",
  }),
}))

let Card: typeof SessionContextCard
let Surface: typeof ContextPopupSurface
let popup: (typeof import("./session-context-popup-state"))["contextPopup"]
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "context pop-up Solid DOM fixture",
    setup(build) {
      build.onLoad(
        {
          filter:
            /(?:session-context-card|session-context-popup-surface|button-v2|select-v2|tooltip-v2|menu-v2|icon-v2|icon)\.tsx$/,
        },
        async (args) => ({
          contents:
            babel.transformSync(await Bun.file(args.path).text(), {
              filename: args.path,
              babelrc: false,
              configFile: false,
              parserOpts: { plugins: ["typescript", "jsx"] },
              presets: [[compiler.resolve("babel-preset-solid"), { generate: "dom", hydratable: false }]],
            })?.code ?? "",
          loader: "ts",
        }),
      )
    },
  })
  Card = (await import("./session-context-card")).SessionContextCard
  Surface = (await import("./session-context-popup-surface")).ContextPopupSurface
  popup = (await import("./session-context-popup-state")).contextPopup
}
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  await settle()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

// happy-dom runs no animations, and Kobalte keeps an element that never started its opening one for a closing one.
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 20))
  for (const element of document.querySelectorAll('[role="dialog"], [data-slot="select-v2-content"]'))
    element.dispatchEvent(new Event("animationstart"))
}

const info: SessionContext = {
  state: "measured",
  tokens: 40_000,
  input: 39_000,
  window: 200_000,
  free: 140_000,
  compact: { auto: true, at: 180_000, reserved: 20_000 },
  groups: [
    { key: "system", tokens: 2_300 },
    { key: "rules", tokens: 1_000, items: [{ name: "AGENTS.md", tokens: 1_000 }] },
    { key: "skills", tokens: 700, items: [{ name: "release-notes", tokens: 600 }] },
    { key: "mcp", tokens: 34_700, tools: 40, items: [{ name: "github", tokens: 34_700, tools: 40 }] },
    { key: "prompts", tokens: 300 },
    { key: "reply", tokens: 1_000 },
  ],
  last: { messageID: "msg_1", providerID: "acme", modelID: "one", agent: "build", time: 1 },
  codium: false,
}

function setup(over: Partial<SessionContextCardProps> = {}) {
  const calls: string[] = []
  const [props, setProps] = store.createStore<SessionContextCardProps>({
    info,
    supported: true,
    failed: false,
    unmeasured: false,
    onRetry: () => calls.push("retry"),
    usage: 20,
    subagent: false,
    running: false,
    compacting: false,
    undone: false,
    onCompact: () => calls.push("compact"),
    mcp: { github: { status: "connected" } },
    switching: undefined,
    onSwitch: (server) => calls.push(`switch ${server}`),
    onDetails: () => calls.push("details"),
    ...over,
  })
  return { calls, props, setProps }
}

const button = (root: ParentNode, name: string) =>
  [...root.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? item.textContent) === name)
const row = (root: ParentNode, name: string) =>
  [...root.querySelectorAll("button")].find(
    (item) => item.querySelector(".vector-context-card-name")?.textContent === name,
  )!

function render(over: Partial<SessionContextCardProps> = {}) {
  const host = document.createElement("div")
  document.body.append(host)
  const card = setup(over)
  cleanups.push(web.render(() => solid.createComponent(Card, card.props), host))
  return {
    ...card,
    host,
    button: (name: string) => button(host, name),
    row: (name: string) => row(host, name),
    text: () => host.textContent ?? "",
  }
}

describe("the context card", () => {
  test("lists the parts from the largest, then the room left, each with its size and share", () => {
    const view = render()
    expect(view.text()).toContain("20% used")
    expect(view.text()).toContain("40K / 200K")
    const rows = [...view.host.querySelectorAll('ul[aria-label="Parts of the context"] > li')]
    expect(rows.map((item) => [...item.querySelectorAll("span")].map((cell) => cell.textContent))).toEqual([
      ["MCP tools", "34.7K", "17.4%"],
      ["System prompt", "2.3K", "1.2%"],
      ["Rules files", "1K", "0.5%"],
      ["Replies", "1K", "0.5%"],
      ["Skills", "700", "0.4%"],
      ["Your messages", "300", "0.2%"],
      ["Kept free for auto-compact", "20K", "10%"],
      ["Free space", "140K", "70%"],
    ])
    // The bar has the list's colours in the list's order, and says in words what it shows.
    const bar = view.host.querySelector('[role="img"]')!
    expect([...bar.children].map((segment) => segment.getAttribute("data-part"))).toEqual([
      "mcp",
      "other",
      "replies",
      "other",
      "prompts",
      "reserved",
      "free",
    ])
    expect(bar.getAttribute("aria-label")).toStartWith("What fills the context. MCP tools 17.4%, System prompt 1.2%")
    expect(view.text()).toContain("140K until auto-compact")
    view.button("Session details")!.click()
    expect(view.calls).toEqual(["details"])
  })

  test("the percentage is the measurement's own, whatever the loaded messages say", () => {
    for (const usage of [undefined, null, 0, 3]) expect(render({ usage }).text()).toContain("20% used40K / 200K")
    expect(render({ usage: undefined, info: { ...info, codium: true } }).text()).toContain("20% used")
  })

  test("names stay folded until their row is opened", () => {
    const view = render()
    const names = (list: string) => view.host.querySelector<HTMLElement>(`ul[aria-label="${list}"]`)!
    expect(view.row("MCP tools").textContent).toBe("MCP tools40")
    expect(view.row("Rules files").textContent).toBe("Rules files1")
    expect(view.row("Skills").getAttribute("aria-expanded")).toBe("false")
    expect(names("Skills").hidden).toBe(true)
    view.row("Skills").click()
    expect(view.row("Skills").getAttribute("aria-expanded")).toBe("true")
    expect(names("Skills").hidden).toBe(false)
    expect(names("Skills").textContent).toBe("release-notes600")
    expect(names("MCP tools").hidden).toBe(true)
    // No row for what has no names.
    expect(view.row("Memory")).toBeUndefined()
  })

  test("two rules files of one name each keep their own size", () => {
    const items = [
      { name: "RULES.md", tokens: 800 },
      { name: "AGENTS.md", tokens: 500 },
      { name: "RULES.md", tokens: 200 },
    ]
    const view = render({ info: { ...info, groups: [{ key: "rules", tokens: 1_500, items }] } })
    const names = [...view.host.querySelectorAll('ul[aria-label="Rules files"] > li')].map((item) => item.textContent)
    expect(names.toSorted()).toEqual(["AGENTS.md500", "RULES.md200", "RULES.md800"])
    expect(view.row("Rules files").textContent).toBe("Rules files3")
  })

  test("a name written from right to left keeps to itself, so the count beside it stays readable", () => {
    const items = ["\u05e9\u05dc\u05d5\u05dd", "\u202egnp.exe"].map((name) => ({ name, tokens: 100, tools: 6 }))
    const view = render({ info: { ...info, groups: [{ key: "mcp", tokens: 200, tools: 12, items }] } })
    const names = [...view.host.querySelectorAll('ul[aria-label="MCP tools"] .vector-context-card-name')]
    expect(
      names.map((name) => [name.querySelector("bdi")?.textContent, name.querySelector("small")?.textContent]),
    ).toEqual(items.map((item) => [item.name, "6 tools"]))
  })

  test("a server is turned off in its row, and turning it off can be undone", () => {
    const view = render()
    view.row("MCP tools").click()
    view.button("Turn off github")!.click()
    expect(view.calls).toEqual(["switch github"])
    view.setProps("mcp", { github: { status: "disabled" } })
    view.setProps("switching", "github")
    view.button("Undo turning off github")!.click()
    expect(view.calls).toEqual(["switch github"])
    view.setProps("switching", undefined)
    view.button("Undo turning off github")!.click()
    expect(view.calls).toEqual(["switch github", "switch github"])
    // One that was off before has nothing to undo.
    expect(render({ mcp: { github: { status: "disabled" } } }).button("Turn on github")).toBeDefined()
    // One that is not configured here has no switch.
    expect(render({ mcp: {} }).button("Turn off github")).toBeUndefined()
  })

  test("a server that takes its time to turn off or on says so until it is done", () => {
    const view = render()
    const label = () => view.host.querySelector(".vector-context-card-toggle")!
    view.button("Turn off github")!.click()
    view.setProps("switching", "github")
    expect(view.button("Turning off github")?.getAttribute("aria-busy")).toBe("true")
    expect(label().textContent).toBe("Turning off")
    view.setProps("mcp", { github: { status: "disabled" } })
    expect(label().textContent).toBe("Undo")
    view.setProps("switching", undefined)
    view.button("Undo turning off github")!.click()
    view.setProps("switching", "github")
    expect(view.button("Turning on github")?.getAttribute("aria-busy")).toBe("true")
    view.button("Turning on github")!.click()
    expect(view.calls).toEqual(["switch github", "switch github"])
    view.setProps("mcp", { github: { status: "connected" } })
    expect(label().textContent).toBe("Turn off")
    // Opened again meanwhile it still says so, and only of the server it is about.
    const again = { mcp: { github: { status: "disabled" as const } } }
    expect(render({ ...again, switching: "github" }).button("Turning on github")).toBeDefined()
    expect(
      render({ ...again, switching: "docs" })
        .button("Turn on github")
        ?.getAttribute("aria-busy"),
    ).toBeNull()
  })

  test("a Codium session shows shares and never a number of tokens or the window", () => {
    const view = render({ info: { ...info, codium: true } })
    expect(view.text()).toContain("20% used")
    expect(view.text()).toContain("Auto-compact at90%")
    expect(view.text()).toContain("70% until auto-compact")
    expect(view.host.querySelector('[data-component="select-v2"]') === null).toBe(true)
    const unknown = render({
      info: { ...info, codium: true, window: undefined, free: undefined, compact: { auto: true, reserved: 0 } },
      usage: null,
    })
    for (const shown of [view, unknown])
      expect(shown.host.innerHTML.replace(/flex-grow: ?[\d.]+/g, "")).not.toMatch(
        /tokens used|\dK\b|34\.7|34,?700|40,?000|200,?000|180,?000|\$/,
      )
    // Without a window there is nothing to have used a percentage of, only shares of what is in use.
    expect(unknown.text()).not.toContain("% used")
    expect(unknown.text()).toContain("Percentages are of what is in use.")
    expect(unknown.text()).toContain("MCP tools86.8%")
  })

  test("Compact now waits while the session runs, and says why from the keyboard too", () => {
    const view = render({ running: true })
    const compact = view.button("Compact now")!
    expect(compact.getAttribute("aria-disabled")).toBe("true")
    expect(compact.disabled).toBe(false)
    expect(document.getElementById(compact.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Available when the run is done.",
    )
    compact.click()
    view.setProps("compacting", true)
    view.button("Compacting")!.click()
    expect(view.calls).toEqual([])
    view.setProps({ running: false, compacting: false })
    view.button("Compact now")!.click()
    expect(view.calls).toEqual(["compact"])
  })

  test("Compact now waits while messages are rolled back, and says why from the keyboard too", () => {
    const view = render({ undone: true })
    const compact = view.button("Compact now")!
    expect(compact.getAttribute("aria-disabled")).toBe("true")
    expect(document.getElementById(compact.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Available when no messages are rolled back.",
    )
    compact.click()
    expect(view.calls).toEqual([])
    view.setProps("undone", false)
    view.button("Compact now")!.click()
    expect(view.calls).toEqual(["compact"])
  })

  test("says when it was last compacted, and that sizes are estimates", () => {
    const at = (last: number | undefined, over: Partial<SessionContext> = {}) =>
      render({ info: { ...info, ...over, compact: { ...info.compact, last } } }).text()
    expect(at(undefined)).not.toContain("Compacted")
    expect(at(undefined)).toContain("Part sizes are estimates.")
    expect(at(Date.now() - 5_000)).toContain("Compacted just now.")
    expect(at(Date.now() - 28 * 60_000 - 5_000)).toContain("Compacted 28 minutes ago. Part sizes are estimates.")
    expect(at(Date.now(), { state: "estimated" })).toContain("Estimates until the next reply.")
  })

  test("where auto-compact cannot be changed it says where it runs, or that it is off", () => {
    expect(render().text()).toContain("Auto-compact at180K")
    const off = render({ info: { ...info, free: 160_000, compact: { auto: false, reserved: 0 } } })
    expect(off.text()).toContain("Auto-compactOff")
    expect(off.text()).toContain("160K left")
    expect(off.text()).not.toContain("until auto-compact")
    expect(render({ info: { ...info, free: 0 } }).text()).toContain("Auto-compact is due")
  })

  test("says nothing about where auto-compact runs when the engine could not tell", () => {
    const unplaced = { ...info, free: 160_000, compact: { auto: true, reserved: 0 } }
    const view = render({ info: unplaced })
    expect(view.text()).toContain("40K / 200K")
    expect(view.text()).toContain("160K left")
    expect(view.text().toLowerCase()).not.toContain("auto-compact")
    // The choice itself is the same for every model.
    const choice = render({ info: unplaced, limit: { blocked: false, onChange: () => {} } })
    expect(choice.host.querySelector('[data-component="select-v2"]')?.textContent).toBe("Default")
  })

  test("a session Vector did not measure says so, beside the percentage its messages give", () => {
    const empty = { ...info, state: "empty" as const, tokens: 0, groups: [], window: undefined, free: undefined }
    const view = render({ info: empty, unmeasured: true, usage: 3 })
    expect(view.text()).toContain("3% used")
    expect(view.text()).toContain("No breakdown for this session.")
    expect(view.text()).not.toContain("Nothing measured yet.")
    // It would compact the engine's own loop, which this session does not run on.
    expect(view.button("Compact now")).toBeUndefined()
    expect(view.button("Session details")).toBeDefined()
    expect(render({ info: empty, unmeasured: true, usage: null }).text()).not.toContain("% used")
  })

  test("a subagent's prompt is not called yours", () => {
    expect(render({ subagent: true }).text()).toContain("Instructions")
    expect(render({ subagent: true }).text()).not.toContain("Your messages")
  })

  test("each state without parts says why, and the ledger stays in reach", () => {
    const empty: SessionContext = {
      state: "empty",
      tokens: 0,
      input: 0,
      compact: { auto: true, reserved: 0 },
      groups: [],
      codium: false,
    }
    const nothing = render({ info: empty, usage: null })
    expect(nothing.text()).toContain("Nothing measured yet.")
    expect(nothing.button("Compact now")).toBeUndefined()
    expect(nothing.button("Session details")).toBeDefined()
    expect(render({ info: empty, onDetails: undefined }).button("Session details")).toBeUndefined()
    expect(render({ info: undefined }).host.querySelector('[role="status"]')?.getAttribute("aria-label")).toBe(
      "Reading the context",
    )
    const older = render({ info: undefined, supported: false })
    expect(older.text()).toContain("20% used")
    expect(older.text()).toContain("does not list what fills the context")
    expect(older.button("Session details")).toBeDefined()
    const failed = render({ info: undefined, failed: true })
    expect(failed.host.querySelector('[role="alert"]')?.textContent).toContain("Could not read the context.")
    failed.button("Try again")!.click()
    expect(failed.calls).toEqual(["retry"])
  })

  test("a model without a known window shows what is in use, and shares of that", () => {
    const view = render({
      info: { ...info, window: undefined, free: undefined, compact: { auto: true, reserved: 0 } },
      usage: null,
    })
    expect(view.text()).toContain("40K tokens used")
    expect(view.text()).toContain("Percentages are of what is in use.")
    expect(view.text()).toContain("86.8%")
    expect(view.text()).not.toContain("Free space")
    // The engine still compacts when the provider says the context is full, so it is not called off.
    expect(view.text().toLowerCase()).not.toContain("auto-compact")
    const off = render({
      info: { ...info, window: undefined, free: undefined, compact: { auto: false, reserved: 0 } },
      usage: null,
    })
    expect(off.text()).toContain("Auto-compactOff")
  })
})

describe("the context pop-up", () => {
  async function open(over: Partial<SessionContextCardProps> = {}) {
    const host = document.createElement("div")
    const ring = document.createElement("button")
    const elsewhere = document.createElement("button")
    document.body.append(ring, elsewhere, host)
    const card = setup(over)
    cleanups.push(
      web.render(
        () =>
          solid.createComponent(Surface, {
            label: "Context",
            get children() {
              return solid.createComponent(Card, card.props)
            },
          }),
        host,
      ),
    )
    ring.focus()
    popup.toggle(ring)
    await settle()
    return { ...card, ring, elsewhere, dialog: () => document.querySelector<HTMLElement>('[role="dialog"]') }
  }
  const press = async (key: string) => {
    ;(document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    )
    await settle()
  }

  test("takes the focus, and Escape gives it back to the ring", async () => {
    const view = await open()
    expect(view.dialog()?.getAttribute("aria-label")).toBe("Context")
    expect(document.activeElement === view.dialog()).toBe(true)
    await press("Escape")
    expect(popup.opened()).toBe(false)
    expect(view.dialog() === null).toBe(true)
    expect(document.activeElement === view.ring).toBe(true)
  })

  test("the ring closes it again, and a command gives the focus back to what had it", async () => {
    const view = await open()
    popup.toggle(view.ring)
    await settle()
    expect(view.dialog() === null).toBe(true)
    view.elsewhere.focus()
    popup.open()
    await settle()
    expect(document.activeElement === view.dialog()).toBe(true)
    await press("Escape")
    expect(document.activeElement === view.elsewhere).toBe(true)
  })

  test("moving the focus elsewhere closes it and leaves the focus there", async () => {
    const view = await open()
    view.elsewhere.focus()
    await settle()
    expect(popup.opened()).toBe(false)
    expect(document.activeElement === view.elsewhere).toBe(true)
  })

  test("trying again keeps the focus in it while the button goes away", async () => {
    const view = await open({ info: undefined, failed: true })
    const retry = button(view.dialog()!, "Try again")!
    retry.focus()
    retry.click()
    expect(view.calls).toEqual(["retry"])
    view.setProps({ failed: false })
    view.setProps({ info })
    await settle()
    expect(view.dialog()!.textContent).toContain("20% used")
    expect(document.activeElement === view.dialog()).toBe(true)
    await press("Escape")
    expect(document.activeElement === view.ring).toBe(true)
  })

  test("the choice of where auto-compact runs opens over it, and choosing keeps it open", async () => {
    const chosen: (number | undefined)[] = []
    const view = await open({
      limit: { blocked: false, onChange: (limit) => chosen.push(limit) },
    })
    const choice = view.dialog()!.querySelector<HTMLElement>('[data-component="select-v2"]')!
    expect(choice.textContent).toBe("Default (180K)")
    expect(view.dialog()!.textContent).toContain("Applies to every session.")
    choice.focus()
    choice.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }))
    await settle()
    const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')]
    expect(options().map((option) => option.textContent)).toEqual([
      "Default (180K)",
      "Within 64K",
      "Within 100K",
      "Within 150K",
    ])
    expect(view.dialog() === null).toBe(false)
    // Escape closes the menu alone.
    await press("Escape")
    expect(options()).toHaveLength(0)
    expect(popup.opened()).toBe(true)
    choice.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }))
    await settle()
    await press("ArrowDown")
    await press("Enter")
    expect(chosen).toEqual([64_000])
    expect(popup.opened()).toBe(true)
    // While something runs the choice waits, and says so.
    view.setProps("limit", { blocked: true, onChange: () => {} })
    expect(view.dialog()!.textContent).toContain("You can change it when nothing is running.")
  })
})
