import { describe, expect, test } from "bun:test"
import { CommandMarks } from "@vectordevai/core/pty/command-marks"

const nonce = "0123456789abcdef"
const start = (command: string, cwd = "/work", sure = 1) => `\x1b]633;${nonce};C;${command};${cwd};${sure}\x07`
const end = (code: number) => `\x1b]633;${nonce};D;${code}\x07`
const stream = `$ npm test\r\n${start("npm test")}boom\r\n${end(1)}$ `
const read = [
  "$ npm test\r\n",
  { type: "start" as const, command: "npm test", cwd: "/work", sure: true },
  "boom\r\n",
  { type: "end" as const, exitCode: 1 },
  "$ ",
]

// Text pieces that follow each other are one stretch of output, however the chunks fell.
const merged = (pieces: CommandMarks.Piece[]) =>
  pieces.reduce<CommandMarks.Piece[]>((all, piece) => {
    const last = all.at(-1)
    if (typeof piece !== "string" || typeof last !== "string") return [...all, piece]
    return [...all.slice(0, -1), last + piece]
  }, [])

describe("command marks", () => {
  test("come out of the output in order, and the output is left without them", () => {
    expect(CommandMarks.reader(nonce).push(stream)).toEqual(read)
  })

  test("are read wherever a chunk ends", () => {
    for (let at = 1; at < stream.length; at++) {
      const reader = CommandMarks.reader(nonce)
      expect(merged([...reader.push(stream.slice(0, at)), ...reader.push(stream.slice(at))])).toEqual(read)
      expect(reader.rest()).toBe("")
    }
    const reader = CommandMarks.reader(nonce)
    expect(merged([...stream].flatMap((char) => reader.push(char)))).toEqual(read)
  })

  test("bring the command and folder back as they were", () => {
    const pieces = CommandMarks.reader(nonce).push(
      start("echo 'a\\x3b b' \\\\ c\\x0adone \\\\x3b \\x1b\\x07", "/a\\x3bb", 0),
    )
    expect(pieces).toEqual([
      { type: "start", command: "echo 'a; b' \\ c\ndone \\x3b \x1b\x07", cwd: "/a;b", sure: false },
    ])
  })

  test("of another program pass through untouched", () => {
    const others = "\x1b]133;D;1\x07\x1b]633;D;1\x07\x1b]633;C\x07\x1b]633;ffff;D;1\x07"
    expect(merged(CommandMarks.reader(nonce).push(others))).toEqual([others])
  })

  test("output that only starts like a mark is not lost", () => {
    const reader = CommandMarks.reader(nonce)
    expect(reader.push("text\x1b]633;0123")).toEqual(["text"])
    expect(merged(reader.push("no\r\n"))).toEqual(["\x1b]633;0123no\r\n"])
    expect(reader.push("end\x1b")).toEqual(["end"])
    expect(reader.rest()).toBe("\x1b")
    const endless = `\x1b]633;${nonce};C;${"x".repeat(70_000)}`
    expect(merged(reader.push(endless))).toEqual([endless])
  })
})
