import { expect, test } from "bun:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"

// As in account-page.test.ts: this package's tsconfig compiles JSX for Solid, and Astro builds the React islands itself,
// so the workspace island is compiled here with React's automatic runtime.
const react = new Bun.Transpiler({
  loader: "tsx",
  autoImportJSX: true,
  tsconfig: { compilerOptions: { jsx: "react-jsx", jsxImportSource: "react" } },
})
Bun.plugin({
  name: "react workspace island",
  setup(build) {
    build.onLoad({ filter: /components[\\/]workspaces[\\/][^\\/]+\.tsx$/ }, async (args) => ({
      contents: react.transformSync(await Bun.file(args.path).text()),
      loader: "js",
    }))
  },
})
const { CloudWorkspaces, idleWorkspace } = await import("../src/components/workspaces/CloudWorkspaces")

// The production site build keeps /workspaces (script/prune-vector-site.mjs), so anyone can open it while the pilot is
// off by default; before sign-in it must not read as a launched product.
test("the public workspaces page says the pilot is closed before anyone signs in", () => {
  const html = renderToStaticMarkup(createElement(CloudWorkspaces))
  expect(html).toContain("<h1>Cloud workspaces are a private pilot.</h1>")
  expect(html).toContain("The pilot is not open to everyone yet.")
  expect(html).not.toContain("wherever you are")
  expect(html).not.toMatch(/credit|\$\d|per token|\b\d+ (?:requests|minutes)\b/i)
})

// A workspace whose setup failed is in state "error", and the host refuses to start it ("This workspace did not finish
// setup. Delete it and create a new workspace."). The console must not offer Start or tell the person to start it.
test("a workspace whose setup failed offers no Start and says to delete it and create a new one", () => {
  expect(idleWorkspace("error")).toEqual({
    start: false,
    heading: "Setup did not finish.",
    detail: "Delete this workspace and create a new one.",
    chats: "Delete this workspace and create a new one.",
  })
  expect(idleWorkspace("stopped")).toEqual({
    start: true,
    heading: "Your workspace is paused.",
    detail: "Start the workspace to load its saved chats and continue coding.",
    chats: "Start the workspace to open its chats.",
  })
  expect(idleWorkspace("creating")).toEqual({
    start: false,
    heading: "Preparing your workspace…",
    detail: "Your repository is being prepared. This page will update when it is ready.",
    chats: "Start the workspace to open its chats.",
  })
})
