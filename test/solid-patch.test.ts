import { expect, test } from "bun:test"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")

// When only the text of a patch changes, bun install says "no changes" and leaves the old copy where it is: a page then
// goes wrong, or a test passes, for code that nobody ships.
test.each([
  ["solid-js@1.9.10", "packages/app/node_modules/solid-js"],
  ["effect@4.0.0-beta.83", "packages/core/node_modules/effect"],
])("the installed %s carries its patch", async (name, folder) => {
  const parts = (await Bun.file(path.join(root, "patches", `${name}.patch`)).text()).split(/^diff --git /m).slice(1)
  expect(parts.length).toBeGreaterThan(0)
  const missing = await Promise.all(
    parts.map(async (part) => {
      const file = part.match(/^\+\+\+ b\/(.+)$/m)![1]
      const installed = await Bun.file(path.join(root, folder, file)).text()
      const lines = new Set(installed.split("\n"))
      return part
        .slice(part.indexOf("\n@@"))
        .split("\n")
        .filter((line) => line.startsWith("+") && !lines.has(line.slice(1)))
        .map((line) => `${file}: ${line.slice(1).trim()}`)
    }),
  )
  const cure = `rm -rf node_modules/.bun/${name}* && bun install`
  expect(missing.flat(), `This ${name} was installed before its patch changed. Run: ${cure}`).toEqual([])
})
