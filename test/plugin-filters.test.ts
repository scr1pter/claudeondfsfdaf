import { expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import path from "node:path"

// A Bun plugin's filter sees a file's path as the computer writes it, with backslashes on Windows. A filter that knows
// only "/" matches nothing there, and the test then runs files nobody compiled.
const root = path.resolve(import.meta.dir, "..")

test("every plugin filter that names a folder also matches a Windows path", async () => {
  const packages = await readdir(path.join(root, "packages"))
  const files = (
    await Promise.all(
      packages.flatMap((name) =>
        ["src", "test", "test-browser"].map((folder) =>
          Array.fromAsync(new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: path.join(root, "packages", name, folder) })).then(
            (list) => list.map((file) => path.join("packages", name, folder, file)),
            () => [],
          ),
        ),
      ),
    )
  ).flat()
  const filters = (
    await Promise.all(
      files.map(async (file) =>
        [...(await Bun.file(path.join(root, file)).text()).matchAll(/build\.onLoad\(\s*\{\s*filter: \/(.+)\//g)].map(
          (match) => ({ file: file.replaceAll("\\", "/"), filter: match[1]! }),
        ),
      ),
    )
  ).flat()
  expect(filters.length).toBeGreaterThan(20)
  // What is left once every "[\\/]" and "[^\\/]" is taken away names a slash of one kind only.
  expect(
    filters.filter((item) => item.filter.replaceAll(/\[\^?(?:\\\\\\\/|\\\/\\\\|\\\\\/)\]/g, "").includes("/")),
  ).toEqual([])
})
