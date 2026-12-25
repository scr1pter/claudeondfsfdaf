import { expect, test } from "bun:test"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const patch = "patches/solid-js@1.9.10.patch"
const cure = "rm -rf node_modules/.bun/solid-js@1.9.10* && bun install"

// When only the text of a patch changes, bun install says "no changes" and leaves the old copy where it is: a page then
// goes wrong, or a test passes, for code that nobody ships.
test("the installed solid-js carries its patch", async () => {
  const parts = (await Bun.file(path.join(root, patch)).text()).split(/^diff --git /m).slice(1)
  expect(parts.length).toBeGreaterThan(0)
  const missing = await Promise.all(
    parts.map(async (part) => {
      const file = part.match(/^\+\+\+ b\/(.+)$/m)![1]
      const installed = await Bun.file(path.join(root, "packages/app/node_modules/solid-js", file)).text()
      const lines = new Set(installed.split("\n"))
      return part
        .slice(part.indexOf("\n@@"))
        .split("\n")
        .filter((line) => line.startsWith("+") && !lines.has(line.slice(1)))
        .map((line) => `${file}: ${line.slice(1).trim()}`)
    }),
  )
  expect(missing.flat(), `This solid-js was installed before ${patch} changed. Run: ${cure}`).toEqual([])
})
