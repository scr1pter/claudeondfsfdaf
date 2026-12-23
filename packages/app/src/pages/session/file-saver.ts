// Saves what the user types in the code editor, one queue per file. The disk also changes from outside (an
// agent, git, another program), so every save reads the file first and writes only over the text the edit was made on.
// Anything else is a conflict: the draft is kept, nothing is written, and the user's next key decides for the draft.

export type FileDisk = {
  /** Names the file among all servers and repositories. */
  key: string
  read: () => Promise<string>
  write: (text: string) => Promise<void>
  /** The text is on disk. Settles when the app has read it again. */
  saved: () => Promise<unknown> | void
}

export type FileState = {
  /** What the editor shows, once the user has typed; undefined while it shows the file as it was read. */
  draft: string | undefined
  /** The text on disk that the draft was made on. */
  base: string
}

type Owner = {
  /** How long after the last key a file is saved. */
  delay: number
  changed: (path: string, state: FileState) => void
  /** The disk has another text than the one shown, and nothing typed stands against it: read the file again. */
  outdated: (path: string) => void
  conflicted: (path: string) => void
  failed: (path: string, error: unknown) => void
  busy: (saving: boolean) => void
}

type Entry = {
  /** The editor that has the file. */
  owner: Owner
  disk: FileDisk
  base: string
  draft: string
  typed: boolean
  /** The text found on disk that the draft was not made on. */
  conflict?: string
  timer?: ReturnType<typeof setTimeout>
  queue: Promise<void>
  /** The editor has closed: what is left to save is saved, and nothing is reported back. */
  closed?: boolean
}

/**
 * Files of closed editors: with a draft that is not on disk, or a save still running. An editor that opens the file
 * takes the entry over, so there is never more than one queue for a file.
 */
const left = new Map<string, Entry>()

function dirty(entry: Entry) {
  return entry.draft !== entry.base
}

function report(path: string, entry: Entry) {
  if (entry.closed) return
  entry.owner.changed(path, { draft: entry.typed ? entry.draft : undefined, base: entry.base })
}

function enqueue(path: string, entry: Entry, job: () => Promise<void>) {
  entry.queue = entry.queue.then(job).catch((error: unknown) => entry.owner.failed(path, error))
  return entry.queue
}

function arm(path: string, entry: Entry) {
  clearTimeout(entry.timer)
  entry.timer = setTimeout(() => void save(path, entry), entry.owner.delay)
}

/** Compares the entry with what is on disk now. */
function meet(path: string, entry: Entry, text: string) {
  if (text === entry.base) {
    if (entry.conflict === undefined) return
    entry.conflict = undefined
    return arm(path, entry)
  }
  if (!dirty(entry) || text === entry.draft) {
    entry.base = text
    entry.draft = text
    entry.conflict = undefined
    // Shown from here, before the app has read the file again: the next key must land on this text.
    entry.typed = true
    report(path, entry)
    if (!entry.closed) entry.owner.outdated(path)
    return
  }
  if (entry.conflict === text) return
  entry.conflict = text
  entry.owner.conflicted(path)
}

function save(path: string, entry: Entry): Promise<void> {
  clearTimeout(entry.timer)
  entry.timer = undefined
  return enqueue(path, entry, async () => {
    if (!dirty(entry) || entry.conflict !== undefined) return
    const owner = entry.owner
    owner.busy(true)
    const after = await write(path, entry).catch((error: unknown) => {
      owner.busy(false)
      throw error
    })
    // Still busy while the app reads the file again, but the next save does not wait for that.
    void Promise.resolve(after?.read)
      .catch(() => undefined)
      .then(() => owner.busy(false))
  })
}

/** The draft to disk, unless the disk has something the user has not seen. */
async function write(path: string, entry: Entry) {
  meet(path, entry, await entry.disk.read())
  if (!dirty(entry) || entry.conflict !== undefined) return
  const text = entry.draft
  await entry.disk.write(text)
  entry.base = text
  report(path, entry)
  // Typed on meanwhile.
  if (dirty(entry) && entry.timer === undefined) void save(path, entry)
  return { read: entry.disk.saved() }
}

export type FileSaver = ReturnType<typeof createFileSaver>

export function createFileSaver(input: Owner) {
  const entries = new Map<string, Entry>()
  let running = 0
  const owner = {
    ...input,
    busy: (saving: boolean) => {
      running += saving ? 1 : -1
      input.busy(running > 0)
    },
  }

  /** The file's entry here, or the one a closed editor left. */
  const find = (path: string, disk: FileDisk) => {
    const own = entries.get(path)
    if (own) return own
    const entry = left.get(disk.key)
    if (!entry) return
    left.delete(disk.key)
    entry.closed = false
    entry.owner = owner
    entry.disk = disk
    // Said again: this editor has not told the user yet.
    entry.conflict = undefined
    entries.set(path, entry)
    report(path, entry)
    if (dirty(entry)) void save(path, entry)
    return entry
  }

  const add = (path: string, text: string, disk: FileDisk) => {
    const entry: Entry = { owner, disk, base: text, draft: text, typed: false, queue: Promise.resolve() }
    entries.set(path, entry)
    return entry
  }

  const check = (path: string) => {
    const entry = entries.get(path)
    if (!entry) return Promise.resolve()
    // Not read, nothing lost: the next save reads again, and says so if it cannot.
    return enqueue(path, entry, () =>
      entry.disk.read().then(
        (text) => meet(path, entry, text),
        () => undefined,
      ),
    )
  }

  return {
    /** The app has read the file, for the first time or again. */
    shown(path: string, text: string, disk: () => FileDisk) {
      const file = disk()
      const entry = find(path, file) ?? add(path, text, file)
      if (text === entry.base) {
        if (!entry.typed || dirty(entry)) return
        entry.typed = false
        return report(path, entry)
      }
      if (!entry.typed) {
        entry.base = text
        entry.draft = text
      }
      // A read can be older than the last save, so the disk has the word.
      void check(path)
    },
    /** The user changed the text. */
    typed(path: string, text: string) {
      const entry = entries.get(path)
      if (!entry) return
      if (entry.conflict !== undefined) {
        entry.base = entry.conflict
        entry.conflict = undefined
      }
      entry.draft = text
      entry.typed = true
      report(path, entry)
      arm(path, entry)
    },
    /** Writes a text the user asked for as a whole, such as a rename across files. */
    put(path: string, text: string, disk: () => FileDisk) {
      const file = disk()
      const entry = find(path, file) ?? add(path, text, file)
      clearTimeout(entry.timer)
      entry.timer = undefined
      // Shown before it is written: what is typed meanwhile lands on this text, and is saved in its turn.
      entry.draft = text
      entry.typed = true
      report(path, entry)
      return enqueue(path, entry, async () => {
        await entry.disk.write(text)
        entry.base = text
        entry.conflict = undefined
        report(path, entry)
        entry.disk.saved()
      })
    },
    check,
    has: (path: string) => entries.has(path),
    /** The user has text in it that is not on disk, here or left by a closed editor. */
    unsaved(path: string, disk: () => FileDisk) {
      const entry = entries.get(path) ?? left.get(disk().key)
      return entry !== undefined && dirty(entry)
    },
    /** Saves now. True when the disk has the draft. */
    async save(path: string) {
      const entry = entries.get(path)
      if (!entry) return false
      await save(path, entry)
      return !dirty(entry)
    },
    async saveAll() {
      await Promise.all([...entries].map(([path, entry]) => save(path, entry)))
    },
    /** The editor closes, or shows another repository: saves what is left and starts afresh. */
    async close() {
      const closing = [...entries]
      entries.clear()
      await Promise.all(
        closing.map(([path, entry]) => {
          entry.closed = true
          left.set(entry.disk.key, entry)
          return save(path, entry).then(() => {
            if (entry.closed && !dirty(entry) && left.get(entry.disk.key) === entry) left.delete(entry.disk.key)
          })
        }),
      )
    },
  }
}
