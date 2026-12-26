import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { BranchChip, ProjectChip } from "./where-chips"

// Bun does not run Vite's Solid JSX transform. Compile the real chip and its menu with the installed preset, then let
// Bun strip TypeScript. Kobalte's menu itself is the installed browser build.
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

let Chip: typeof BranchChip
let Project: typeof ProjectChip
// The session's folder and the project the engine puts it in, as the project chip reads them.
const place = { directory: "", project: undefined as { id: string; name?: string; worktree: string } | undefined }
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "signature branch chip Solid DOM fixture",
    setup(build) {
      build.onLoad(
        { filter: /(?:composer[\\/](?:where-chips|chip-menu)|signature[\\/]icon|recipes[\\/][a-z-]+)\.tsx$/ },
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
      build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }))
    },
  })
  // The branch chip reads the words alone, the project chip its folder and project too; the rest belongs to the other
  // chips of the file.
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/global", () => ({ useGlobal: () => ({}) }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({}) }))
  mock.module("@/context/sdk", () => ({ useSDK: () => () => ({ directory: place.directory }) }))
  mock.module("@/context/server", () => ({
    isLoopbackServerUrl: () => true,
    serverName: () => "",
    ServerConnection: {},
    useServer: () => ({}),
  }))
  mock.module("@/context/server-sdk", () => ({ useServerSDK: () => () => ({}), useOptionalServerSDK: () => undefined }))
  mock.module("@/context/server-sync", () => ({
    useServerSync: () => () => ({ data: { path: { home: "/home/me" } } }),
  }))
  mock.module("@/context/sync", () => ({ useSync: () => () => ({ project: place.project }) }))
  // On its own, without the row that hides it where there is no room.
  mock.module("./chip-row", () => ({ useChipRow: () => undefined }))
  const chips = await import("./where-chips")
  Chip = chips.BranchChip
  Project = chips.ProjectChip
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const settled = (time = 100) => new Promise((resolve) => setTimeout(resolve, time))
const key = (name: string) =>
  document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }))

test("the branch menu keeps the focus on its row when the branches it asked for arrive", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const [branches, setBranches] = solid.createSignal<{ name: string; disabled?: boolean }[]>([])
  const asked: string[] = []
  const chosen: string[] = []
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(Chip, {
          branch: "main",
          start: {
            value: "main",
            onChange: () => undefined,
            get branches() {
              return branches()
            },
            onBranch: (name) => void chosen.push(name),
            onOpen: () => void asked.push("branches"),
          },
        }),
      host,
    ),
  )
  const rows = () =>
    [...document.querySelectorAll('[data-slot="branches"] [role="menuitemradio"]')].map((row) => row.textContent)
  host.querySelector("button")!.focus()
  key("Enter")
  await settled()
  expect(asked).toEqual(["branches"])
  expect(rows()).toEqual(["main"])
  expect(document.activeElement?.textContent).toBe("main")

  setBranches([{ name: "main" }, { name: "feature" }])
  await settled()
  expect(rows()).toEqual(["main", "feature"])
  expect(document.activeElement?.textContent).toBe("main")
  key("ArrowDown")
  await settled()
  expect(document.activeElement?.textContent).toBe("feature")
  key("Enter")
  await settled(300)
  expect(chosen).toEqual(["feature"])
})

test("the project chip names the folder when it is no repository", () => {
  const host = document.createElement("div")
  document.body.append(host)
  const shown = () => {
    const dispose = web.render(() => solid.createComponent(Project, {}), host)
    const label = host.querySelector('[data-action="prompt-project"] [data-slot="label"]')?.textContent
    dispose()
    return label
  }
  place.directory = "/home/me/notes"
  // The engine puts every folder without Git in one project, whose own folder is "/".
  place.project = { id: "global", worktree: "/" }
  expect(shown()).toBe("notes")
  place.project = undefined
  expect(shown()).toBe("notes")
  place.project = { id: "project", worktree: "/home/me/shop" }
  expect(shown()).toBe("shop")
  place.project = { id: "project", name: "Shop", worktree: "/home/me/shop" }
  expect(shown()).toBe("Shop")
})
