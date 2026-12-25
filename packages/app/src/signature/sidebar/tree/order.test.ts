import { afterEach, expect, mock, test } from "bun:test"
import type { Tree } from "./use-tree"

// Bun resolves Solid's server build, which some of the imports refuse, so the browser build is named.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)
const browserWeb = "solid-js/web/dist/web.js"
const web: typeof import("solid-js/web") = await import(browserWeb)
mock.module("solid-js/web", () => web)

/** What the frame says of the task that is open. */
const open: { folder?: string; repository?: string } = {}
const load: { order?: typeof import("./order"); nav?: typeof import("../../frame/nav-order") } = {}

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  mock.module("../../frame/frame-context", () => ({
    useFrameContext: () => ({
      bridge: { sessionDirectory: () => open.folder, repository: () => open.repository },
    }),
  }))
  load.order = await import("./order")
  load.nav = await import("../../frame/nav-order")
}

const group = (worktree: string, sandboxes: string[] = []) => ({ key: worktree, project: { worktree, sandboxes } })
const tree = {
  shown: () => [{ open: true, groups: [group("/one"), group("/two", ["/worktrees/two"]), group("/three")] }],
  href: (item: { key: string }) => `${item.key}/session`,
} as unknown as Tree

const disposers: (() => void)[] = []
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose())
  delete open.folder
  delete open.repository
})

/** Where next repository leads. */
function next(folder: string | undefined, repository: string | undefined) {
  Object.assign(open, { folder, repository })
  solid.createRoot((dispose) => {
    disposers.push(dispose)
    load.order!.provideTreeOrder(tree)
  })
  return load.nav!.cycleTarget(load.nav!.navOrder("project"), 1)?.key
}

test("next repository goes on from the open session's, in its own folder, a worktree or an agent's copy", () => {
  expect(next("/two", "/two")).toBe("/three")
  expect(next("/worktrees/two", "/two")).toBe("/three")
  expect(next("/worktrees/two", undefined)).toBe("/three")
  expect(next("/copies/agent", "/two")).toBe("/three")
})

test("next repository goes on from an agent's repository while the folder of its copy is not known", () => {
  expect(next(undefined, "/two")).toBe("/three")
})

test("with nothing open next repository is the first", () => {
  expect(next(undefined, undefined)).toBe("/one")
})
