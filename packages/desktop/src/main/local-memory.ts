import { randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { access, chmod, mkdir, readFile, readlink, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { vectorConfigDir } from "./config-path"

// Local memory is durable, cross-project knowledge about the user. The plain
// Markdown source lives in the same local config directory the engine reads
// from; when it exists, its contents enter the selected provider's context for
// built-in agent sessions. The user can inspect, edit, or erase it outright,
// and this module is the desktop writer, so "clear" here genuinely means gone.

export function localMemoryPath() {
  return join(vectorConfigDir(), "MEMORY.md")
}

export type LocalMemoryState = {
  path: string
  exists: boolean
  bytes: number
  entries: number
  updatedAt?: string
  content: string
  /** The save was not made: the file is no longer what the editor opened. The rest says what it is now. */
  conflict?: true
}

// Entries are markdown bullets or headings; counting them gives the user a
// concrete sense of how much Vector has retained without reading it all.
function countEntries(content: string) {
  return content.split("\n").filter((line) => /^\s*(?:[-*+]\s+|#{1,6}\s+)\S/.test(line)).length
}

export async function readLocalMemory(): Promise<LocalMemoryState> {
  const target = localMemoryPath()
  const info = await stat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined
    throw error
  })
  if (!info) return { path: target, exists: false, bytes: 0, entries: 0, content: "" }
  // A device or a pipe would be read without end; a folder fails to read by itself.
  if (!info.isFile() && !info.isDirectory())
    throw new Error("MEMORY.md is not a file. Move away what is in its place, then try again.")
  const content = decode(await readFile(target))
  return {
    path: target,
    exists: true,
    bytes: info.size,
    entries: countEntries(content),
    updatedAt: info.mtime.toISOString(),
    content,
  }
}

// One save at a time, so two windows that save together cannot both find the file as they opened it.
let saving: Promise<unknown> = Promise.resolve()

/**
 * Saves the file, unless it is no longer `expected`: what the editor showed when the person began. Another window, an
 * editor or the person's own sync may have written it meanwhile, and that text is theirs too.
 */
export function writeLocalMemory(content: string, expected?: string): Promise<LocalMemoryState> {
  const saved = saving.then(() => replaceLocalMemory(content, expected))
  saving = saved.catch(() => undefined)
  return saved
}

// The new text goes beside the file and then takes its place, so a full disk or a crash leaves the old one whole.
async function replaceLocalMemory(content: string, expected?: string): Promise<LocalMemoryState> {
  const current = await readLocalMemory()
  if (expected !== undefined && current.content !== expected) return { ...current, conflict: true }
  // People keep MEMORY.md in a dotfiles folder and link it in: the file the link names is the one to change.
  const target = await realpath(current.path).catch(() =>
    readlink(current.path).then(
      (link) => resolve(dirname(current.path), link),
      () => current.path,
    ),
  )
  // Taking its place would go past a file the person made read-only.
  if (current.exists) await access(target, constants.W_OK)
  const mode = current.exists ? (await stat(target)).mode & 0o777 : 0o600
  await mkdir(dirname(target), { recursive: true })
  const temporary = `${target}.${randomUUID()}.tmp`
  const crlf = current.content.includes("\r\n") && !/(^|[^\r])\n/.test(current.content)
  try {
    await writeFile(temporary, crlf ? content.replace(/\r?\n/g, "\r\n") : content, { mode, flush: true })
    await chmod(temporary, mode)
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
  return readLocalMemory()
}

// Shown and saved only as the text it is: read loosely, a file in another encoding would lose its letters on a save.
function decode(bytes: Buffer) {
  const content = bytes.toString("utf8")
  if (content.includes("\0") || !Buffer.from(content).equals(bytes))
    throw new Error("Your memory file is not UTF-8 text. Save it as UTF-8 in an editor, then open it here again.")
  return content
}

// Deletes the file rather than retaining an empty memory file. This is an
// application-level delete, not a promise of secure erasure from storage media
// or backups.
export async function clearLocalMemory(): Promise<LocalMemoryState> {
  await rm(localMemoryPath(), { force: true })
  return readLocalMemory()
}
