// Windows as the path module, the disk and the shells show it, for a test on any computer. It changes both for the whole
// process, so a test that uses it runs in one of its own (`emulated`).
import { mock } from "bun:test"
import * as nodeFs from "node:fs"
import * as nodeFsPromises from "node:fs/promises"
import nodePath from "node:path"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Effect, Layer, Stream } from "effect"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"

const win = nodePath.win32
const native = /^(?:[a-z]:|[\\/]{2})/i

/** `files` are the files there are, each by its whole name, and `links` what leads elsewhere. */
export type Disk = {
  readonly cwd: string
  readonly files: readonly string[]
  readonly links?: Readonly<Record<string, string>>
}

type Entry = { readonly name: string; readonly type: "file" | "directory" | "symlink"; readonly to?: string }

/** Every name that something looked for on the disk (`lstatSync C:\a`), and what was started (`cygpath /usr/x`). */
export const looked: string[] = []

/** Those of them that lie on the computer `srv`, or behind a link on this one that leads there. */
export const away = (links: readonly string[] = []) =>
  looked.filter((item) => {
    const name = item.slice(item.indexOf(" ") + 1).replaceAll("/", "\\")
    return (
      /^(?:\\{2,}|\\\\\?\\UNC\\)srv(?:\\|$)/i.test(name) ||
      links.some((link) => name.toLowerCase().startsWith(`${link.toLowerCase()}\\`))
    )
  })

export function asWindows(disk: Disk) {
  const entries = new Map<string, Entry>()
  const add = (file: string, entry: Omit<Entry, "name">): void => {
    const key = file.toLowerCase()
    if (entries.has(key)) return
    entries.set(key, { ...entry, name: win.basename(file) || file })
    const above = win.dirname(file)
    if (above !== file) add(above, { type: "directory" })
  }
  for (const [link, to] of Object.entries(disk.links ?? {})) add(link, { type: "symlink", to })
  for (const file of [...disk.files, win.join(disk.cwd, "package.json")]) add(file, { type: "file" })

  // Where a name lands once the links on its way are followed. The last one stays where `last` says so.
  const lands = (file: string, last: boolean, left = 40): string => {
    const whole = win.resolve(file.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, ""))
    const above = win.dirname(whole)
    if (above === whole || left === 0) return whole
    const at = win.join(lands(above, false, left - 1), win.basename(whole))
    const entry = entries.get(at.toLowerCase())
    if (entry?.type !== "symlink" || last) return entry ? win.join(win.dirname(at), entry.name) : at
    return lands(win.resolve(win.dirname(at), entry.to ?? ""), false, left - 1)
  }
  const missing = (call: string, file: string) =>
    Object.assign(new Error(`ENOENT: no such file or directory, ${call} '${file}'`), { code: "ENOENT", path: file })
  const entry = (file: string, last: boolean) => entries.get(lands(file, last).toLowerCase())
  const stats = (found: Entry) => ({
    ...Object.fromEntries(["dev", "ino", "nlink", "size", "mtimeMs", "mode"].map((key) => [key, 1])),
    mtime: new Date(1),
    isFile: () => found.type === "file",
    isDirectory: () => found.type === "directory",
    isSymbolicLink: () => found.type === "symlink",
  })
  const stat = (call: string, last: boolean) => (file: string, options?: { throwIfNoEntry?: boolean }) => {
    const found = entry(file, last)
    if (found) return stats(found)
    if (options?.throwIfNoEntry === false) return undefined
    throw missing(call, file)
  }
  const realpath = (file: string) => {
    if (!entry(file, false)) throw missing("realpath", file)
    return lands(file, false)
  }
  const readdir = (file: string, options?: { withFileTypes?: boolean }) => {
    const folder = lands(file, false).toLowerCase()
    if (entries.get(folder)?.type !== "directory") throw missing("scandir", file)
    const found = [...entries].filter(([key]) => win.dirname(key) === folder && key !== folder).map(([, item]) => item)
    return options?.withFileTypes
      ? found.map((item) => ({ ...stats(item), name: item.name }))
      : found.map((item) => item.name)
  }
  const calls: Record<string, (file: string, options?: never) => unknown> = {
    lstat: stat("lstat", true),
    stat: stat("stat", false),
    realpath,
    readlink: (file: string) => entry(file, true)?.to ?? missingLink(file),
    readdir,
    access: (file: string) => void (entry(file, false) ?? missingFile("access", file)),
    exists: (file: string) => entry(file, false) !== undefined,
  }
  function missingLink(file: string): never {
    throw missing("readlink", file)
  }
  function missingFile(call: string, file: string): never {
    throw missing(call, file)
  }

  // A name of this disk goes to it, and any other one, such as a module of Vector's, to the real one.
  const here =
    (name: string, own: unknown, call: (typeof calls)[string]) =>
    (...args: unknown[]) => {
      const file = args[0]
      if (typeof file !== "string" || !native.test(file))
        return Reflect.apply(own as (...args: unknown[]) => unknown, undefined, args)
      looked.push(`${name} ${file}`)
      return call(file, args[1] as never)
    }
  const sync = Object.fromEntries(
    Object.entries(calls).map(([name, call]) => {
      const key = `${name}Sync`
      const own = here(key, Reflect.get(nodeFs, key), call)
      return [
        key,
        name === "realpath" ? Object.assign(own, { native: here(key, nodeFs.realpathSync.native, call) }) : own,
      ]
    }),
  )
  const promises = Object.fromEntries(
    Object.entries(calls).map(([name, call]) => [
      name,
      here(name, Reflect.get(nodeFsPromises, name), async (file, options) => call(file, options)),
    ]),
  )
  const paths = { ...win, win32: win, posix: nodePath.posix }
  const all = { ...nodeFs, ...sync, promises: { ...nodeFsPromises, ...promises } }
  for (const name of ["path", "node:path"]) void mock.module(name, () => ({ ...paths, default: paths }))
  for (const name of ["fs", "node:fs"]) void mock.module(name, () => ({ ...all, default: all }))
  for (const name of ["fs/promises", "node:fs/promises"])
    void mock.module(name, () => ({ ...nodeFsPromises, ...promises, default: { ...nodeFsPromises, ...promises } }))
  Object.defineProperty(process, "platform", { value: "win32" })
  process.cwd = () => disk.cwd
}

/** The file service, which keeps the functions of `node:fs` that it started with. */
export const files = Layer.effect(
  FSUtil.Service,
  Effect.gen(function* () {
    const own = yield* FSUtil.Service
    const fs = yield* Effect.promise(() => import("node:fs"))
    const kind = (item: nodeFs.Dirent) =>
      item.isDirectory() ? "directory" : item.isSymbolicLink() ? "symlink" : "file"
    const exists = (file: string) => Effect.sync(() => fs.existsSync(file))
    return FSUtil.Service.of({
      ...own,
      exists,
      existsSafe: exists,
      isDir: (file) => Effect.sync(() => fs.statSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false),
      readDirectoryEntries: (folder) =>
        Effect.sync(() =>
          fs.readdirSync(folder, { withFileTypes: true }).map((item) => ({ name: item.name, type: kind(item) })),
        ),
    })
  }),
).pipe(Layer.provide(LayerNode.compile(FSUtil.node)))

/** Git Bash's `cygpath`, for the places Git has of its own. Nothing else is started. */
export const programs = Layer.succeed(
  ChildProcessSpawner,
  ChildProcessSpawner.of({
    ...({} as ChildProcessSpawner["Service"]),
    exitCode: () => Effect.succeed(1 as never),
    lines: (command) => {
      const args = Reflect.get(command, "args") as string[]
      const file = args.at(-1) ?? ""
      looked.push(`cygpath ${file}`)
      const slashed = file.replaceAll("\\", "/")
      const own = slashed.replace(/^\/tmp(?=\/|$)/, "C:/Users/me/AppData/Local/Temp")
      const whole = /^(?:\/\/|\w:)/.test(own) ? own : `C:/Program Files/Git${own}`
      return Effect.succeed([win.normalize(whole)])
    },
    streamLines: () => Stream.empty,
  }),
)
