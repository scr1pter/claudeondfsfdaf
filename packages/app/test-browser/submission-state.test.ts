import { describe, expect, test } from "bun:test"
import { createPromptState, type ImageAttachmentPart, type Prompt } from "@/context/prompt"
import { cameInFront, createPromptSubmissionState } from "@/components/prompt-input/submission-state"
import { putBack, takePastes } from "@/components/prompt-input/submit"

const typed = (content: string): Prompt => [{ type: "text", content, start: 0, end: content.length }]
const text = (prompt: Prompt) => prompt.map((part) => ("content" in part ? part.content : "")).join("")
const image = (id: string): ImageAttachmentPart => ({
  type: "image",
  id,
  filename: `${id}.png`,
  mime: "image/png",
  dataUrl: "",
})

function sent(prompt: Prompt) {
  const box = createPromptState()
  box.set(prompt)
  const state = createPromptSubmissionState({
    target: box.capture(),
    prompt: box.current(),
    context: box.context.items().slice(),
  })
  return { box, state }
}

describe("the message box around a send", () => {
  test("is emptied, also when the editor wrote the same words again", () => {
    const { box, state } = sent(typed("deploy it"))
    box.set(typed("deploy it"))
    expect(state.clear()).toEqual({ left: undefined, used: false })
    expect(text(box.current())).toBe("")
  })

  test("keeps what was written on since Enter, without what was sent", () => {
    const { box, state } = sent(typed("deploy it"))
    box.set(typed("deploy it, but not to production"), 32)
    state.clear()
    expect(text(box.current())).toBe(", but not to production")
    expect(box.cursor()).toBe(23)
    // Refused: it reads as it did.
    const back = state.restore()
    expect(back.joined).toBe(true)
    expect(text(back.prompt)).toBe("deploy it, but not to production")
  })

  test("keeps a message that was changed in itself as it stands", () => {
    const { box, state } = sent(typed("deploy it"))
    box.set(typed("do not deploy it"))
    state.clear()
    expect(text(box.current())).toBe("do not deploy it")
    expect(text(state.restore().prompt)).toBe("deploy it\ndo not deploy it")
  })

  test("leaves a message that was refused meanwhile, and what was written behind both, without the sent one", () => {
    for (const [now, stays] of [
      ["continue with the tests\ncontinue", "continue with the tests"],
      ["continue with the tests\ncontinue and more", "continue with the tests and more"],
      ["continue with the tests\ncontinue\ncontinued", "continue with the tests\ncontinued"],
    ] as const) {
      const { box, state } = sent(typed("continue"))
      const held = typed(now.slice(now.indexOf("\n") + 1))
      cameInFront(box.capture(), held, typed(now))
      box.set(typed(now))
      state.clear()
      expect(text(box.current())).toBe(stays)
    }
  })

  test("keeps an image added since Enter, not the one that was sent", () => {
    const { box, state } = sent([...typed("look"), image("one")])
    box.set([...typed("look"), image("one"), image("two")])
    state.clear()
    expect(text(box.current())).toBe("")
    expect(box.current().flatMap((part) => (part.type === "image" ? [part.id] : []))).toEqual(["two"])
  })

  test("keeps the pills written since Enter whole and at their place", () => {
    const { box, state } = sent(typed("look at "))
    box.set([
      ...typed("look at "),
      { type: "file", path: "a.ts", content: "@a.ts", start: 8, end: 13 },
      { type: "text", content: " too", start: 13, end: 17 },
    ])
    state.clear()
    expect(box.current().map((part) => ({ ...part }))).toMatchObject([
      { type: "file", path: "a.ts", start: 0, end: 5 },
      { type: "text", content: " too", start: 5, end: 9 },
    ])
  })

  test("leaves what was written in the new session's box before the draft's was emptied", () => {
    for (const written of ["first task", "first task, quickly"]) {
      const { box, state } = sent(typed("first task"))
      const session = createPromptState()
      state.retarget(session.capture())
      session.set(typed("second task"))
      box.set(typed(written))
      state.clear()
      state.carry()
      expect(text(box.current())).toBe("")
      expect(text(session.current())).toBe(written === "first task" ? "second task" : "second task\n, quickly")
    }
  })

  test("does not carry a command into the new session, and leaves what stands there", () => {
    const { box, state } = sent(typed("ls"))
    const session = createPromptState()
    state.retarget(session.capture())
    session.set(typed("second task"))
    box.set(typed("rm -r build"))
    const cleared = state.clear({ keep: false })
    expect(text(cleared.left!)).toBe("rm -r build")
    expect(cleared.used).toBe(true)
    expect(text(box.current())).toBe("")
    expect(text(session.current())).toBe("second task")
  })

  test("gives the new session what was written while it was made, once", () => {
    const { box, state } = sent(typed("deploy it"))
    const next = createPromptState()
    box.set(typed("and tell me when"))
    box.context.add({ type: "file", path: "later.ts" })
    state.retarget(next.capture())
    state.clear()
    // They stand where the person writes until the session's page is drawn.
    expect(text(box.current())).toBe("and tell me when")
    expect(state.carry()).toBe(true)
    expect(state.carry()).toBe(false)
    expect(text(next.current())).toBe("and tell me when")
    expect(next.context.items().map((item) => item.path)).toEqual(["later.ts"])
    expect(text(box.current())).toBe("")
  })

  test("gets a refused message back, in front of newer words and with images last", () => {
    const { box, state } = sent([...typed("deploy it"), image("one")])
    state.clear()
    box.set(typed("and tell me when"))
    const back = state.restore()
    expect(back.joined).toBe(true)
    expect(text(back.prompt)).toBe("deploy it\nand tell me when")
    expect(back.prompt.at(-1)).toMatchObject({ type: "image", id: "one" })
    const inline = back.prompt.flatMap((part) => ("content" in part ? [part] : []))
    expect(inline.every((part) => part.end - part.start === part.content.length)).toBe(true)
    expect(inline.slice(1).every((part, index) => part.start === inline[index]!.end)).toBe(true)
  })

  test("gets a refused message back as it was when nothing was written", () => {
    const { state } = sent(typed("deploy it"))
    state.clear()
    const back = state.restore()
    expect(back.joined).toBeUndefined()
    expect(back.prompt).toEqual(typed("deploy it"))
  })
})

describe("the message box when a message is taken back", () => {
  const first = typed("rename the badge")
  const second = typed("then run the tests")
  const held = [first, second]

  test("an empty box holds the message, and makes room for the one before it", () => {
    const box = createPromptState()
    putBack(box, second, [])
    expect(box.current()).toEqual(second)
    putBack(box, first, held)
    expect(box.current()).toEqual(first)
    putBack(box, undefined, held)
    expect(box.dirty()).toBe(false)
  })

  test("words that were not sent stay behind each message, and when all are restored", () => {
    const box = createPromptState()
    box.set([...typed("and the docs"), image("own")])
    putBack(box, second, [])
    expect(text(box.current())).toBe("then run the tests\nand the docs")
    putBack(box, first, held)
    expect(text(box.current())).toBe("rename the badge\nand the docs")
    expect(box.cursor()).toBe(text(box.current()).length)
    putBack(box, undefined, held)
    expect(text(box.current())).toBe("and the docs")
    expect(box.current().at(-1)).toMatchObject({ type: "image", id: "own" })
  })

  test("a message changed in the box is the person's own by then", () => {
    const box = createPromptState()
    putBack(box, second, [])
    box.set(typed("then run the tests of the app"))
    putBack(box, first, held)
    expect(text(box.current())).toBe("rename the badge\nthen run the tests of the app")
  })

  test("an image goes with its message, and one of the person's own stays", () => {
    const box = createPromptState()
    const pictured = [...second, image("sent")]
    putBack(box, pictured, [])
    putBack(box, first, [first, pictured])
    expect(box.current()).toEqual(first)
    box.set([...typed(""), image("own")])
    putBack(box, pictured, [])
    putBack(box, first, [first, pictured])
    expect(text(box.current())).toBe("rename the badge")
    expect(box.current().flatMap((part) => (part.type === "image" ? [part.id] : []))).toEqual(["own"])
  })

  test("a message that ends in empty lines still makes room", () => {
    const box = createPromptState()
    putBack(box, typed("then run the tests\n\n"), [])
    box.set(typed("then run the tests"))
    putBack(box, first, [first, typed("then run the tests\n\n")])
    expect(box.current()).toEqual(first)
  })

  test("a terminal command shares the box with no message and stays; a terminal box without one takes the message", () => {
    const box = createPromptState()
    box.set(typed("npm publish"))
    box.setShell(true)
    putBack(box, undefined, held)
    putBack(box, second, held)
    expect(text(box.current())).toBe("npm publish")
    expect(box.shell()).toBe(true)
    box.reset()
    box.setShell(true)
    putBack(box, second, held)
    expect(box.current()).toEqual(second)
    expect(box.shell()).toBe(false)
  })

  test("a command that ran in the terminal comes back for the terminal, and makes room as a message does", () => {
    const box = createPromptState()
    const blank = typed("")
    putBack(box, blank, [], [], { command: "npm test", before: [] })
    expect(text(box.current())).toBe("npm test")
    expect(box.shell()).toBe(true)
    // The message before it, then the command again, then nothing.
    const before = ["npm test"]
    putBack(box, first, [first, blank], [], { before })
    expect(box.current()).toEqual(first)
    expect(box.shell()).toBe(false)
    putBack(box, blank, [first, blank], [], { command: "npm test", before })
    expect(text(box.current())).toBe("npm test")
    expect(box.shell()).toBe(true)
    putBack(box, undefined, [first, blank], [], { before })
    expect(box.dirty()).toBe(false)
    expect(box.terminal()).toBe(false)
  })

  test("a command taken back never joins words of one's own, nor takes the place of another command", () => {
    const box = createPromptState()
    putBack(box, first, [])
    box.set(typed("rename the badge\nand the docs"))
    putBack(box, typed(""), [first, typed("")], [], { command: "npm test", before: ["npm test"] })
    expect(text(box.current())).toBe("and the docs")
    expect(box.shell()).toBe(false)
    box.set(typed("npm publish"))
    box.setShell(true)
    putBack(box, typed(""), [first, typed("")], [], { command: "npm test", before: ["npm test"] })
    expect(text(box.current())).toBe("npm publish")
    expect(box.shell()).toBe(true)
  })

  test("a picture of one's own waits beside a command that is taken back, and beside the message before it", () => {
    const box = createPromptState()
    box.set([...typed(""), image("own")])
    putBack(box, typed(""), [], [], { command: "npm test", before: [] })
    expect(text(box.current())).toBe("npm test")
    expect(box.shell()).toBe(true)
    expect(box.current().at(-1)).toMatchObject({ type: "image", id: "own" })
    putBack(box, first, [first], [], { before: ["npm test"] })
    expect(text(box.current())).toBe("rename the badge")
    expect(box.shell()).toBe(false)
    expect(box.current().at(-1)).toMatchObject({ type: "image", id: "own" })
  })

  test("what was pasted into the message is still marked beside words of one's own", () => {
    const box = createPromptState()
    box.set(typed("and the docs"))
    const words = "Sort this log: Error at line 5 of build.ts"
    const part = { type: "text" as const, text: words, metadata: { "vector.pasted": [[15, 42]] } }
    putBack(box, typed(words), [], [part])
    expect(takePastes(box, text(box.current()))).toEqual([[15, 42]])
  })
})
