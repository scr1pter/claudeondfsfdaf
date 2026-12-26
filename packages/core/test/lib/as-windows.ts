// Windows as the path module, the disk and the shells show it, for a test on any computer. It changes both for the whole
// process, so a test that uses it runs in one of its own (`emulated`).
import { mock } from "bun:test"
import * as globPackage from "glob"
import * as nodeFs from "node:fs"
import * as nodeFsPromises from "node:fs/promises"
import nodePath from "node:path"
import { LayerNodePlatform } from "@vectordevai/core/effect/app-node-platform"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Effect, FileSystem, Layer, Option, PlatformError, Stream } from "effect"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"

const win = nodePath.win32
const native = /^(?:[a-z]:|[\\/]{2})/i
// Vector's own files, which on a real Windows have names like those of this disk.
const sources = `${nodePath.resolve(import.meta.dirname, "../../../..")}${nodePath.sep}`.toLowerCase()
const emulated = (file: string) =>
  native.test(file) && !file.replaceAll("/", nodePath.sep).toLowerCase().startsWith(sources)

/**
 * `files` are the files there are, each by its whole name, `texts` those that say more than their own name, and `links`
 * what leads elsewhere, a drive (`Z:\`) too.
 */
export type Disk = {
  readonly cwd: string
  readonly files: readonly string[]
  readonly texts?: Readonly<Record<string, string>>
  readonly links?: Readonly<Record<string, string>>
}

// What no test asks about a file.
const UNSAID = {
  ...Object.fromEntries(
    ["mtime", "atime", "birthtime", "ino", "nlink", "uid", "gid", "rdev", "blksize", "blocks"].map((key) => [
      key,
      Option.none(),
    ]),
  ),
  dev: 1,
  mode: 0o644,
  size: FileSystem.Size(1),
} as Omit<FileSystem.File.Info, "type">

type Entry = {
  readonly name: string
  readonly type: "file" | "directory" | "symlink"
  readonly to?: string
  readonly text?: string
}

/** Every name that something looked for on the disk (`lstatSync C:\a`), and what was started (`cygpath /usr/x`). */
export const looked: string[] = []
/** Every two paths that were compared (`path.relative`), which Bun takes long to do on Windows. */
export const compared: string[] = []

const SHARED = /^(?:\\{2,}|\\\\\?\\UNC\\)srv(?:\\|$)/i
const leaving = new Set<string>()

/** Those of them that lie on the computer `srv`, or that follow a link which leads there. */
export const away = () =>
  looked.filter((item) => {
    const [call, name] = [item.slice(0, item.indexOf(" ")), item.slice(item.indexOf(" ") + 1).replaceAll("/", "\\")]
    if (SHARED.test(name)) return true
    return [...leaving].some(
      (link) =>
        name.toLowerCase().startsWith(`${link}\\`) ||
        (name.toLowerCase() === link && !/^(?:lstat|readlink)/.test(call)),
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
  for (const [link, to] of Object.entries(disk.links ?? {})) {
    add(link, { type: "symlink", to })
    if (SHARED.test(to)) leaving.add(link.toLowerCase())
  }
  for (const [file, text] of Object.entries(disk.texts ?? {})) add(file, { type: "file", text })
  for (const file of [...disk.files, win.join(disk.cwd, "package.json")]) add(file, { type: "file" })

  // Where a name lands once the links on its way are followed. The last one stays where `last` says so.
  const lands = (file: string, last: boolean, left = 40): string => {
    const whole = win.resolve(file.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, ""))
    const above = win.dirname(whole)
    const drive = above === whole ? entries.get(whole.toLowerCase()) : undefined
    if (drive?.to && !last) return drive.to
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
  const read = (file: string) => {
    const found = entry(file, false)
    if (found?.type !== "file") throw missing("open", file)
    return found.text ?? lands(file, false)
  }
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
    readFile: (file: string, options?: string | { encoding?: string }) =>
      options ? read(file) : Buffer.from(read(file)),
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
      if (typeof file !== "string" || !emulated(file))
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
  // What is opened to be read, and a folder read one entry at a time.
  const opened = {
    open: here("open", nodeFsPromises.open, async (file) => ({
      stat: async () => calls.stat!(file),
      readFile: async () => Buffer.from(read(file)),
      close: async () => {},
    })),
    opendir: here("opendir", nodeFsPromises.opendir, async (file) => readdir(file, { withFileTypes: true })),
  }
  const relative = (from: string, to: string) => {
    compared.push(`${from} ${to}`)
    return win.relative(from, to)
  }
  const paths = { ...win, relative, win32: win, posix: nodePath.posix }
  const awaited = { ...real(nodeFsPromises), ...promises, ...opened }
  // The glob package lists a folder with a callback.
  const listed = (file: string, options: never, done: (error: unknown, found?: unknown) => void) => {
    if (!emulated(file)) return nodeFs.readdir(file, options, done as never)
    looked.push(`readdir ${file}`)
    try {
      done(null, readdir(file, options))
    } catch (error) {
      done(error)
    }
  }
  const all = { ...real(nodeFs), ...sync, readdir: listed, promises: awaited }
  for (const name of ["path", "node:path"]) void mock.module(name, () => ({ ...paths, default: paths }))
  for (const name of ["fs", "node:fs"]) void mock.module(name, () => ({ ...all, default: all }))
  for (const name of ["fs/promises", "node:fs/promises"])
    void mock.module(name, () => ({ ...awaited, default: awaited }))
  // The glob package keeps the platform and the functions of the disk that it started with.
  const { glob, globSync } = { ...globPackage }
  const windows = (options: globPackage.GlobOptions = {}) =>
    ({ ...options, platform: "win32", fs: { ...all, ...options.fs } }) as globPackage.GlobOptions
  void mock.module("glob", () => ({
    ...globPackage,
    glob: (pattern: string, options?: globPackage.GlobOptions) => glob(pattern, windows(options)),
    globSync: (pattern: string, options?: globPackage.GlobOptions) => globSync(pattern, windows(options)),
  }))
  Object.defineProperty(process, "platform", { value: "win32" })
  process.cwd = () => disk.cwd
}

// The functions of the real disk, for a name of its own that Windows' path module has spelled (`\tmp\a` for `/tmp/a`).
function real(own: object) {
  const spelled = (arg: unknown) => (typeof arg === "string" && /^\\(?!\\)/.test(arg) ? arg.replaceAll("\\", "/") : arg)
  return Object.fromEntries(
    Object.entries(own).map(([key, value]) => [
      key,
      typeof value === "function" && !/^[A-Z]/.test(key)
        ? new Proxy(value, { apply: (target, self, args) => Reflect.apply(target, self, args.map(spelled)) })
        : value,
    ]),
  )
}

// Effect's file system keeps the functions of `node:fs` that it started with, so the ones a test needs are given anew. A
// name of the real disk, such as Vector's own settings, goes to it as it is.
export const disk = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const own = yield* FileSystem.FileSystem
    const fs = yield* Effect.promise(() => import("node:fs"))
    const look = <A>(method: string, file: string, call: () => A) =>
      Effect.try({
        try: call,
        catch: () =>
          PlatformError.systemError({ _tag: "NotFound", module: "FileSystem", method, pathOrDescriptor: file }),
      })
    const stat = (file: string) => {
      const type = fs.statSync(file).isDirectory() ? ("Directory" as const) : ("File" as const)
      return { ...UNSAID, type }
    }
    return FileSystem.FileSystem.of({
      ...own,
      exists: (file) => (emulated(file) ? Effect.sync(() => fs.existsSync(file)) : own.exists(file)),
      realPath: (file) => (emulated(file) ? look("realPath", file, () => fs.realpathSync(file)) : own.realPath(file)),
      stat: (file) => (emulated(file) ? look("stat", file, () => stat(file)) : own.stat(file)),
      // Nothing is written to this disk.
      makeDirectory: (file, options) => (emulated(file) ? Effect.void : own.makeDirectory(file, options)),
      writeFile: (file, data, options) => (emulated(file) ? Effect.void : own.writeFile(file, data, options)),
      writeFileString: (file, text, options) =>
        emulated(file) ? Effect.void : own.writeFileString(file, text, options),
      readFileString: (file, encoding) =>
        emulated(file)
          ? look("readFileString", file, () => fs.readFileSync(file, "utf8"))
          : own.readFileString(file, encoding),
    })
  }),
).pipe(Layer.provide(LayerNode.compile(LayerNodePlatform.filesystem)))

/** The file service on that disk. */
export const files = LayerNode.compile(FSUtil.node, [[LayerNodePlatform.filesystem, disk]])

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
