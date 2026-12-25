export * as NetworkWord from "./network-word"

import path from "path"

// `//host/share/file`, also in Windows' long form. `\\?\C:\file` and `\\.\pipe\name` are on this computer.
const SHARED = /^[\\/]{2}(?:[?.][\\/]+UNC[\\/]+|(?![?.][\\/]))[^\\/]+[\\/]+[^\\/]/i
// What stands before the `//` of an address. A program opens `file://host/share/file` as that file.
const ADDRESS = /(?:^|[^a-z\d+.-])(?!file:$)[a-z][a-z\d+.-]+:$/i

// What `\\?\` and `\\.\` name on this computer: a drive (`\\?\C:\file`), or a device alone (`\\.\NUL`).
const LOCAL = /^[\\/]{2}[?.][\\/]+(?:[a-z]:(?:[\\/]|$)|(?!(?:UNC|GLOBALROOT)[\\/]*$)[^\\/]+[\\/]*$)/i

type Input = {
  /** What the scan would look for: `word`, or the end of it. */
  readonly item: string
  readonly word: string
  /** The shell is a Unix one, where `//host` alone is another computer too. */
  readonly posix: boolean
  /** The project's folders. On a share they already use, looking asks nobody new. */
  readonly folders: readonly string[]
  readonly platform?: NodeJS.Platform
}

/**
 * Whether Windows would ask another computer to look for `item`, before anyone allowed the command that names it. Then
 * the scan goes by the word as written: "file" is one on a share, and "address" is none, as in `https://host/file`.
 */
export function kind(input: Input) {
  if ((input.platform ?? process.platform) !== "win32") return undefined
  const shared = SHARED.test(input.item)
  if (!shared && !(input.posix && /^\/\/[^/]/.test(input.item))) return undefined
  if (shared && input.folders.some((folder) => root(folder) === root(input.item))) return undefined
  if (!shared || ADDRESS.test(input.word.slice(0, input.word.length - input.item.length))) return "address"
  return "file"
}

/**
 * Whether a whole path, as the scan has it on Windows, lies on another computer. To look for one, Windows signs in there
 * with the person's account, so nothing may before the line is allowed. The share the project is on is none of these.
 */
export function elsewhere(file: string, folders: readonly string[], platform = process.platform) {
  if (platform !== "win32" || !/^[\\/]{2}/.test(file) || LOCAL.test(file)) return false
  return !folders.some((folder) => root(folder) === root(file))
}

/** A path in Windows' long form (`\\?\C:\file`, `\\?\UNC\host\share\file`) in its usual one. */
export function short(file: string, platform = process.platform) {
  if (platform !== "win32") return file
  return file.replace(/^[\\/]{2}[?.][\\/]+(?:(UNC)[\\/]+|(?=[a-z]:[\\/]))/i, (_, share?: string) => (share ? "//" : ""))
}

function root(file: string) {
  return path.win32.parse(path.win32.normalize(short(file, "win32"))).root.toLowerCase()
}
