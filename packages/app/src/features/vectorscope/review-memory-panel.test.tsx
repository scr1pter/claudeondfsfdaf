import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { ReviewMemoryControl } from "@vectordevai/schema/review-memory"
import type { ReviewMemorySelection } from "./review-memory"
import type { ReviewMemoryPanel } from "./review-memory-panel"

// The review-memory panel's review-use copy, rendered in happy-dom. Bun does not run Vite's Solid JSX transform, so the
// real panel, button and icon are compiled with the installed preset, as local-fix-panel.test.tsx does. The panel runs
// the real controller against a transport that only answers the first read.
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

let Panel: typeof ReviewMemoryPanel
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "review memory Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:review-memory-panel|button|icon)\.tsx$/ }, async (args) => ({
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
  Panel = (await import("./review-memory-panel")).ReviewMemoryPanel
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const NOT_YET = "Stored entries are not included in reviews yet."
const entry: ReviewMemoryControl.OwnerEntry = {
  id: "owner_preference",
  kind: "preference",
  origin: "owner",
  status: "active",
  text: "OWNER_ENTRY_TEXT",
  reason: "Owner preference",
  paths: ["src/*"],
  citations: [],
  visibility: "repository",
  createdAt: 1,
  updatedAt: 2,
  approvedBy: "owner_local",
  approvedAt: 2,
}

async function render(input: { reviewContext?: boolean; enabled: boolean }) {
  const unused = async (): Promise<never> => {
    throw new Error("The copy test makes no change")
  }
  const selection: ReviewMemorySelection = {
    identity: {},
    server: "local-engine",
    directory: "/repo",
    epoch: 0,
    owner: "owner",
    connected: true,
    capability: true,
    ...(input.reviewContext === undefined ? {} : { reviewContext: input.reviewContext }),
    api: {
      inspect: async () => ({
        repository: "repo",
        scope: `vrs1_${"1".repeat(64)}`,
        state: { enabled: input.enabled, generation: 1, entries: [structuredClone(entry)] },
      }),
      prepare: unused,
      confirm: unused,
      discard: unused,
    },
  }
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(web.render(() => solid.createComponent(Panel, { selection }), host))
  await until(() => !!host.textContent?.includes("OWNER_ENTRY_TEXT"))
  const status = [...host.querySelectorAll('[role="status"]')].map((node) => node.textContent ?? "")
  const entryLine = [...host.querySelectorAll("p")]
    .map((node) => node.textContent ?? "")
    .find((text) => text.startsWith("Repository entry"))
  return { text: host.textContent ?? "", status, entryLine }
}

async function until(done: () => boolean, attempts = 400) {
  for (let attempt = 0; attempt < attempts && !done(); attempt++) await new Promise((resolve) => setTimeout(resolve, 2))
  expect(done()).toBe(true)
}

describe("review-memory panel copy", () => {
  // An engine from before VS-11 reports the memory controls but its reviews read no memory, so the panel says so.
  test("an engine that does not report review-memory use says stored entries are not used", async () => {
    for (const reviewContext of [undefined, false]) {
      for (const enabled of [true, false]) {
        const view = await render({ reviewContext, enabled })
        expect(view.text).toContain(
          `approved review outcomes on this engine. ${NOT_YET} No GitHub sign-in is required.`,
        )
        expect(view.text).not.toContain("Local VectorScope reviews can use approved repository entries")
        expect(view.status).toContain(
          enabled
            ? `Use of approved entries in supported reviews is allowed. ${NOT_YET}`
            : `Use in supported reviews is off. ${NOT_YET}`,
        )
        expect(view.entryLine).toBe(`Repository entry. ${NOT_YET}`)
        for (const cleanup of cleanups.splice(0)) cleanup()
      }
    }
  })

  test("an engine whose local reviews read approved entries says when they are used", async () => {
    for (const enabled of [true, false]) {
      const view = await render({ reviewContext: true, enabled })
      expect(view.text).toContain(
        "Local VectorScope reviews can use approved repository entries for the files they review while use in reviews is allowed. No GitHub sign-in is required.",
      )
      expect(view.text).not.toContain(NOT_YET)
      expect(view.status).toContain(
        enabled ? "Use of approved entries in supported reviews is allowed." : "Use in supported reviews is off.",
      )
      expect(view.entryLine).toBe("Repository entry, used in supported reviews once approved and allowed.")
      for (const cleanup of cleanups.splice(0)) cleanup()
    }
  })
})
