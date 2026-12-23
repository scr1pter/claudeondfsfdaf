// Saves what the user types in the Signature code editor, one queue per file. The disk also changes from outside (an
// agent, git, another program), so every save reads the file first and writes only over the text the edit was made on.
// Anything else is a conflict: the draft is kept, nothing is written, and the user's next key decides for the draft.

export type FileDisk = {
  /** Names the file among all repositories. */
  key: string
  read: () => Promise<string>
  write: (text: string) => Promise<void>
  /** The text is on disk. */
  saved: () => void
}

export type FileState = {
  /** What the editor shows, once the user has typed; undefined while it shows the file as it was read. */
  draft: string | undefined
  /** The text on disk that the draft was made on. */
  base: string
}

/** Drafts that were not on disk when their editor closed. They come back when the file is opened again. */
const unsaved = new Map<string, { draft: string; base: string }>()

type Entry = {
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

export type FileSaver = ReturnType<typeof createFileSaver>

export function createFileSaver(input: {
  /** How long after the last key a file is saved. */
  delay: number
  changed: (path: string, state: FileState) => void
  /** The disk has another text than the one shown, and nothing typed stands against it: read the file again. */
  outdated: (path: string) => void
  conflicted: (path: string) => void
  failed: (path: string, error: unknown) => void
  busy: (saving: boolean) => void
}) {
  const entries = new Map<string, Entry>()
  let running = 0

  const report = (path: string, entry: Entry) => {
    if (entry.closed) return
    input.changed(path, { draft: entry.typed ? entry.draft : undefined, base: entry.base })
  }
  const dirty = (entry: Entry) => entry.draft !== entry.base

  const enqueue = (path: string, entry: Entry, job: () => Promise<void>) => {
    entry.queue = entry.queue.then(job).catch((error: unknown) => input.failed(path, error))
    return entry.queue
  }

  const arm = (path: string, entry: Entry) => {
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => void save(path, entry), input.delay)
  }

  /** Compares the entry with what is on disk now. */
  const meet = (path: string, entry: Entry, text: string) => {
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
      if (!entry.closed) input.outdated(path)
      return
    }
    if (entry.conflict === text) return
    entry.conflict = text
    input.conflicted(path)
  }

  const save = (path: string, entry: Entry) => {
    clearTimeout(entry.timer)
    entry.timer = undefined
    return enqueue(path, entry, async () => {
      if (!dirty(entry) || entry.conflict !== undefined) return
      running += 1
      input.busy(true)
      try {
        meet(path, entry, await entry.disk.read())
        if (!dirty(entry) || entry.conflict !== undefined) return
        const text = entry.draft
        await entry.disk.write(text)
        entry.base = text
        report(path, entry)
        entry.disk.saved()
        // Typed on meanwhile.
        if (dirty(entry) && entry.timer === undefined) void save(path, entry)
      } finally {
        running -= 1
        input.busy(running > 0)
      }
    })
  }

  const check = (path: string) => {
    const entry = entries.get(path)
    if (!entry) return Promise.resolve()
    return enqueue(path, entry, async () => meet(path, entry, await entry.disk.read()))
  }

  return {
    /** The app has read the file, for the first time or again. */
    shown(path: string, text: string, disk: () => FileDisk) {
      const entry = entries.get(path)
      if (!entry) {
        const file = disk()
        const left = unsaved.get(file.key)
        unsaved.delete(file.key)
        const opened = {
          disk: file,
          base: left?.base ?? text,
          draft: left?.draft ?? text,
          typed: left !== undefined,
          queue: Promise.resolve(),
        }
        entries.set(path, opened)
        if (!left) return
        report(path, opened)
        void save(path, opened)
        return
      }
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
      const entry = entries.get(path) ?? {
        disk: disk(),
        base: text,
        draft: text,
        typed: false,
        queue: Promise.resolve(),
      }
      entries.set(path, entry)
      clearTimeout(entry.timer)
      entry.timer = undefined
      const before = entry.draft
      return enqueue(path, entry, async () => {
        await entry.disk.write(text)
        entry.base = text
        entry.conflict = undefined
        // Typed on meanwhile: that stays the draft, and is saved in its turn.
        if (entry.draft === before) entry.draft = text
        entry.typed = true
        report(path, entry)
        entry.disk.saved()
      })
    },
    check,
    has: (path: string) => entries.has(path),
    /** The user has text in it that is not on disk. */
    unsaved(path: string) {
      const entry = entries.get(path)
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
      const left = [...entries]
      entries.clear()
      await Promise.all(
        left.map(([path, entry]) => {
          entry.closed = true
          if (!dirty(entry)) return
          const kept = { draft: entry.draft, base: entry.base }
          unsaved.set(entry.disk.key, kept)
          return save(path, entry).then(() => {
            // Opened again meanwhile: the new editor has taken it over.
            if (!dirty(entry) && unsaved.get(entry.disk.key) === kept) unsaved.delete(entry.disk.key)
          })
        }),
      )
    },
  }
}
