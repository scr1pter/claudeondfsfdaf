import { expect, test } from "bun:test"
import { Glob } from "bun"
import path from "path"

test("no key stands in two copy files: the later one would silently win", async () => {
  const files = [...new Glob("*.ts").scanSync(import.meta.dir)].filter((name) => !/^index|\.test\./.test(name))
  const keys = (
    await Promise.all(
      files.map(async (name) =>
        [...(await Bun.file(path.join(import.meta.dir, name)).text()).matchAll(/^ {2}"(vxs\.[^"]+)":/gm)].map(
          (match) => match[1]!,
        ),
      ),
    )
  ).flat()
  expect(keys.length).toBeGreaterThan(100)
  expect(keys.filter((key, index) => keys.indexOf(key) !== index)).toEqual([])
})
