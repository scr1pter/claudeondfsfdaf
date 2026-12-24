import { expect, test } from "bun:test"
import os from "os"
import path from "path"
import { Protected } from "@vectordevai/core/filesystem/protected"
import { Global } from "@vectordevai/core/global"

test("Vector's own data, cache and state are never watched, on every system", () => {
  expect(Protected.paths()).toEqual(expect.arrayContaining([Global.Path.data, Global.Path.cache, Global.Path.state]))
})

test.skipIf(process.platform !== "linux")(
  "Linux keeps out of the home folder's caches and media, not of its projects",
  () => {
    const paths = Protected.paths()
    expect(paths).toContain(path.join(os.homedir(), ".cache"))
    expect(paths).toContain(path.join(os.homedir(), "Downloads"))
    expect(paths).not.toContain(path.join(os.homedir(), ".config"))
  },
)
