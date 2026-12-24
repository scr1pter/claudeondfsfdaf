import { describe, expect, test } from "bun:test"
import { createFileSaver } from "./file-saver"

/** Waits in small steps: on a busy machine a timer that another one starts still gets its turn. */
const wait = async (ms: number) => {
  for (const step of Array(Math.ceil(ms / 5)).fill(5)) await new Promise((resolve) => setTimeout(resolve, step))
}

let count = 0

function setup(start: Record<string, string> = { a: "base" }) {
  const disk = new Map(Object.entries(start))
  const writes: [string, string][] = []
  const slow = { write: 0, read: 0, fail: false }
  const seen = {
    conflicts: [] as string[],
    useDisk: () => {},
    failures: 0,
    outdated: 0,
    drafts: new Map<string, string | undefined>(),
  }
  const saver = createFileSaver({
    delay: 20,
    changed: (path, state) => seen.drafts.set(path, state.draft),
    outdated: () => (seen.outdated += 1),
    conflicted: (path, useDisk) => {
      seen.conflicts.push(path)
      seen.useDisk = useDisk
    },
    failed: () => (seen.failures += 1),
    busy: () => undefined,
  })
  const name = `${(count += 1)}`
  const file = (path: string) => () => ({
    key: `${name}/${path}`,
    read: async () => {
      await wait(slow.read)
      return disk.get(path) ?? ""
    },
    write: async (text: string) => {
      const delay = slow.write
      slow.write = 0
      await wait(delay)
      if (slow.fail) throw new Error("no")
      disk.set(path, text)
      writes.push([path, text])
    },
    saved: () => undefined,
  })
  for (const path of disk.keys()) saver.shown(path, disk.get(path)!, file(path))
  const reopen = () => {
    const next = createFileSaver({
      delay: 20,
      changed: (path, state) => seen.drafts.set(path, state.draft),
      outdated: () => undefined,
      conflicted: (path) => seen.conflicts.push(path),
      failed: () => undefined,
      busy: () => undefined,
    })
    for (const path of disk.keys()) next.shown(path, disk.get(path)!, file(path))
    return next
  }
  return { disk, writes, slow, seen, saver, file, reopen }
}

describe("file saver", () => {
  test("saves once after the last key, and writes nothing that was not typed", async () => {
    const it = setup({ a: "base", b: "other" })
    it.saver.typed("a", "base1")
    it.saver.typed("a", "base12")
    await it.saver.check("b")
    expect(await it.saver.save("b")).toBe(true)
    expect(await it.saver.save("not open")).toBe(false)
    await wait(60)
    expect(it.writes).toEqual([["a", "base12"]])
  })

  test("two files typed in quickly are both saved", async () => {
    const it = setup({ a: "base", b: "other" })
    it.saver.typed("a", "a1")
    it.saver.typed("b", "b1")
    await wait(60)
    expect(Object.fromEntries(it.disk)).toEqual({ a: "a1", b: "b1" })
  })

  test("an outside change under a draft is never written over, and is announced once", async () => {
    const it = setup()
    it.saver.typed("a", "mine")
    it.disk.set("a", "theirs")
    await wait(60)
    expect(await it.saver.save("a")).toBe(false)
    await it.saver.check("a")
    expect(it.disk.get("a")).toBe("theirs")
    expect(it.seen.conflicts).toEqual(["a"])
    // The user types on: their text goes over the one they were told about, but not over a third one.
    it.saver.typed("a", "mine!")
    it.disk.set("a", "a third")
    await wait(60)
    expect(it.disk.get("a")).toBe("a third")
    expect(it.seen.conflicts).toEqual(["a", "a"])
    it.saver.typed("a", "mine!!")
    await wait(60)
    expect(it.disk.get("a")).toBe("mine!!")
  })

  test("an outside change right after a save is taken over", async () => {
    const it = setup()
    it.saver.typed("a", "mine")
    await it.saver.save("a")
    it.disk.set("a", "theirs")
    it.saver.shown("a", "theirs", it.file("a"))
    await wait(40)
    expect(it.disk.get("a")).toBe("theirs")
    expect(it.seen.drafts.get("a")).toBe("theirs")
    expect(it.seen.conflicts).toEqual([])
  })

  test("a text saved long ago and put back from outside counts as an outside change", async () => {
    const it = setup()
    it.saver.typed("a", "first")
    await it.saver.save("a")
    it.disk.set("a", "agent")
    await it.saver.check("a")
    it.saver.typed("a", "agent and me")
    it.disk.set("a", "first")
    await wait(60)
    expect(it.disk.get("a")).toBe("first")
    expect(it.seen.conflicts).toEqual(["a"])
  })

  test("the editor's own save read back, early or late, is no conflict and brings no old text back", async () => {
    const it = setup()
    it.slow.read = 10
    it.saver.typed("a", "one")
    await it.saver.save("a")
    it.saver.typed("a", "one two")
    it.saver.shown("a", "one", it.file("a"))
    await wait(80)
    it.saver.shown("a", "base", it.file("a"))
    await wait(40)
    expect(it.disk.get("a")).toBe("one two")
    expect(it.seen.drafts.get("a")).toBe("one two")
    expect(it.seen.conflicts).toEqual([])
  })

  test("saves of one file never overlap, so a slow old one cannot win", async () => {
    const it = setup()
    it.slow.write = 50
    it.saver.typed("a", "old")
    const first = it.saver.save("a")
    await wait(5)
    it.saver.typed("a", "old new")
    await Promise.all([first, it.saver.close()])
    expect(it.writes.at(-1)).toEqual(["a", "old new"])
  })

  test("typing back to the first text while a save runs is saved too", async () => {
    const it = setup()
    it.slow.write = 30
    it.saver.typed("a", "x")
    const first = it.saver.save("a")
    await wait(5)
    it.saver.typed("a", "base")
    await first
    await wait(60)
    expect(it.disk.get("a")).toBe("base")
  })

  test("closing saves every draft, but not over an outside change", async () => {
    const it = setup({ a: "base", b: "other" })
    it.saver.typed("a", "a1")
    it.saver.typed("b", "b1")
    it.disk.set("b", "theirs")
    await it.saver.close()
    expect(Object.fromEntries(it.disk)).toEqual({ a: "a1", b: "theirs" })
    expect(it.seen.conflicts).toEqual(["b"])
  })

  test("an outside change found by a check is shown before the next key", async () => {
    const it = setup()
    it.disk.set("a", "theirs")
    await it.saver.check("a")
    expect(it.seen.drafts.get("a")).toBe("theirs")
    // Read again by the app: it shows the file itself once more.
    it.saver.shown("a", "theirs", it.file("a"))
    expect(it.seen.drafts.get("a")).toBeUndefined()
  })

  test("a second outside change during a conflict is announced too", async () => {
    const it = setup()
    it.saver.typed("a", "mine")
    it.disk.set("a", "theirs")
    await it.saver.save("a")
    it.disk.set("a", "third")
    await it.saver.check("a")
    expect(it.seen.conflicts).toEqual(["a", "a"])
  })

  test("a draft in conflict when the editor closes is there when it opens again", async () => {
    const it = setup()
    it.saver.typed("a", "mine")
    it.disk.set("a", "theirs")
    await it.saver.close()
    it.seen.conflicts.length = 0
    const again = it.reopen()
    await wait(40)
    expect(it.disk.get("a")).toBe("theirs")
    expect(it.seen.drafts.get("a")).toBe("mine")
    expect(it.seen.conflicts).toEqual(["a"])
    again.typed("a", "mine, on purpose")
    await wait(60)
    expect(it.disk.get("a")).toBe("mine, on purpose")
    await again.close()
    it.disk.set("a", "later")
    it.seen.drafts.clear()
    it.reopen()
    await wait(40)
    expect(it.seen.drafts.get("a")).toBeUndefined()
  })

  test("a file opened again while its last save runs keeps one queue", async () => {
    const it = setup()
    it.saver.typed("a", "mine")
    it.slow.write = 60
    void it.saver.close()
    await wait(10)
    const again = it.reopen()
    again.typed("a", "mine2")
    await wait(150)
    expect(it.writes.map((item) => item[1])).toEqual(["mine", "mine2"])
    expect(it.seen.conflicts).toEqual([])
  })

  test("a draft left by a closed editor counts as unsaved before its file is opened", async () => {
    const it = setup()
    it.saver.typed("a", "mine")
    it.disk.set("a", "theirs")
    await it.saver.close()
    expect(it.saver.unsaved("a", it.file("a"))).toBe(true)
    expect(it.saver.unsaved("b", it.file("b"))).toBe(false)
  })

  test("a rename still being written shows in an editor opened meanwhile", async () => {
    const it = setup()
    it.slow.write = 40
    const put = it.saver.put("a", "renamed", it.file("a"))
    void it.saver.close()
    const again = it.reopen()
    expect(it.seen.drafts.get("a")).toBe("renamed")
    again.typed("a", "renamed and typed")
    await put
    await wait(120)
    expect(it.disk.get("a")).toBe("renamed and typed")
    expect(it.seen.conflicts).toEqual([])
  })

  test("a check that cannot read the file says nothing, and the next save still works", async () => {
    const it = setup()
    const read = { fail: true }
    const disk = () => ({
      ...it.file("c")(),
      read: () => (read.fail ? Promise.reject(new Error("no")) : Promise.resolve("start")),
    })
    it.saver.shown("c", "start", disk)
    await it.saver.check("c")
    expect(it.seen.failures).toBe(0)
    read.fail = false
    it.saver.typed("c", "typed")
    expect(await it.saver.save("c")).toBe(true)
    expect(it.disk.get("c")).toBe("typed")
  })

  test("busy lasts until the app has read the saved file again, and does not hold the next save", async () => {
    const busy: boolean[] = []
    const written: string[] = []
    const saver = createFileSaver({
      delay: 5,
      changed: () => undefined,
      outdated: () => undefined,
      conflicted: () => undefined,
      failed: () => undefined,
      busy: (on) => busy.push(on),
    })
    saver.shown("a", "base", () => ({
      key: "busy/a",
      read: async () => written.at(-1) ?? "base",
      write: async (text) => void written.push(text),
      saved: () => wait(60),
    }))
    saver.typed("a", "one")
    await saver.save("a")
    expect(busy).toEqual([true])
    saver.typed("a", "two")
    await saver.save("a")
    expect(written).toEqual(["one", "two"])
    await wait(90)
    expect(busy.at(-1)).toBe(false)
  })

  test("a failed save is said, keeps the draft, and the next key tries again", async () => {
    const it = setup()
    it.slow.fail = true
    it.saver.typed("a", "mine")
    expect(await it.saver.save("a")).toBe(false)
    expect(it.seen.failures).toBe(1)
    it.slow.fail = false
    it.saver.typed("a", "mine too")
    await wait(60)
    expect(it.disk.get("a")).toBe("mine too")
  })

  test("text typed while a rename waits its turn is kept", async () => {
    const it = setup()
    it.slow.read = 30
    void it.saver.check("a")
    const put = it.saver.put("a", "renamed", it.file("a"))
    it.saver.typed("a", "renamed and typed")
    await put
    await wait(120)
    expect(it.disk.get("a")).toBe("renamed and typed")
  })

  test("a rename writes its text, also over a draft", async () => {
    const it = setup()
    it.saver.typed("a", "draft")
    await it.saver.put("a", "renamed", it.file("a"))
    await wait(40)
    expect(it.writes).toEqual([["a", "renamed"]])
  })

  test("taking back what was typed after a conflict shows the disk's text and writes nothing", async () => {
    const it = setup()
    it.saver.typed("a", "base1")
    it.saver.typed("a", "base12")
    it.disk.set("a", "agent")
    await it.saver.save("a")
    expect(it.seen.conflicts).toEqual(["a"])
    // Undo, one step at a time: the first already answers the conflict.
    it.saver.typed("a", "base1")
    it.saver.typed("a", "base")
    expect(it.seen.drafts.get("a")).toBe("base")
    await wait(60)
    expect(it.seen.drafts.get("a")).toBe("agent")
    expect(it.writes).toEqual([])
    // And the next key lands on it.
    it.saver.typed("a", "agent!")
    await wait(60)
    expect(it.disk.get("a")).toBe("agent!")
  })

  test("the version on disk can be asked for, before and after the draft was saved over it", async () => {
    const it = setup()
    it.saver.typed("a", "mine")
    it.disk.set("a", "agent")
    await it.saver.save("a")
    it.seen.useDisk()
    await wait(60)
    expect(it.seen.drafts.get("a")).toBe("agent")
    expect(it.writes).toEqual([])

    it.saver.typed("a", "mine")
    it.disk.set("a", "agent again")
    await it.saver.save("a")
    it.saver.typed("a", "mine!")
    await wait(60)
    expect(it.disk.get("a")).toBe("mine!")
    it.seen.useDisk()
    await wait(60)
    expect(it.disk.get("a")).toBe("agent again")
  })

  test("text that cannot be saved is reported once, and tried again when it changes, when asked, or on retry", async () => {
    const it = setup({ a: "base", b: "other" })
    it.slow.fail = true
    it.saver.typed("a", "base1")
    await wait(60)
    for (let index = 0; index < 4; index += 1) await it.saver.sync()
    expect(it.seen.failures).toBe(1)
    it.saver.typed("a", "base12")
    await wait(60)
    expect(it.seen.failures).toBe(1)
    await it.saver.save("a")
    expect(it.seen.failures).toBe(2)
    it.slow.fail = false
    await it.saver.sync()
    expect(it.disk.get("a")).toBe("base")
    await it.saver.retry()
    expect(it.disk.get("a")).toBe("base12")
  })

  test("a sync for one file leaves the others to their own time", async () => {
    const it = setup({ a: "base", b: "other" })
    it.saver.typed("a", "base1")
    it.saver.typed("b", "other1")
    await it.saver.sync("a")
    expect(it.writes).toEqual([["a", "base1"]])
  })

  test("back at the start after a save over the other text, the user is asked and their work can be redone", async () => {
    const it = setup()
    it.saver.typed("a", "base1")
    it.disk.set("a", "agent")
    await it.saver.save("a")
    it.saver.typed("a", "base1 and an hour of work")
    await wait(60)
    expect(it.disk.get("a")).toBe("base1 and an hour of work")
    it.saver.typed("a", "base")
    await wait(60)
    expect(it.seen.conflicts).toEqual(["a", "a"])
    expect(it.seen.drafts.get("a")).toBe("base")
    it.saver.typed("a", "base1 and an hour of work")
    await wait(60)
    expect(it.disk.get("a")).toBe("base1 and an hour of work")
    it.saver.typed("a", "base")
    await wait(60)
    it.seen.useDisk()
    await wait(60)
    expect(it.disk.get("a")).toBe("agent")
  })

  test("taken back over two conflicts before any save, the last text from outside is shown", async () => {
    const it = setup()
    it.saver.typed("a", "base1")
    it.disk.set("a", "agent")
    await it.saver.save("a")
    it.saver.typed("a", "base12")
    it.disk.set("a", "agent again")
    await it.saver.save("a")
    it.saver.typed("a", "base1")
    it.saver.typed("a", "base")
    await wait(60)
    expect(it.seen.drafts.get("a")).toBe("agent again")
    expect(it.disk.get("a")).toBe("agent again")
  })

  test("a failure is said again once its text was taken back, and when the editor closes with text left", async () => {
    const it = setup()
    it.slow.fail = true
    it.saver.typed("a", "base1")
    await wait(60)
    expect(it.seen.failures).toBe(1)
    it.saver.typed("a", "base")
    await wait(60)
    it.saver.typed("a", "a long text")
    await wait(60)
    expect(it.seen.failures).toBe(2)
    await it.saver.close()
    expect(it.seen.failures).toBe(3)
  })
})
