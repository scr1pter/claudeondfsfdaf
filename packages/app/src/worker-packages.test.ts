import { expect, test } from "bun:test"
import path from "node:path"
import { loadConfigFromFile } from "vite"

// The dev server looks for packages before it starts, but not into workers. One it finds later, on the first page that
// starts the worker, makes it load every open page again: whatever a person or a test had open there is gone.
test("the dev server knows from the start each package that only a worker uses", async () => {
  const packages = path.join(import.meta.dir, "../..")
  const files = await Promise.all(
    [...new Bun.Glob("{app,session-ui,ui}/src/**/*.{ts,tsx}").scanSync(packages)]
      .filter((file) => !/\.(test|stories)\.tsx?$/.test(file))
      .map(async (file) => ({
        worker: /\.worker\.ts$/.test(file),
        names: [
          ...(await Bun.file(path.join(packages, file)).text()).matchAll(
            /^(?:import|\}) (?!type )[^"\n]*(?<=from |import )"((?:@[\w.-]+\/)?[\w-][^"?]*)"/gm,
          ),
        ]
          .map((match) => match[1]!)
          // The repository's own packages are looked into like the app.
          .filter((name) => !name.startsWith("@vectordevai/") && !name.startsWith("@/")),
      })),
  )
  const found = new Set(files.filter((file) => !file.worker).flatMap((file) => file.names))
  const only = new Set(
    files.filter((file) => file.worker).flatMap((file) => file.names.filter((name) => !found.has(name))),
  )
  expect(only.size).toBeGreaterThan(0)
  const loaded = await loadConfigFromFile(
    { command: "serve", mode: "development" },
    path.join(import.meta.dir, "../vite.config.ts"),
  )
  const known = (loaded?.config.optimizeDeps?.include ?? []).map((name) => name.split(" > ").at(-1))
  expect([...only].filter((name) => !known.includes(name))).toEqual([])
})
