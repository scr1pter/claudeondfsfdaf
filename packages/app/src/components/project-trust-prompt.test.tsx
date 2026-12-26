import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { Accessor } from "solid-js"
import type { ProjectTrustPrompt as Prompt } from "./project-trust-prompt"
import type { ProjectTrustProvider as Provider } from "@/context/project-trust"

// The trust prompt a project's view mounts, on happy-dom: the real component and the real store of trust answers,
// compiled with the installed Solid preset as the memory page's test does. Only the server SDK, the dialog host, the
// language, the toast and the dialog's parts are replaced, so each test reads which notice the effect shows, and how
// often, for one engine status.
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

type Target = { client: object; scope: string; directory: string }
const contexts: { sdk?: Accessor<Target> } = {}
const toasts: { title?: string; description?: string }[] = []
const asked: unknown[][] = []
const closed: true[] = []
const cleanups: (() => void)[] = []
let ProjectTrustPrompt: typeof Prompt
let ProjectTrustProvider: typeof Provider

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "project trust prompt Solid DOM fixture",
    setup(build) {
      build.onLoad(
        { filter: /([\\/]components[\\/]project-trust-prompt|[\\/]ui[\\/]src[\\/]context[\\/]helper)\.tsx$/ },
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
  // The store's context helper only, not every provider @vectordevai/ui/context also exports.
  const helper = await import("@vectordevai/ui/context/helper")
  mock.module("@vectordevai/ui/context", () => helper)
  const none = () => null
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "web" }) }))
  mock.module("@/signature/flag", () => ({ useSignature: () => () => true }))
  // Only the new design draws it, and it reaches the registries that need Vite.
  mock.module("@/signature/screens/onboarding/trust-question", () => ({ TrustQuestion: none }))
  mock.module("@/context/sdk", () => ({ useSDK: () => contexts.sdk }))
  mock.module("@/context/server-sync", () => ({ useServerSync: () => () => ({ data: { project: [] } }) }))
  mock.module("@/context/global", () => ({ useGlobal: () => ({}) }))
  mock.module("@/context/language", () => ({
    useLanguage: () => ({
      t: (key: string, params?: { name?: string }) => (params?.name ? `${key}: ${params.name}` : key),
    }),
  }))
  mock.module("@/utils/toast", () => ({
    showToast: (toast: { title?: string; description?: string }) => toasts.push(toast),
  }))
  mock.module("@vectordevai/ui/context/dialog", () => ({
    useDialog: () => ({
      active: false,
      show: (...args: unknown[]) => asked.push(args),
      close: () => closed.push(true),
    }),
    useLayersAbove: none,
  }))
  mock.module("@vectordevai/ui/v2/button-v2", () => ({ ButtonV2: none }))
  mock.module("@vectordevai/ui/v2/dialog-v2", () => ({
    DialogBody: none,
    DialogFooter: none,
    DialogHeader: none,
    DialogTitleGroup: none,
    DialogV2: none,
  }))
  mock.module("@vectordevai/ui/v2/menu-v2", () => ({ MenuV2: { Item: none } }))
  mock.module("@/signature/screens/onboarding/trust-question", () => ({ TrustQuestion: none }))
  ProjectTrustPrompt = (await import("./project-trust-prompt")).ProjectTrustPrompt
  ProjectTrustProvider = (await import("@/context/project-trust")).ProjectTrustProvider
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  localStorage.clear()
  toasts.length = 0
  asked.length = 0
  closed.length = 0
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const JOB = "/home/me/.local/share/vector/everywhere-worktree/prj_1/job_1"

/** The prompt in a project whose engine answers every trust read with `status`; `refresh` reads it again. */
function mount(status: { workspace: string; settings: boolean; approvable: boolean; trusted?: boolean }) {
  const reads = { count: 0 }
  const target = () => ({
    client: {
      config: {
        trust: {
          get: async () => {
            reads.count += 1
            return { data: { trusted: false, ignored: true, ...status } }
          },
        },
      },
    },
    scope: "local",
    directory: status.workspace,
  })
  const [sdk, setSdk] = solid.createSignal<Target>(target())
  contexts.sdk = sdk
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(ProjectTrustProvider, {
          get children() {
            return solid.createComponent(ProjectTrustPrompt, {})
          },
        }),
      host,
    ),
  )
  return { reads, refresh: () => setSdk(target()) }
}

async function settle() {
  for (let index = 0; index < 20; index++) await new Promise((resolve) => setTimeout(resolve, 0))
}

describe("ProjectTrustPrompt", () => {
  test("tells the owner once that Vector never trusts a job's checkout, and never asks or says the host decides", async () => {
    const view = mount({ workspace: JOB, settings: true, approvable: false })
    await settle()
    expect(toasts).toEqual([{ title: "project.trust.job.title", description: "project.trust.job.description: job_1" }])
    view.refresh()
    await settle()
    expect(view.reads.count).toBe(2)
    expect(toasts).toHaveLength(1)
    expect(asked).toEqual([])
  })

  test("says nothing about a job's checkout with no Vector settings of its own", async () => {
    const view = mount({ workspace: JOB, settings: false, approvable: false })
    await settle()
    expect(view.reads.count).toBe(1)
    expect(toasts).toEqual([])
    expect(asked).toEqual([])
  })

  test("tells who is not the owner once that the owner decides, and asks the owner of an ordinary repository", async () => {
    const guest = mount({ workspace: "/work/app", settings: true, approvable: false })
    await settle()
    guest.refresh()
    await settle()
    expect(toasts).toEqual([{ title: "project.trust.host.title", description: "project.trust.host.description: app" }])
    expect(asked).toEqual([])
    for (const cleanup of cleanups.splice(0)) cleanup()
    toasts.length = 0

    mount({ workspace: "/work/site", settings: true, approvable: true })
    await settle()
    expect(toasts).toEqual([])
    expect(asked).toHaveLength(1)
  })

  test("asks when the person comes back to the window and the settings changed meanwhile", async () => {
    const status = { workspace: "/work/app", settings: true, approvable: true, trusted: true, ignored: false }
    const view = mount(status)
    await settle()
    expect(asked).toEqual([])
    Object.assign(status, { trusted: false, ignored: true, changed: true })
    window.dispatchEvent(new Event("focus"))
    await settle()
    expect(view.reads.count).toBe(2)
    expect(asked).toHaveLength(1)
    // Still open when the approved settings are back: there is nothing left to ask.
    const host = document.createElement("div")
    cleanups.push(web.render(asked[0]![0] as () => null, host))
    expect(closed).toHaveLength(0)
    Object.assign(status, { trusted: true, ignored: false, changed: false })
    window.dispatchEvent(new Event("focus"))
    await settle()
    expect(closed).toHaveLength(1)
  })

  test("asks once, however often the person looks at the window", async () => {
    mount({ workspace: "/work/app", settings: true, approvable: true })
    await settle()
    expect(asked).toHaveLength(1)
    // Asked already: another look at the window asks nothing more.
    window.dispatchEvent(new Event("focus"))
    await settle()
    expect(asked).toHaveLength(1)
  })
})
