import { expect, test } from "bun:test"
import path from "node:path"

// Vercel bills every build of the website, builds each branch that no rule names, and pays no heed to `[skip ci]`. Where
// several rules match a branch, one `true` is enough. `*` alone does not match a branch with a slash in its name.
test("Vercel builds the website for main and for no other branch", async () => {
  const config = await Bun.file(path.join(import.meta.dir, "..", "vercel.json")).json()
  expect(config.git).toEqual({ deploymentEnabled: { "**": false, main: true } })
})
