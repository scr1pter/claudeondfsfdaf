import { randomUUID } from "node:crypto"
import { constants, type Stats } from "node:fs"
import {
  access,
  chmod,
  chown,
  lstat,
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
  type FileHandle,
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

/** What the file says, once a save that a crash cut short is finished. The app asks at its start too. */
export function readLocalMemory(): Promise<LocalMemoryState> {
  return change(read)
}

async function read(): Promise<LocalMemoryState> {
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

// One at a time, so two windows that save together cannot both find the file as they opened it, a save under way when the
// person erases the file cannot bring it back, and no read takes a save under way for one that was cut short.
let changing: Promise<unknown> = Promise.resolve()

function change(run: () => Promise<LocalMemoryState>) {
  const changed = changing.then(() => finishSave().catch(() => undefined)).then(run)
  changing = changed.catch(() => undefined)
  return changed
}

/**
 * Saves the file, unless it is no longer `expected`: what the editor showed when the person began. Another window, an
 * editor or the person's own sync may have written it meanwhile, and that text is theirs too.
 */
export function writeLocalMemory(content: string, expected?: string): Promise<LocalMemoryState> {
  return change(async () => {
    const current = await read()
    if (expected !== undefined && current.content !== expected) return { ...current, conflict: true }
    const target = await linkedFrom(current.path)
    await removeLeftovers(current.path, target).catch(() => undefined)
    const crlf = current.content.includes("\r\n") && !/(^|[^\r])\n/.test(current.content)
    const bytes = Buffer.from(crlf ? content.replace(/\r?\n/g, "\r\n") : content)
    if (!current.exists) {
      await mkdir(dirname(target), { recursive: true })
      await replace(target, bytes)
      return read()
    }
    // Taking its place would go past a file the person made read-only.
    await access(target, constants.W_OK)
    const info = await stat(target)
    const inPlace = () => writeOver(target, bytes, Buffer.from(current.content), current.path)
    // A file with a second name (a hard link) would lose it to a new one.
    await (info.nlink > 1
      ? inPlace()
      : replace(target, bytes, info).catch((error: NodeJS.ErrnoException) => {
          if (!IRREPLACEABLE.has(error.code ?? "")) throw error
          return inPlace()
        }))
    return read()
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
// the old text goes back. Killed on the way it would hold the new text's beginning and the old one's rest, so both texts
// wait beside MEMORY.md until the new one is on the disk, and `finishSave` uses them. A folder that takes no new file has
// no place for them: a kill in that moment leaves the mixture there. Emptying the file first would leave less, not more.
async function writeOver(target: string, bytes: Buffer, old: Buffer, path: string) {
  const both = `${path}.${randomUUID()}.save`
  await writeFile(both, JSON.stringify([old.toString(), bytes.toString()]), { mode: 0o600, flush: true }).catch(
    async (error: NodeJS.ErrnoException) => {
      await rm(both, { force: true }).catch(() => undefined)
      if (!IRREPLACEABLE.has(error.code ?? "")) throw error
    },
  )
  const done = () => rm(both, { force: true }).catch(() => undefined)
  // A save that failed must not be made later all the same: the texts stay only for a file that holds a mixture. One
  // that another program keeps Vector from opening was not touched, and may not be readable either.
  const handle = await open(target, "r+").catch(async (error) => {
    await done()
    throw error
  })
  await fill(handle, bytes).catch(async (error) => {
    const whole = await put(target, old).then(
      () => true,
      () =>
        readFile(target).then(
          (now) => now.equals(old),
          () => false,
        ),
    )
    if (whole) await done()
    throw error
  })
  await done()
}

async function put(target: string, text: Uint8Array) {
  await fill(await open(target, "r+"), text)
}

async function fill(handle: FileHandle, text: Uint8Array) {
  try {
    await handle.writeFile(text)
    await handle.truncate(text.byteLength)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

// Finishes a save that was killed while it wrote over the file, unless the file says anything that save did not leave: a
// person who changed or deleted it since then has the last word. What cannot be finished now waits for the next time.
async function finishSave() {
  const path = localMemoryPath()
  for (const both of (await leftovers(path)).filter((file) => file.endsWith(".save"))) {
    const texts = await readFile(both, "utf8").then(textsOf)
    const target = await linkedFrom(path)
    const info = await stat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined
      throw error
    })
    if (texts && info?.isFile() && isBetween(await readFile(target), texts.old, texts.next))
      await put(target, texts.next)
    await rm(both, { force: true })
  }
}

// Nothing, when the kill came before both texts were written: the file itself is untouched then.
function textsOf(text: string) {
  try {
    const both: unknown = JSON.parse(text)
    if (!Array.isArray(both) || typeof both[0] !== "string" || typeof both[1] !== "string") return undefined
    return { old: Buffer.from(both[0]), next: Buffer.from(both[1]) }
  } catch {
    return undefined
  }
}

/** Whether writing `next` over `old` passes through `now`: every byte is one of theirs at its place. */
function isBetween(now: Uint8Array, old: Uint8Array, next: Uint8Array) {
  const possible =
    now.length === old.length || now.length === next.length || (now.length > old.length && now.length < next.length)
  return possible && now.every((byte, index) => byte === next[index] || byte === old[index])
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

// A save that a crash cut short leaves its text beside the file, under the name `replace` or `writeOver` gave it.
async function removeLeftovers(...files: string[]) {
  await Promise.all([...new Set(files)].map(async (file) => Promise.all((await leftovers(file)).map(erase))))
}

async function leftovers(file: string) {
  const prefix = `${basename(file)}.`
  const names = await readdir(dirname(file)).catch(() => [])
  return names
    .filter((name) => name.startsWith(prefix) && /^[0-9a-f-]{36}\.(tmp|save)$/.test(name.slice(prefix.length)))
    .map((name) => join(dirname(file), name))
}

// A folder that gives up no file still lets the file be emptied. Not one with another name or place, by a link: that is
// the person's own, and an erase leaves it alone elsewhere too.
async function erase(file: string) {
  await rm(file, { force: true }).catch(async (error: NodeJS.ErrnoException) => {
    if (!IRREPLACEABLE.has(error.code ?? "")) throw error
    const info = await lstat(file)
    if (!info.isFile() || info.nlink > 1) throw error
    await put(file, new Uint8Array())
  })
}

// Shown and saved only as the text it is: read loosely, a file in another encoding would lose its letters on a save.
function decode(bytes: Buffer) {
  const content = bytes.toString("utf8")
  if (content.includes("\0") || !Buffer.from(content).equals(bytes))
    throw new Error("Your memory file is not UTF-8 text. Save it as UTF-8 in an editor, then open it here again.")
  return content
}

// Deletes the file rather than retaining an empty memory file, wherever its folder allows it. This is an
// application-level delete, not a promise of secure erasure from storage media
// or backups.
export function clearLocalMemory(): Promise<LocalMemoryState> {
  return change(async () => {
    const path = localMemoryPath()
    const target = await linkedFrom(path)
    // The file first: when that is refused, nothing was erased, and the page says so.
    await erase(path)
    await removeLeftovers(path, target)
    return read()
  })
}
