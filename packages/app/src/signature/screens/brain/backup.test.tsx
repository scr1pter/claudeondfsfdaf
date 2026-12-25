import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { VaultResult, VaultStatus } from "@/context/platform"
import type BackupTab from "./backup"

// The Brain's Backup tab on happy-dom: the real tab, compiled with the installed Solid preset as the old page's test
// does. Only the page around it (useBrain) is replaced.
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

let Tab: typeof BackupTab
const context: { vault?: object } = {}
const cleanups: (() => void)[] = []
const leave = () => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  document.body.replaceChildren()
}

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "brain backup Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:app|ui)[\\/]src[\\/].*(?<!\.test)\.tsx$/ }, async (args) => ({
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
  mock.module("./brain", () => ({
    useBrain: () => ({
      t: (key: string) => key,
      vault: () => context.vault,
      plan: async () => undefined,
      say() {},
      fail() {},
      refresh() {},
    }),
  }))
  Tab = (await import("./backup")).default
}
afterEach(leave)
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const status = (fields: Partial<VaultStatus> = {}): VaultStatus => ({
  secure: true,
  enabled: false,
  backend: "github",
  githubRepo: "octo/brain-vault",
  hasVault: false,
  ...fields,
})

function open() {
  const root = document.createElement("div")
  document.body.append(root)
  cleanups.push(web.render(() => solid.createComponent(Tab, {}), root))
  return {
    text: () => root.textContent!,
    button: (text: string) => [...root.querySelectorAll("button")].find((item) => item.textContent!.trim() === text),
  }
}
async function until(done: () => boolean) {
  for (let attempt = 0; attempt < 200 && !done(); attempt++) await new Promise((resolve) => setTimeout(resolve, 1))
  expect(done()).toBe(true)
}

test("a recovery code that was not saved is there again on every visit, until it is saved or its vault is deleted", async () => {
  const code = "VVR1-ABCD-EFGH-JKLM-NPQR-STUV"
  const backup = Promise.withResolvers<VaultResult>()
  const now = { status: status() }
  context.vault = {
    status: async () => now.status,
    versions: async () => ({ ok: true, label: "", snapshots: [], mine: true, status: now.status }),
    backup: () => backup.promise,
    remove: async () => ({ ok: true, message: "", status: status() }),
    onChange: () => () => undefined,
  }
  const first = open()
  await until(() => !!first.button("vxs.brain.backup.now"))
  first.button("vxs.brain.backup.now")!.click()
  leave()
  now.status = status({ hasVault: true })
  backup.resolve({ ok: true, message: "", status: now.status, code })
  await new Promise((resolve) => setTimeout(resolve, 5))

  const second = open()
  await until(() => second.text().includes(code))
  leave()
  const third = open()
  await until(() => third.text().includes(code))
  third.button("vxs.brain.backup.delete")!.click()
  await until(() => !!third.button("vxs.brain.backup.delete.confirm"))
  third.button("vxs.brain.backup.delete.confirm")!.click()
  await until(() => !third.text().includes(code))
  leave()
  const fourth = open()
  await until(() => !!fourth.button("vxs.brain.backup.now"))
  expect(fourth.text()).not.toContain(code)
})
