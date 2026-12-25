export * as NetworkPath from "./network-path"

import path from "path"
import { lstatSync, readlinkSync } from "fs"
import { FSUtil } from "./fs-util"

// What `\\?\` and `\\.\` name on this computer: a drive (`\\?\C:\file`), or a device alone (`\\.\NUL`).
const LOCAL = /^[\\/]{2}[?.][\\/]+(?:[a-z]:(?:[\\/]|$)|(?!(?:UNC|GLOBALROOT)[\\/]*$)[^\\/]+[\\/]*$)/i
// Linux on this computer, under both names Windows has for it (`\\wsl.localhost\Ubuntu\home`).
const LINUX = /^[\\/]{2}(?:[?.][\\/]+UNC[\\/]+)?wsl(?:\$|\.localhost)(?:[\\/]|$)/i
// `\\host` without the name of a share.
const HOST = /^[\\/]{2}([^\\/]+)[\\/]*$/

/**
 * Whether a whole path, as Windows has it, lies on another computer. To look for one, Windows signs in there with the
 * person's account, so nothing may before they allowed it. The share the project is on is none of these.
 */
export function elsewhere(file: string, folders: readonly string[], platform = process.platform) {
  if (platform !== "win32" || !/^[\\/]{2}/.test(file) || LOCAL.test(file) || LINUX.test(file)) return false
  // A computer alone has no share, so it is in none of the folders.
  return HOST.test(file) || !folders.some((folder) => root(folder) === root(file))
}

/** A path in Windows' long form (`\\?\C:\file`, `\\?\UNC\host\share\file`) in its usual one. */
export function short(file: string, platform = process.platform) {
  if (platform !== "win32") return file
  return file.replace(/^[\\/]{2}[?.][\\/]+(?:(UNC)[\\/]+|(?=[a-z]:[\\/]))/i, (_, share?: string) => (share ? "//" : ""))
}

function root(file: string) {
  return path.win32.parse(path.win32.normalize(short(file, "win32"))).root.toLowerCase()
}

/**
 * Where a name that nobody allowed yet lies on another computer, by itself or through a link, or undefined for one on
 * this computer. `folders` are the project's. Nothing on the other computer is looked for.
 */
export function away(file: string, folders: readonly string[]) {
  return each(folders)(file)
}

/** The same for many names at once, where what is on the way to them is looked up once. */
export function each(folders: readonly string[]) {
  const names = lookups(folders)
  return (file: string) => {
    if (process.platform !== "win32") return undefined
    const given = short(FSUtil.windowsPath(file))
    const host = elsewhere(given, folders) ? HOST.exec(given)?.[1] : undefined
    return host ? `\\\\${host}` : names.away(path.resolve(given))
  }
}

/**
 * The names a search from the folders that a person opened passes over, by themselves or through a link on another
 * computer. The share those folders are on, also through a link, is none.
 */
export function skip(folders: readonly string[]) {
  if (process.platform !== "win32") return () => false
  const away = each(folders.flatMap(opened))
  return (file: string) => away(file) !== undefined
}

function opened(folder: string) {
  try {
    return [folder, FSUtil.resolve(folder)]
  } catch {
    return [folder]
  }
}

/** The folder a name on another computer is in, by its text. Of a computer alone, that is all it shares. */
export function parent(file: string) {
  return HOST.test(file) ? file : path.dirname(file)
}

/** A folder on another computer with all in it, as a rule names it. */
export function within(folder: string) {
  return `${folder.replace(/[\\/]+$/, "")}${path.sep}*`
}

/**
 * What is looked up on the disk for names that nobody allowed yet. One on another computer is never looked for. What is
 * on the way is looked up once, and nothing in a folder that is not there.
 */
export function lookups(folders: readonly string[]) {
  type State = { readonly there: boolean; readonly away?: string; readonly link?: boolean }
  const found = new Map<string, string | undefined>()
  const seen = new Map<string, State>()
  // Whether a name is there, before a link of that name is followed. `away`: where it lies on another computer, which a
  // link may lead to as well.
  const at = (file: string): State => {
    const before = seen.get(file)
    if (before) return before
    const above = path.dirname(file)
    const state = elsewhere(file, folders)
      ? { there: false, away: file }
      : above === file
        ? { there: true }
        : below(file, at(above))
    seen.set(file, state)
    return state
  }
  const below = (file: string, folder: State): State => {
    if (folder.away) return { there: false, away: path.join(folder.away, path.basename(file)) }
    return folder.there ? entry(file) : folder
  }
  const entry = (file: string): State => {
    try {
      const own = lstatSync(file, { throwIfNoEntry: false })
      if (process.platform !== "win32" || !own?.isSymbolicLink()) return { there: own !== undefined }
      // Links may lead in a circle.
      seen.set(file, { there: true })
      const to = readlinkSync(file).replace(/^\\\?\?\\/, "\\\\?\\")
      const from = path.dirname(file)
      return { there: true, link: true, away: at(path.resolve(lands(from) ?? from, to)).away }
    } catch {
      // It may not be looked at, and what lies in it still opens.
      return { there: true }
    }
  }
  const follow = (file: string): string | undefined => {
    try {
      const above = path.dirname(file)
      if (above === file || at(file).there) return FSUtil.realpath(file)
      const folder = lands(above)
      return folder && path.join(folder, path.basename(file))
    } catch {
      return undefined
    }
  }
  return {
    lands,
    there: (file: string) => at(file).there,
    away: (file: string) => at(file).away,
    // Whether a name on Windows is that of a link.
    link: (file: string) => at(file).link === true,
  }

  // Where a path lands once the links on its way are followed, also where nothing is there yet. Undefined where they
  // lead in a circle.
  function lands(file: string) {
    const elsewhere = at(file).away
    if (elsewhere) return elsewhere
    if (!found.has(file)) found.set(file, follow(file))
    return found.get(file)
  }
}
