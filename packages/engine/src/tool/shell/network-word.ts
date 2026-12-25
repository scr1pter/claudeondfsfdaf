export * as NetworkWord from "./network-word"

import path from "path"

// `//host/share/file`, also in Windows' long form. `\\?\C:\file` and `\\.\pipe\name` are on this computer.
const SHARED = /^[\\/]{2}(?:[?.][\\/]+UNC[\\/]+|(?![?.][\\/]))[^\\/]+[\\/]+[^\\/]/i
// What stands before the `//` of an address. A program opens `file://host/share/file` as that file.
const ADDRESS = /(?:^|[^a-z\d+.-])(?!file:$)[a-z][a-z\d+.-]+:$/i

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
  const root = (file: string) => path.win32.parse(path.win32.normalize(file)).root.toLowerCase()
  if (shared && input.folders.some((folder) => root(folder) === root(input.item))) return undefined
  if (!shared || ADDRESS.test(input.word.slice(0, input.word.length - input.item.length))) return "address"
  return "file"
}
