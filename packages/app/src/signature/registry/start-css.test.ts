// Every file the registry finds is read when the app starts, with the new design on or off. One that imports a file of
// today's design brings that file's CSS along, and the packed app then loads it earlier than it did, before the shared
// controls' styles: today's Settings lost rules to them that way. A page takes a function from a file without CSS
// (use-pinch-zoom.ts and the like), or is itself loaded when it opens (`lazy`).
import { expect, test } from "bun:test"
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"

const src = resolve(import.meta.dir, "../..")
const signature = join(src, "signature")
const ts = new Bun.Transpiler({ loader: "ts" })
const tsx = new Bun.Transpiler({ loader: "tsx" })
const file = (path: string) =>
  [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].find(
    (item) => existsSync(item) && statSync(item).isFile(),
  )

/** The app's own files that `from` brings with it: its imports, not the ones it loads later, and its eager globs. */
function brings(from: string) {
  if (!/\.tsx?$/.test(from)) return []
  const code = readFileSync(from, "utf8")
  const imports = (from.endsWith("x") ? tsx : ts).scanImports(code).flatMap((item) => {
    if (item.kind !== "import-statement") return []
    if (item.path.startsWith("@/")) return file(join(src, item.path.slice(2))) ?? []
    return item.path.startsWith(".") ? (file(resolve(dirname(from), item.path)) ?? []) : []
  })
  const globs = [...code.matchAll(/import\.meta\.glob\(\s*"([^"]+)",\s*\{\s*eager: true/g)].flatMap((match) => [
    ...new Bun.Glob(match[1]!).scanSync({ cwd: dirname(from), absolute: true }),
  ])
  return [...imports, ...globs.map((path) => resolve(path))]
}

/** Each file `start` brings, with the file it was first reached from. */
function reached(start: string, enter: (path: string) => boolean = () => true) {
  const from = new Map<string, string | undefined>([[start, undefined]])
  // A Map walks what is added to it on the way.
  for (const path of from.keys())
    brings(path)
      .filter((next) => !from.has(next) && enter(next))
      .forEach((next) => from.set(next, path))
  return from
}

const way = (from: Map<string, string | undefined>, path: string): string => {
  const before = from.get(path)
  return `${before ? `${way(from, before)} > ` : ""}${relative(src, path)}`
}

test("what is read at start brings no CSS of today's design that today's app does not load at start itself", () => {
  const today = reached(join(src, "entry.tsx"), (path) => !path.startsWith(signature))
  const all = reached(join(src, "entry.tsx"))
  // The walk found the app, the registry's pages and their CSS.
  expect([...today.keys()].map((path) => relative(src, path))).toContain("vector-premium.css")
  expect([...all.keys()].map((path) => relative(src, path))).toContain("signature/settings/pages/models.page.css")
  expect(
    [...all.keys()]
      .filter((path) => path.endsWith(".css") && !path.startsWith(signature) && !today.has(path))
      .map((path) => way(all, path)),
  ).toEqual([])
})
