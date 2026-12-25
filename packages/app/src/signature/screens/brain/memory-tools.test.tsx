import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { Component } from "solid-js"
import type { LocalMemoryApi, LocalMemoryState } from "@/features/memory/local-memory-editor"
import { signature, type VxsKey } from "../../i18n"

// The Memory page's own parts on happy-dom: the real components, their words and the page's real reads and changes,
// compiled with the installed Solid preset (as overlays.test.tsx does). The engine's answers, the desktop's bridge to
// the memory file and the frame around the page are the test's. This is not browser acceptance.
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

const loaded: {
  tools?: typeof import("./memory-tools")
  model?: typeof import("./search-model")
  brain?: typeof import("./brain")
} = {}
const engine = { memory: {} as Record<string, unknown>, session: { list: async () => ({ data: [] }) } }
const cleanups: (() => void)[] = []
// The whole page reads the learning settings; what they say does not matter here.
const settings = { get: async () => ({ data: { learning: true } }) }

beforeAll(async () => {
  Bun.plugin({
    name: "Memory page Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]packages[\\/](app|ui|session-ui)[\\/]src[\\/].*\.tsx$/ }, async (args) => ({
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
  mock.module("@/context/server", () => ({
    ...server,
    useServer: () => ({ key: "here", current: { type: "sidecar", variant: "base", http: { url: "http://here" } } }),
  }))
  mock.module("@/context/global", () => ({
    useGlobal: () => ({ ensureServerCtx: () => ({ sdk: { createClient: () => engine } }) }),
  }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "desktop" }) }))
  mock.module("../../frame/frame-context", () => ({ useFrameContext: () => ({ t: words }) }))
  mock.module("../../settings/page-data", () => ({
    useSettingsFolder: () => ({ folder: () => "/work/shop", state: () => "known" }),
  }))
  mock.module("../../registry/load.glob", () => ({ places: {}, commands: {}, panels: {}, settingsPages: {} }))
  mock.module("@vectordevai/session-ui/markdown", () => ({ Markdown: () => null }))
  loaded.brain = await import("./brain")
  loaded.tools = await import("./memory-tools")
  loaded.model = await import("./search-model")
})
beforeEach(() => {
  engine.memory = { settings }
})
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  Reflect.deleteProperty(window, "api")
  // What a closed box does with the focus comes a moment after it.
  await Bun.sleep(0)
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

function words(key: VxsKey, values: Record<string, string | number> = {}) {
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
    signature[key],
  )
}

/** Draws a part of the page; what it gives back closes it. */
function open(part: Component) {
  const host = document.body.appendChild(document.createElement("div"))
  const leave = web.render(() => {
    const brain = loaded.brain!.createBrain()
    return solid.createComponent(loaded.brain!.BrainContext.Provider, {
      value: brain,
      get children() {
        return solid.createComponent(part, {})
      },
    })
  }, host)
  const close = () => {
    leave()
    host.remove()
  }
  cleanups.push(close)
  return close
}

const button = (name: string) => {
  const found = [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === name)
  if (!found) throw new Error(`No button "${name}" in: ${document.body.textContent}`)
  return found
}
const area = () => document.querySelector("textarea")
const alert = () => document.querySelector('[role="alert"]')?.textContent ?? ""
const type = (text: string) => {
  area()!.value = text
  area()!.dispatchEvent(new Event("input", { bubbles: true }))
}
const press = (key: string) => area()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }))
/** Lets the bridge, the engine and the page answer each other. */
const settle = () => Bun.sleep(20)

/** The desktop's memory file: a save is held against what the editor opened, as the desktop holds it. */
function disk(content: string) {
  const file = { content, exists: true, held: undefined as Promise<void> | undefined }
  const state = (): LocalMemoryState => ({
    path: "/home/me/MEMORY.md",
    exists: file.exists,
    bytes: file.content.length,
    entries: file.content ? file.content.split("\n").length : 0,
    content: file.content,
  })
  const api: LocalMemoryApi = {
    read: async () => state(),
    write: async (next, expected) => {
      await file.held
      if (file.content !== expected) return { ...state(), conflict: true }
      file.content = next
      file.exists = true
      return state()
    },
    clear: async () => {
      file.content = ""
      file.exists = false
      return state()
    },
  }
  Object.assign(window, { api: { localMemory: api } })
  return file
}

test("words typed in the memory file and not saved are there when the page is opened again", async () => {
  disk("- Use Bun")
  const leave = open(loaded.tools!.MemoryFile)
  await settle()
  button("Edit local memory").click()
  expect(document.activeElement === area()).toBe(true)
  type("- Use Bun\n- And tabs")
  leave()

  const elsewhere = document.body.appendChild(document.createElement("button"))
  elsewhere.focus()
  const again = open(loaded.tools!.MemoryFile)
  await settle()
  expect(area()?.value).toBe("- Use Bun\n- And tabs")
  // Nobody asked for the box this time, so it leaves the focus where the person is.
  expect(document.activeElement === elsewhere).toBe(true)

  button("Cancel").click()
  again()
  open(loaded.tools!.MemoryFile)
  await settle()
  expect(area()).toBeNull()
})

test("Cancel and Escape wait for a save under way, so a refused one still has its words", async () => {
  const file = disk("- Use Bun")
  open(loaded.tools!.MemoryFile)
  await settle()
  button("Edit local memory").click()
  type("- Use pnpm")
  const held = Promise.withResolvers<void>()
  file.held = held.promise
  button("Save").click()
  expect(button("Cancel").disabled).toBe(true)
  press("Escape")
  file.content = "- Written by another window"
  held.resolve()
  await settle()
  expect(alert()).toContain("nothing was saved")
  expect(area()?.value).toBe("- Use pnpm")
  button("Cancel").click()
  expect(area()).toBeNull()
})

test("Escape closes the memory file's editor only while nothing was changed in it", async () => {
  disk("- Use Bun")
  open(loaded.tools!.MemoryFile)
  await settle()
  button("Edit local memory").click()
  type("- Use pnpm")
  press("Escape")
  expect(area()?.value).toBe("- Use pnpm")
  type("- Use Bun")
  press("Escape")
  expect(area()).toBeNull()
})

test("the page is read again once the memory file is saved, and once it is erased", async () => {
  const file = disk("- Use Bun")
  const lists: string[] = []
  engine.memory = { settings, list: async () => ({ data: { entries: lists.push(file.content) } }) }
  open(() => {
    loaded.brain!.useBrain().read((client) => client.memory.list({}, { throwOnError: false }))
    return solid.createComponent(loaded.tools!.MemoryFile, {})
  })
  await settle()
  button("Edit local memory").click()
  type("- Use pnpm")
  button("Save").click()
  await settle()
  expect(lists).toEqual(["- Use Bun", "- Use pnpm"])
  button("Erase everything").click()
  button("Erase everything").click()
  await settle()
  expect(lists).toEqual(["- Use Bun", "- Use pnpm", ""])
})

test("a download of the search model that failed says why, until the next one starts", async () => {
  const absent = {
    state: "absent",
    downloads: true,
    options: [
      {
        id: "arctic-embed-xs-q8",
        label: "Arctic Embed XS",
        description: "Small and quick.",
        owner: "Snowflake",
        license: "Apache-2.0",
        bytes: 24_000_000,
        revision: "d8c86521",
        sha256: "0".repeat(64),
        source: "https://models.example.invalid",
      },
    ],
  }
  const model = { status: { ...absent, error: "Vector could not download the model: the host could not be reached" } }
  engine.memory = {
    settings,
    model: {
      get: async () => ({ data: model.status }),
      update: async () => {
        model.status = { ...absent, state: "downloading", error: "" }
        return { data: model.status }
      },
    },
  }
  open(loaded.model!.SearchModel)
  await settle()
  expect(alert()).toBe(
    "Vector could not download the model: the host could not be reached. Nothing was installed. You can try the download again.",
  )
  button("Download (24 MB)").click()
  await settle()
  expect(alert()).toBe("")
})

test("an import in another encoding is refused with the reason, and one the engine refuses says its reason", async () => {
  const sent: string[] = []
  engine.memory = {
    settings,
    import: async (input: { text: string }) => {
      sent.push(input.text)
      return { error: { data: { message: "Vector could not read this file. It may be cut off." } } }
    },
  }
  open(() => solid.createComponent(loaded.tools!.Transfer, { scope: "personal", onImported: () => {} }))
  const pick = async (bytes: Uint8Array<ArrayBuffer>) => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, "files", { value: [new File([bytes], "memory.md")], configurable: true })
    input.dispatchEvent(new Event("change", { bubbles: true }))
    await settle()
    return document.querySelector('[role="status"]')?.textContent
  }
  // "café" as Latin-1.
  expect(await pick(new Uint8Array([0x2d, 0x20, 0x63, 0x61, 0x66, 0xe9]))).toBe(
    "This file is not UTF-8 text. Save it as UTF-8, then import it.",
  )
  expect(sent).toEqual([])
  expect(await pick(new TextEncoder().encode("- café"))).toBe("Vector could not read this file. It may be cut off.")
  expect(sent).toEqual(["- café"])
  expect(await pick(new Uint8Array())).toBe("Vector could not read that file, or it is empty.")
})

test("a save refused because the file changed shows what the file says now, and Save again replaces it", async () => {
  const file = disk("- Use Bun")
  open(loaded.tools!.MemoryFile)
  await settle()
  button("Edit local memory").click()
  type("- Use pnpm")
  file.content = "- Written by another window"
  button("Save").click()
  await settle()
  expect(alert()).toContain("What it says now is shown below.")
  const shown = document.querySelector("pre")
  expect(shown?.textContent).toBe("- Written by another window")
  // Below is where it says it is.
  expect(
    document.querySelector('[role="alert"]')!.compareDocumentPosition(shown!) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  button("Save").click()
  await settle()
  expect(file.content).toBe("- Use pnpm")
  expect(alert()).toBe("")
  expect(document.querySelector("pre")).toBeNull()
})

test("what an erase leaves alone is said before it is confirmed", async () => {
  engine.memory = { settings }
  open(loaded.tools!.EraseRow)
  await settle()
  button("Erase…").click()
  await settle()
  expect(document.querySelector('[data-brain="confirm"]')?.textContent).toContain(
    "Erasing never touches files that people wrote.",
  )
})
