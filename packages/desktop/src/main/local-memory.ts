import { randomUUID } from "node:crypto"
import { constants, type Stats } from "node:fs"
import {
  access,
  chmod,
  chown,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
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

// One change at a time, so two windows that save together cannot both find the file as they opened it, and a save under
// way when the person erases the file cannot bring it back.
let changing: Promise<unknown> = Promise.resolve()

function change(run: () => Promise<LocalMemoryState>) {
  const changed = changing.then(run)
  changing = changed.catch(() => undefined)
  return changed
}

/**
 * Saves the file, unless it is no longer `expected`: what the editor showed when the person began. Another window, an
 * editor or the person's own sync may have written it meanwhile, and that text is theirs too.
 */
export function writeLocalMemory(content: string, expected?: string): Promise<LocalMemoryState> {
  return change(async () => {
    const current = await readLocalMemory()
    if (expected !== undefined && current.content !== expected) return { ...current, conflict: true }
    const target = await linkedFrom(current.path)
    await removeLeftovers(current.path, target).catch(() => undefined)
    const crlf = current.content.includes("\r\n") && !/(^|[^\r])\n/.test(current.content)
    const bytes = Buffer.from(crlf ? content.replace(/\r?\n/g, "\r\n") : content)
    if (!current.exists) {
      await mkdir(dirname(target), { recursive: true })
      await replace(target, bytes)
      return readLocalMemory()
    }
    // Taking its place would go past a file the person made read-only.
    await access(target, constants.W_OK)
    const info = await stat(target)
    const inPlace = () => writeOver(target, bytes, Buffer.from(current.content))
    // A file with a second name (a hard link) would lose it to a new one.
    await (info.nlink > 1
      ? inPlace()
      : replace(target, bytes, info).catch((error: NodeJS.ErrnoException) => {
          if (!IRREPLACEABLE.has(error.code ?? "")) throw error
          return inPlace()
        }))
    return readLocalMemory()
  })
}

// Why a file that can be written cannot be replaced: its folder takes no new file, its owner or group cannot be given to
// one, it is mounted by itself, or another program on Windows holds it open.
const IRREPLACEABLE = new Set(["EACCES", "EPERM", "EROFS", "EBUSY", "EXDEV"])

// The new text goes beside the file and then takes its place, so a full disk or a crash leaves the old one whole.
async function replace(target: string, bytes: Uint8Array, old?: Stats) {
  const temporary = `${target}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, bytes, { mode: 0o600, flush: true })
    if (old) {
      const made = await stat(temporary)
      if (made.uid !== old.uid || made.gid !== old.gid) await chown(temporary, old.uid, old.gid)
      await chmod(temporary, old.mode & 0o777)
    }
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

// Written over rather than emptied first, so the disk still has the old text's room when the new one does not fit, and
// the old text goes back.
async function writeOver(target: string, bytes: Uint8Array, old: Uint8Array) {
  const put = async (text: Uint8Array) => {
    const handle = await open(target, "r+")
    try {
      await handle.writeFile(text)
      await handle.truncate(text.byteLength)
      await handle.sync()
    } finally {
      await handle.close()
    }
  }
  await put(bytes).catch(async (error) => {
    await put(old).catch(() => undefined)
    throw error
  })
}

// People keep MEMORY.md in a dotfiles folder and link it in: the file the link names is the one to change.
function linkedFrom(path: string) {
  return realpath(path).catch(() =>
    readlink(path).then(
      (link) => resolve(dirname(path), link),
      () => path,
    ),
  )
}

// A save that a crash cut short leaves its text beside the file, under the name `replace` gave it.
async function removeLeftovers(...files: string[]) {
  await Promise.all(
    [...new Set(files)].map(async (file) => {
      const prefix = `${basename(file)}.`
      const names = await readdir(dirname(file)).catch(() => [])
      await Promise.all(
        names
          .filter((name) => name.startsWith(prefix) && /^[0-9a-f-]{36}\.tmp$/.test(name.slice(prefix.length)))
          .map((name) => rm(join(dirname(file), name), { force: true })),
      )
    }),
  )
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
export function clearLocalMemory(): Promise<LocalMemoryState> {
  return change(async () => {
    const path = localMemoryPath()
    await removeLeftovers(path, await linkedFrom(path))
    await rm(path, { force: true })
    return readLocalMemory()
  })
}
