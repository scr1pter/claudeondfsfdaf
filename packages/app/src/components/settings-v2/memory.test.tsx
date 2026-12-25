import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { JSX } from "solid-js"
import type { SettingsMemoryV2 } from "./memory"
import type { MemoryEntryView, MemoryFiles } from "./memory-model"

// Settings → Memory on happy-dom: the real page, compiled with the installed Solid preset as the memory backup page's
// test does, against a recording memory client. Only the contexts, the buttons, the switch, the desktop's own memory
// file panel and the page's other sections are replaced. This is not browser acceptance.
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

// A client answers an error it was given, and one with no response at all when the engine cannot be reached.
type Answer = { data?: unknown; error?: unknown; response?: { status: number } }
const GONE: Answer = { error: new TypeError("Failed to fetch"), response: undefined }
const FORBIDDEN: Answer = { error: { name: "Forbidden" }, response: { status: 403 } }
const FILES: MemoryFiles = {
  memory: "/home/me/.config/vector/MEMORY.md",
  rules: "/home/me/.config/vector/RULES.md",
  repository: [],
}
const BUILTIN = { type: "sidecar", variant: "base", http: { url: "http://127.0.0.1:4096" } }
const REMOTE = { type: "http", http: { url: "https://build-box.example.com" } }
const REFUSED = { name: "MemoryApiError", data: { message: "That looks like a secret, so Vector did not save it." } }

const contexts: { server?: object; client?: object } = {}
let Memory: typeof SettingsMemoryV2
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "memory page Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]settings-v2[\\/]memory\.tsx$/ }, async (args) => ({
        contents:
          babel.transformSync(await Bun.file(args.path).text(), {
            filename: args.path,
            babelrc: false,
            configFile: false,
            parserOpts: { plugins: ["typescript", "jsx"] },
            presets: [[compiler.resolve("babel-preset-solid"), { generate: "dom", hydratable: false }]],
          })?.code ?? "",
        loader: "ts",
      }))
    },
  })
  const server = await import("@/context/server")
  const router = await import("@solidjs/router")
  const none = () => null
  mock.module("@/context/server", () => ({ ...server, useServer: () => contexts.server }))
  mock.module("@/context/global", () => ({
    useGlobal: () => ({ ensureServerCtx: () => ({ sdk: { createClient: () => contexts.client } }) }),
  }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "desktop" }) }))
  mock.module("@solidjs/router", () => ({ ...router, useNavigate: () => () => {} }))
  mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => ({ active: false, close: () => {} }) }))
  mock.module("@vectordevai/ui/v2/switch-v2", () => ({
    Switch: (props: { checked?: boolean; onChange?: (checked: boolean) => void; children?: JSX.Element }) => {
      const control = document.createElement("button")
      control.setAttribute("role", "switch")
      solid.createRenderEffect(() => control.setAttribute("aria-checked", String(!!props.checked)))
      control.addEventListener("click", () => props.onChange?.(!props.checked))
      web.insert(control, () => props.children)
      return control
    },
  }))
  mock.module("@vectordevai/ui/v2/button-v2", () => ({
    ButtonV2: (props: {
      type?: "button" | "submit"
      disabled?: boolean
      onClick?: () => void
      children?: JSX.Element
    }) => {
      const button = document.createElement("button")
      button.type = props.type ?? "button"
      solid.createRenderEffect(() => button.toggleAttribute("data-disabled", Boolean(props.disabled)))
      button.addEventListener("click", () => props.onClick?.())
      web.insert(button, () => props.children)
      return button
    },
  }))
  mock.module("@vectordevai/session-ui/markdown", () => ({ Markdown: none }))
  mock.module("@/features/memory/local-memory-panel", () => ({
    LocalMemoryPanel: () => {
      const panel = document.createElement("div")
      panel.dataset.testid = "local-memory-panel"
      return panel
    },
  }))
  mock.module("@/features/economics/economics-repository", () => ({ clearOutcomes: async () => {} }))
  mock.module("@/features/research/report-download", () => ({ downloadResearch: async () => {} }))
  mock.module("./memory-documents", () => ({ SettingsMemoryDocuments: none }))
  mock.module("./memory-backup", () => ({ SettingsMemoryBackup: none }))
  mock.module("./memory-search-model", () => ({ SettingsMemorySearchModel: none }))
  mock.module("./memory-skills", () => ({ SettingsMemorySkills: none }))
  mock.module("./memory-workflow", () => ({ SettingsMemoryWorkflow: none }))
  mock.module("./memory-brain", () => ({ SettingsMemoryBrain: none }))
  Memory = (await import("./memory")).SettingsMemoryV2
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const entry = (fields: Partial<MemoryEntryView> = {}): MemoryEntryView => ({
  id: "mem_1",
  scope: "personal",
  kind: "preference",
  origin: "user",
  status: "active",
  pinned: false,
  text: "Keep answers short.",
  paths: [],
  uses: 0,
  stale: false,
  updatedAt: 1,
  createdAt: 1,
  facet: "style",
  ...fields,
})

/** The page against a memory client that answers each create and update with the next of the test's answers. */
function mount(
  input: {
    entries?: MemoryEntryView[]
    /** What the engine lists each time it is asked, instead of the same entries. */
    list?: () => MemoryEntryView[] | Answer
    answers?: Answer[]
    /** What the engine answers each time its memory settings are read. */
    settings?: () => Answer
    server?: object
    tab?: "about"
  } = {},
) {
  const answers = [...(input.answers ?? [])]
  const calls: { name: string; input: unknown }[] = []
  const answer = (name: string) => async (value: unknown) => {
    calls.push({ name, input: value })
    return answers.shift() ?? { error: new Error(`unexpected ${name}`) }
  }
  const listed = (): Answer => {
    const entries = input.list?.() ?? input.entries ?? []
    if (!Array.isArray(entries)) return entries
    return {
      data: { entries, files: FILES, stats: { active: 1, review: 0, archived: 0, digestTokens: 0 } },
      response: { status: 200 },
    }
  }
  const [place, setPlace] = solid.createSignal<{ server: object; repository?: string }>({
    server: input.server ?? BUILTIN,
  })
  contexts.server = {
    get current() {
      return place().server
    },
    key: "server",
  }
  contexts.client = {
    memory: {
      list: async () => listed(),
      get: async () => ({ data: { evidence: [] } }),
      settings: {
        get: async () => input.settings?.() ?? { data: { learning: true, facets: {} } },
        update: answer("settings"),
      },
      create: answer("create"),
      update: answer("update"),
    },
  }
  const host = document.createElement("div")
  document.body.append(host)
  const props = {
    tab: input.tab,
    get repositoryPath() {
      return place().repository
    },
  }
  cleanups.push(web.render(() => solid.createComponent(Memory, props), host))
  return {
    host,
    /** Another server or repository is chosen while the page is open. */
    move: (next: { server?: object; repository?: string }) => setPlace((from) => ({ ...from, ...next })),
    calls: (name: string) => calls.filter((call) => call.name === name),
    button: (text: string) =>
      [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === text),
    alert: () => host.querySelector('[role="alert"]')?.textContent?.trim(),
    remember: () =>
      host
        .querySelector("form.settings-memory-add")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
      field.value = text
      field.dispatchEvent(new Event("input", { bubbles: true }))
    },
  }
}

async function until(done: () => boolean) {
  for (let attempt = 0; attempt < 200 && !done(); attempt++) await new Promise((resolve) => setTimeout(resolve, 1))
  expect(done()).toBe(true)
}

describe("Settings → Memory", () => {
  test("Remember keeps what was typed when the engine refuses it, and clears it once saved", async () => {
    const page = mount({ answers: [{ error: REFUSED }, { data: entry({ id: "mem_saved", text: "Use tabs." }) }] })
    const input = () => page.host.querySelector<HTMLInputElement>('input[aria-label="New memory"]')!
    await until(() => Boolean(page.host.querySelector('input[aria-label="New memory"]')))
    page.type(input(), "Use tabs.")
    page.remember()
    await until(() => page.alert() !== undefined)
    expect(page.alert()).toBe(REFUSED.data.message)
    expect(page.calls("create")).toHaveLength(1)
    expect(input().value).toBe("Use tabs.")
    page.remember()
    await until(() => page.calls("create").length === 2 && input().value === "")
    expect(page.alert()).toBeUndefined()
  })

  test("a refused edit keeps the editor open with the draft; a saved one closes it", async () => {
    const page = mount({
      entries: [entry()],
      answers: [{ error: REFUSED }, { data: entry({ text: "Keep it short." }) }],
    })
    await until(() => Boolean(page.button("Edit")))
    page.button("Edit")!.click()
    const editor = () => page.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit memory"]')
    page.type(editor()!, "Keep it short.")
    page.button("Save")!.click()
    await until(() => page.alert() !== undefined)
    expect(page.alert()).toBe(REFUSED.data.message)
    expect(editor()?.value).toBe("Keep it short.")
    page.button("Save")!.click()
    await until(() => page.calls("update").length === 2 && editor() === null)
  })

  test("About you: a refused edit keeps the editor open with the draft; a saved one closes it", async () => {
    const page = mount({
      tab: "about",
      entries: [entry()],
      answers: [{ error: REFUSED }, { data: entry({ text: "Keep it short." }) }],
    })
    await until(() => Boolean(page.button("Edit")))
    page.button("Edit")!.click()
    const editor = () => page.host.querySelector<HTMLTextAreaElement>("textarea")
    page.type(editor()!, "Keep it short.")
    page.button("Save")!.click()
    await until(() => page.alert() !== undefined)
    expect(page.alert()).toBe(REFUSED.data.message)
    expect(editor()?.value).toBe("Keep it short.")
    page.button("Save")!.click()
    await until(() => page.calls("update").length === 2 && editor() === null)
  })

  test("the desktop's own memory file is offered only while the built-in server is connected", async () => {
    const local = mount()
    await until(() => Boolean(local.host.querySelector('[data-testid="local-memory-panel"]')))
    for (const cleanup of cleanups.splice(0)) cleanup()
    document.body.replaceChildren()

    // Another server reads its own memory file, which this computer's file panel cannot edit.
    const remote = mount({ server: REMOTE })
    await until(() => remote.host.textContent?.includes(FILES.memory) === true)
    expect(remote.host.querySelector('[data-testid="local-memory-panel"]')).toBeNull()
    expect(remote.host.textContent).toContain("connected server")
  })

  test("an edit in one entry outlives a change to another, on the list and on About you", async () => {
    for (const tab of [undefined, "about" as const]) {
      const uses = { count: 0 }
      const page = mount({
        ...(tab ? { tab } : {}),
        // As an engine answers: new objects each time, one of them changed.
        list: () => [entry({ uses: uses.count++ }), entry({ id: "mem_2", text: "Write plain English." })],
        answers: [{ data: entry({ id: "mem_2" }) }],
      })
      const rows = () => [
        ...page.host.querySelectorAll(
          '[data-component="settings-memory-entry"], [data-component="settings-memory-about-entry"]',
        ),
      ]
      const button = (row: Element, text: string) =>
        [...row.querySelectorAll("button")].find((item) => item.textContent?.trim() === text)
      await until(() => rows().some((row) => Boolean(button(row, "Edit"))))
      const first = () => rows().find((row) => row.textContent?.includes("mem_1"))!
      const second = () => rows().find((row) => row.textContent?.includes("mem_2"))!
      button(first(), "Edit")!.click()
      page.type(first().querySelector("textarea")!, "Keep answers short and")
      button(second(), "Forget")!.click()
      const before = uses.count
      window.dispatchEvent(new Event("focus"))
      await until(() => uses.count > before)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(first().querySelector("textarea")?.value).toBe("Keep answers short and")
      expect(second().textContent).toContain("Forget this for good?")
      cleanups.pop()!()
      document.body.replaceChildren()
    }
  })

  test("returning to the window lists what changed meanwhile, and what was listed stays while the engine is gone", async () => {
    const state: { answer?: Answer; reads: number } = { reads: 0 }
    const kept = [entry(), entry({ id: "mem_2", text: "Write plain English." })]
    const page = mount({
      list: () => {
        state.reads++
        return state.answer ?? kept
      },
    })
    const row = (text: string) =>
      [...page.host.querySelectorAll('[data-component="settings-memory-entry"]')].find((item) =>
        item.textContent?.includes(text),
      )
    const back = async () => {
      const before = state.reads
      window.dispatchEvent(new Event("focus"))
      // The list and what was learned are both read.
      await until(() => state.reads === before + 2)
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    await until(() => Boolean(row("Write plain English.")))
    ;[...row("Keep answers short.")!.querySelectorAll("button")]
      .find((item) => item.textContent?.trim() === "Edit")!
      .click()
    page.type(row("mem_1")!.querySelector("textarea")!, "Keep answers short and")

    state.answer = GONE
    await back()
    expect(page.host.textContent).toContain("Memory is not available.")
    expect(row("Write plain English.")).toBeDefined()
    expect(row("mem_1")?.querySelector("textarea")?.value).toBe("Keep answers short and")

    state.answer = undefined
    kept.pop()
    await back()
    expect(page.host.textContent).not.toContain("Memory is not available.")
    expect(row("Write plain English.")).toBeUndefined()
    expect(row("mem_1")?.querySelector("textarea")?.value).toBe("Keep answers short and")

    // What the last filter listed does not stay under another one that could not be read.
    state.answer = GONE
    const archived = [...page.host.querySelectorAll<HTMLButtonElement>('[aria-label="Which entries"] button')]
    archived.find((item) => item.textContent?.trim() === "Archived")!.click()
    await until(() => page.host.textContent!.includes("Memory is not available."))
    expect(row("mem_1")).toBeUndefined()
    state.answer = undefined
    await back()
    expect(row("mem_1")).toBeDefined()

    // An engine that refuses, as it does a guest, takes the list off the page.
    state.answer = FORBIDDEN
    await back()
    expect(row("mem_1")).toBeUndefined()
  })

  test("About you keeps what it lists while the engine is gone, and shows a guest none of it", async () => {
    const state: { answer?: Answer; reads: number } = { reads: 0 }
    const page = mount({
      tab: "about",
      list: () => {
        state.reads++
        return state.answer ?? [entry()]
      },
    })
    await until(() => page.host.textContent!.includes("Keep answers short."))
    const back = async () => {
      const before = state.reads
      window.dispatchEvent(new Event("focus"))
      await until(() => state.reads === before + 3)
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    state.answer = GONE
    await back()
    expect(page.alert()).toContain("could not read what it learned about you")
    expect(page.host.textContent).toContain("Keep answers short.")
    state.answer = FORBIDDEN
    await back()
    expect(page.host.textContent).not.toContain("Keep answers short.")
  })

  for (const [name, next] of [
    ["server", { server: REMOTE }],
    ["repository", { repository: "/work/other" }],
  ] as const)
    test(`nothing of one ${name} stays on the page when the next one cannot be read`, async () => {
      const answers = {
        list: (): MemoryEntryView[] | Answer => [entry()],
        settings: (): Answer | undefined => undefined,
      }
      const page = mount({
        list: () => answers.list(),
        settings: () => answers.settings() ?? { data: { learning: false, facets: {} } },
      })
      await until(() => page.host.textContent!.includes("Keep answers short."))
      expect(page.host.querySelector('[role="switch"]')).not.toBeNull()
      answers.list = () => GONE
      answers.settings = () => GONE
      page.move(next)
      await until(() => !page.host.textContent!.includes("Keep answers short."))
      expect(page.host.querySelector('[role="switch"]')).toBeNull()
      expect(page.alert()).toBeDefined()
    })

  test("learning is never shown as on while the settings cannot be read", async () => {
    for (const unread of [GONE, { error: { name: "UnknownError" }, response: { status: 500 } }]) {
      for (const tab of [undefined, "about" as const]) {
        const off = { learning: false, facets: { style: false }, modelLearner: "off" }
        const state: { settings: Answer } = { settings: unread }
        const page = mount({ ...(tab ? { tab } : {}), entries: [entry()], settings: () => state.settings })
        const switches = () =>
          [...page.host.querySelectorAll('[role="switch"]')].map((item) => item.getAttribute("aria-checked"))
        await until(() => page.host.textContent!.includes("Keep answers short."))
        await until(() => Boolean(page.button("Try again")))
        expect(switches()).toEqual([])
        expect(page.host.querySelector('[aria-label="When a model may help Vector learn"]')).toBeNull()

        state.settings = { data: off }
        page.button("Try again")!.click()
        await until(() => switches().includes("false"))
        expect(page.button("Try again")).toBeUndefined()
        if (tab)
          expect(
            page.host.querySelector<HTMLSelectElement>('[aria-label="When a model may help Vector learn"]')?.value,
          ).toBe("off")

        // What was read stays on the page when a later read fails.
        state.settings = unread
        window.dispatchEvent(new Event("focus"))
        await new Promise((resolve) => setTimeout(resolve, 80))
        expect(switches()).toContain("false")
        cleanups.pop()!()
        document.body.replaceChildren()
      }
    }
  })

  test("the learning switch goes back when the engine refuses the change", async () => {
    const page = mount({
      answers: [{ error: { name: "UnknownError", data: { message: "The engine could not save this." } } }],
    })
    const learning = () => page.host.querySelector<HTMLButtonElement>('[role="switch"]')
    await until(() => learning()?.getAttribute("aria-checked") === "true")
    learning()!.click()
    await until(() => page.alert() !== undefined)
    expect(learning()?.getAttribute("aria-checked")).toBe("true")
  })

  test("back in the window, the learning switch shows what was set elsewhere", async () => {
    const state = { learning: true }
    const page = mount({ settings: () => ({ data: { learning: state.learning, facets: {} } }) })
    const learning = () => page.host.querySelector('[role="switch"]')
    await until(() => learning()?.getAttribute("aria-checked") === "true")
    state.learning = false
    window.dispatchEvent(new Event("focus"))
    await until(() => learning()?.getAttribute("aria-checked") === "false")
  })
})
