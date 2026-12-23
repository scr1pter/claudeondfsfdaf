export * as WorkTree from "./work-tree"

import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs"
import path from "node:path"

/**
 * Where a repository's settings lie, read from the files git writes, without running git: what a git command run there
 * would read before Vector decides to run it. Every path is a real one, and anything that cannot be read is undefined.
 */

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

/** The real path of `file`, or its absolute path where it does not exist. */
export function real(file: string) {
  try {
    return realpathSync.native(file)
  } catch {
    return path.resolve(file)
  }
}

/** Any error means "not here", as a shell reads PATH: a file or a folder this user may not enter on the way to it. */
export function stat(file: string) {
  try {
    return statSync(file)
  } catch {
    return undefined
  }
}

/** What lies at `file` itself: a link is not followed. */
export function entry(file: string) {
  try {
    return lstatSync(file)
  } catch {
    return undefined
  }
}

/** Whether `file` is `folder` or lies in it. */
export function within(file: string, folder: string) {
  const relative = path.relative(folder, file)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

function read(file: string) {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return undefined
  }
}
