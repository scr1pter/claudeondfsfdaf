import { expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { docsMoved, docsOrder } from "../src/data/docs-nav"

// Vector has no invitations: no page, draft or component offers any, and the old address of the page about them leads
// to Follow mode on the desktop app page. The notes of past releases keep their wording, so vector-releases.ts and the
// changelog in docs-content.ts are not read here.
const web = fileURLToPath(new URL("..", import.meta.url))
const read = (path: string) => Bun.file(`${web}${path}`).text()
const plain = (text: string) => text.replace(/<[^>]+>/g, "").replace(/\s+/g, " ")

const files = await Promise.all(
  [
    ...(await Array.fromAsync(
      new Bun.Glob("src/{pages,drafts,components,layouts}/**/*.{astro,md,mdx,ts,tsx}").scan({ cwd: web }),
    )),
    "src/data/docs-nav.ts",
    "src/data/docs-content.ts",
  ].map(async (path) => ({
    path: path.replaceAll("\\", "/"),
    text: (await read(path)).replace(/^export const changelog = \[$[\s\S]*?^\]$/m, ""),
  })),
)
const matching = (pattern: RegExp, view: (text: string) => string = (text) => text) =>
  files.filter((file) => pattern.test(view(file.text))).map((file) => file.path)

test("no page, navigation entry or docs table offers vector invite or links to /docs/multiplayer", () => {
  const paths = files.map((file) => file.path)
  expect(paths).toContain("src/pages/docs/terminal-agent.astro")
  expect(paths).toContain("src/components/Lander.astro")
  expect({
    offers: matching(/\bvector invite\b/i, plain),
    links: matching(/\/docs\/?#?multiplayer\b/i),
  }).toEqual({ offers: [], links: [] })
  expect(paths).not.toContain("src/pages/docs/multiplayer.astro")
  expect(docsOrder.map((link) => link.id)).not.toContain("multiplayer")
})

test("/docs/multiplayer and /docs/follow lead to Follow mode on the desktop app page", async () => {
  const vercel = (await Bun.file(new URL("../../../vercel.json", import.meta.url)).json()) as {
    redirects: { source: string; destination: string }[]
  }
  for (const id of ["multiplayer", "follow"]) {
    expect([id, docsMoved[id]]).toEqual([id, "desktop-app#follow"])
    expect(vercel.redirects.find((redirect) => redirect.source === `/docs/${id}`)?.destination).toBe(
      "/docs/desktop-app#follow",
    )
  }
  expect(vercel.redirects.filter((redirect) => redirect.destination.includes("/docs/multiplayer"))).toEqual([])
  expect(await read("src/pages/docs/desktop-app.astro")).toContain('<h2 id="follow">Follow mode</h2>')
})
