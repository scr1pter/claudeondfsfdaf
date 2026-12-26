export * as WorkTree from "./work-tree"

import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from "node:fs"
import path from "node:path"

/**
 * Where a repository's settings lie, read from the files git writes, without running git: what a git command run there
 * would read before Vector decides to run it. Every path is a real one, and anything that cannot be read is undefined.
 */

// The decision `once` runs now, if any.
let deciding: object | undefined

/**
 * What `decide` returns, which looks at the same paths over and over: each is looked at once, and what was seen holds
 * until `decide` returns. It may run no other program, and nothing seen is kept for the next decision, before which a
 * command may have changed it.
 */
export function once<T>(decide: () => T): T {
  if (deciding) return decide()
  deciding = {}
  try {
    return decide()
  } finally {
    deciding = undefined
  }
}

function seen<T>(look: (file: string) => T) {
  const known = new WeakMap<object, Map<string, { readonly answer: T }>>()
  return (file: string) => {
    if (!deciding) return look(file)
    const answers = known.get(deciding) ?? new Map<string, { readonly answer: T }>()
    known.set(deciding, answers)
    const found = answers.get(file) ?? { answer: look(file) }
    answers.set(file, found)
    return found.answer
  }
}

/** The folder holding `.git`, a folder or a linked checkout's file, at or above `folder`. */
export function root(folder: string): string | undefined {
  if (stat(path.join(folder, ".git"))) return folder
  const parent = path.dirname(folder)
  return parent === folder ? undefined : root(parent)
}

/** The Git folder of the checkout at `top`: its `.git`, or the folder its `.git` file names. */
export function gitFolder(top: string) {
  const marker = path.join(top, ".git")
  if (stat(marker)?.isDirectory()) return real(marker)
  const named = read(marker)?.match(/^gitdir: ([^]+?)[\r\n]*$/)?.[1]
  return named === undefined ? undefined : real(path.resolve(top, named))
}

/**
 * Whether `folder` is laid out as a Git folder, so that git, started in it or below, takes it for a repository although it
 * holds no `.git`: a bare one, or a Git folder itself. Its HEAD may be a link that leads nowhere.
 */
export function laidOut(folder: string) {
  const holds = (name: string) => stat(path.join(folder, name)) !== undefined
  return entry(path.join(folder, "HEAD")) !== undefined && (holds("refs") || holds("commondir"))
}

/** The Git folder a linked checkout's own Git folder shares, as its `commondir` file names it. */
export function sharedFolder(gitFolder: string) {
  const named = read(path.join(gitFolder, "commondir"))?.trim()
  return named ? real(path.resolve(gitFolder, named)) : undefined
}

/**
 * `folder` with the checkout around it and, for a linked checkout, the one that holds its Git folder (or that folder,
 * where the repository is bare). A folder in no repository is there alone, and the file system's root never is.
 */
export function around(folder: string) {
  const start = real(folder)
  const top = root(start)
  const own = top === undefined ? undefined : gitFolder(top)
  const shared = own === undefined ? undefined : sharedFolder(own)
  const main = shared !== undefined && path.basename(shared) === ".git" ? path.dirname(shared) : shared
  return Array.from(new Set([start, top, main])).filter(
    (place): place is string => place !== undefined && place !== path.parse(place).root,
  )
}

/**
 * What `file` resolves through, one part at a time as the system does, by real path: the folder holding each link met on
 * the way, and at last the folder `file` is, or the one that holds it where it is a file. Whoever may write in one of
 * them decides what `file` is. What is not there yet is named as it would be made. A path this user may not look at
 * (macOS keeps some behind TCC) is taken as it is written.
 */
export const route = seen((file): readonly string[] => {
  const windows = process.platform === "win32"
  const split = (text: string) => text.split(windows ? /[\\/]/ : "/").filter(Boolean)
  const start = windows ? path.resolve(file) : file
  const places: string[] = []
  const parts = split(start.slice(path.parse(start).root.length))
  let current = path.parse(start).root || path.sep
  let links = 0
  try {
    while (parts.length > 0) {
      const name = parts.shift()!
      const next = path.join(current, name)
      const info = step(next)
      if (!info) return [...places, path.join(real(current), name, ...parts)]
      if (info.isDirectory()) {
        current = next
        continue
      }
      places.push(real(current))
      // A file on the way leaves the path naming nothing, until someone puts a folder there.
      if (!info.isSymbolicLink() || ++links > 40) return places
      const target = readlinkSync(next)
      const top = path.parse(target).root
      parts.unshift(...split(target.slice(top.length)))
      if (top) current = path.resolve(current, top)
    }
    return [...places, real(current)]
  } catch {
    return [...places, real(file)]
  }
})

// One part of a way. The folders of a PATH share most of theirs.
const step = seen((file) => lstatSync(file, { throwIfNoEntry: false }))

/** The real path of `file`, or its absolute path where it does not exist. */
export const real = seen((file) => {
  try {
    return realpathSync.native(file)
  } catch {
    return path.resolve(file)
  }
})

/** Any error means "not here", as a shell reads PATH: a file or a folder this user may not enter on the way to it. */
export const stat = seen((file) => {
  try {
    return statSync(file)
  } catch {
    return undefined
  }
})

/** What lies at `file` itself: a link is not followed. */
export const entry = seen((file) => {
  try {
    return lstatSync(file)
  } catch {
    return undefined
  }
})

/** The names in `folder`, or undefined where it cannot be listed. */
export const names = seen((folder) => {
  try {
    return readdirSync(folder)
  } catch {
    return undefined
  }
})

/** Whether `file` is `folder` or lies in it. */
export function within(file: string, folder: string) {
  const relative = path.relative(folder, file)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

/**
 * Tells whether a file is one of `folders` or lies in one, as `within` does of a single folder. It looks up each folder
 * around the file, so many `folders` cost no more than a few: every one Vector had open is among them.
 */
export function among(folders: readonly string[]) {
  const held = new Set(folders.map(spelled))
  const lies = (place: string): boolean => {
    const parent = path.dirname(place)
    return held.has(place) || (parent !== place && lies(parent))
  }
  return (file: string) => lies(spelled(file))
}

// A path as path.relative compares it: Windows takes a name in either case.
const spelled = (file: string) => (process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file))

/** What the file `file` holds, or undefined where it is none: a pipe or a device would never answer, and is not read. */
export const bytes = seen((file) => {
  try {
    const handle = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
    try {
      return fstatSync(handle).isFile() ? readFileSync(handle) : undefined
    } finally {
      closeSync(handle)
    }
  } catch {
    return undefined
  }
})

/** The same as text. */
export const read = (file: string) => bytes(file)?.toString("utf8")
