import { describe, expect, test } from "bun:test"
import { VisibleText } from "@vectordevai/core/pty/visible-text"

const size = { cols: 20, rows: 6 }
const lines = (raw: string) => VisibleText.lines(raw, size)

describe("the text a terminal shows for raw output", () => {
  test("drops colours, titles, links and other control strings", () => {
    expect(lines("\x1b[1;31mred\x1b[0m \x1b]0;a title\x07plain \x1bP1$r0m\x1b\\\x1b(Bok\r\n")).toEqual(["red plain ok"])
    expect(lines("\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\\r\n")).toEqual(["link"])
  })

  test("keeps the last state of a line that rewrites itself", () => {
    expect(lines("10%\r50%\r100% done\r\n")).toEqual(["100% done"])
    expect(lines("downloading\r\x1b[Kready\r\n")).toEqual(["ready"])
    expect(lines("abc\b\bX\r\n")).toEqual(["aXc"])
  })

  test("follows a block of lines that is redrawn from its top", () => {
    expect(lines("one\r\ntwo\r\n\x1b[2A\x1b[2Kfirst\r\n\x1b[2Ksecond\r\n")).toEqual(["first", "second"])
  })

  test("joins the rows a long line wrapped over", () => {
    expect(lines(`${"x".repeat(45)}\r\nnext\r\n`)).toEqual(["x".repeat(45), "next"])
    expect(lines(`${"你好".repeat(12)}\r\n`)).toEqual(["你好".repeat(12)])
  })

  test("leaves out a full-screen program's screen and keeps what is around it", () => {
    expect(lines("before\r\n\x1b[?1049h\x1b[2J\x1b[Hfile contents\x1b[5;1H~\x1b[?1049lafter\r\n")).toEqual([
      "before",
      "after",
    ])
  })

  test("keeps only what came after a program cleared the screen and its scrollback", () => {
    const old = Array.from({ length: 12 }, (_, index) => `old ${index}`).join("\r\n")
    expect(lines(`${old}\r\n\x1b[2J\x1b[3J\x1b[Hnew\r\n`)).toEqual(["new"])
  })

  test("scrolls inside the region a status line leaves free", () => {
    const status = (text: string) => `\x1b7\x1b[6;1H${text}\x1b8`
    expect(
      lines(
        [
          "start\r\n\n",
          `\x1b7\x1b[1;5r\x1b8\x1b[1A${status("[ 10%]")}`,
          Array.from({ length: 8 }, (_, index) => `step ${index}\r\n`).join(""),
          status("\x1b[2K"),
          "\x1b7\x1b[r\x1b8",
        ].join(""),
      ),
    ).toEqual(["start", ...Array.from({ length: 8 }, (_, index) => `step ${index}`)])
  })

  test("keeps every line that scrolled off the screen, without blank lines around them", () => {
    const text = Array.from({ length: 40 }, (_, index) => `line ${index}`)
    expect(lines(`\r\n\r\n${text.join("\r\n")}\r\n\r\n`)).toEqual(text)
    expect(lines("\r\n  \r\n")).toEqual([])
    expect(lines("")).toEqual([])
  })
})
