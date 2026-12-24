export * as VisibleText from "./visible-text"

// The text a terminal would show for a stretch of raw output: control sequences gone, a progress bar that rewrote its
// line as its last state, wrapped rows joined into the line they were, and a full-screen program's screen left out, as it
// is gone once the program ends. The output may start anywhere on the screen, so the cursor starts on the bottom row,
// where a used terminal's prompt is, and moving above the first line of output reaches blank rows.

export type Size = { readonly cols: number; readonly rows: number }

type Row = { cells: string[]; wrapped: boolean }
type Cursor = { row: number; col: number }

// CSI, OSC, the other strings (DCS, SOS, PM, APC), a two-byte escape, a control character, or a run of text.
const TOKEN =
  /\x1b\[([0-?]*)[ -/]*([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[PX^_][^\x1b]*(?:\x1b\\)?|\x1b[ -/]*([0-~])|([\x00-\x1f\x7f-\x9f])|[^\x00-\x1f\x7f-\x9f]+/g

const SEGMENTS = new Intl.Segmenter(undefined, { granularity: "grapheme" })
const ASCII = /^[\x20-\x7e]*$/
// East Asian wide and full-width characters, and emoji drawn as pictures: two columns each.
const WIDE =
  /^(?:[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}|.\ufe0f)/u

export function lines(raw: string, size: Size): string[] {
  const cols = Math.max(1, size.cols)
  const height = Math.max(1, size.rows)
  const blank = (): Row => ({ cells: [], wrapped: false })
  const state = {
    rows: Array.from({ length: height }, blank),
    // Index in `rows` of the screen's first row. What is above it has scrolled out of view.
    top: 0,
    cursor: { row: height - 1, col: 0 } as Cursor,
    saved: undefined as Cursor | undefined,
    // The rows that scroll, counted from the screen's top.
    region: { from: 0, to: height - 1 },
    autowrap: true,
    alternate: false,
    last: "",
  }

  const row = () => state.rows[state.cursor.row]
  const moveTo = (at: number, col: number) => {
    state.cursor.row = state.top + Math.min(height - 1, Math.max(0, at))
    state.cursor.col = Math.min(cols - 1, Math.max(0, col))
  }
  const move = (down: number, right: number) =>
    moveTo(state.cursor.row - state.top + down, Math.min(state.cursor.col, cols - 1) + right)
  const scrollUp = () => {
    if (state.region.from > 0) {
      state.rows.splice(state.top + state.region.from, 1)
      state.rows.splice(state.top + state.region.to, 0, blank())
      return
    }
    // The region's first row leaves the screen for the scrollback, and the cursor keeps its place on the screen.
    state.top += 1
    state.cursor.row += 1
    state.rows.splice(state.top + state.region.to, 0, blank())
  }
  const scrollDown = () => {
    state.rows.splice(state.top + state.region.to, 1)
    state.rows.splice(state.top + state.region.from, 0, blank())
  }
  const lineFeed = () => {
    const at = state.cursor.row - state.top
    if (at === state.region.to) {
      const cursor = state.cursor.row
      scrollUp()
      if (state.region.from > 0) state.cursor.row = cursor
      return
    }
    if (at < height - 1) state.cursor.row += 1
  }
  const reverseLineFeed = () => {
    const at = state.cursor.row - state.top
    if (at === state.region.from) return scrollDown()
    if (at > 0) state.cursor.row -= 1
  }
  const put = (text: string, width: number) => {
    if (state.cursor.col + width > cols) {
      if (state.autowrap) {
        row().wrapped = true
        lineFeed()
        state.cursor.col = 0
      }
      if (!state.autowrap) state.cursor.col = Math.max(0, cols - width)
    }
    const cells = row().cells
    while (cells.length < state.cursor.col) cells.push(" ")
    cells[state.cursor.col] = text
    if (width === 2) cells[state.cursor.col + 1] = ""
    state.cursor.col += width
    state.last = text
  }
  const print = (text: string) => {
    if (ASCII.test(text)) {
      for (const char of text) put(char, 1)
      return
    }
    for (const { segment } of SEGMENTS.segment(text)) {
      // A combining mark at the start of a run belongs to the character before it.
      if (/^\p{M}/u.test(segment) && state.cursor.col > 0) {
        const cells = row().cells
        cells[state.cursor.col - 1] = (cells[state.cursor.col - 1] ?? "") + segment
        continue
      }
      put(segment, WIDE.test(segment) ? 2 : 1)
    }
  }
  const eraseLine = (mode: number) => {
    const target = row()
    if (mode === 0) target.cells.length = Math.min(target.cells.length, state.cursor.col)
    if (mode === 1) for (let col = 0; col <= Math.min(state.cursor.col, cols - 1); col++) target.cells[col] = " "
    if (mode === 2) target.cells = []
    if (mode !== 1) target.wrapped = false
  }
  const eraseScreen = (mode: number) => {
    if (mode === 3) {
      state.rows.splice(0, state.top)
      state.cursor.row -= state.top
      state.top = 0
      return
    }
    if (mode < 2) eraseLine(mode)
    for (let at = state.top; at < state.top + height; at++) {
      if (mode === 2 || (mode === 0 && at > state.cursor.row) || (mode === 1 && at < state.cursor.row))
        state.rows[at] = blank()
    }
  }
  const control = (params: string, final: string) => {
    // "?" marks a private mode, and ">", "<" or "=" a request to the terminal, which shows nothing.
    if (/^[<=>]/.test(params)) return
    const numbers = params.replace(/^\?/, "").split(/[;:]/).map(Number)
    const first = numbers[0] || 0
    const count = Math.max(1, first)
    if (params.startsWith("?")) {
      if (final !== "h" && final !== "l") return
      if (numbers.includes(7)) state.autowrap = final === "h"
      if (numbers.some((mode) => mode === 47 || mode === 1047 || mode === 1049)) state.alternate = final === "h"
      return
    }
    if (state.alternate) return
    if (final === "A") return move(-count, 0)
    if (final === "B" || final === "e") return move(count, 0)
    if (final === "C" || final === "a") return move(0, count)
    if (final === "D") return move(0, -count)
    if (final === "E") return moveTo(state.cursor.row - state.top + count, 0)
    if (final === "F") return moveTo(state.cursor.row - state.top - count, 0)
    if (final === "G" || final === "`") return moveTo(state.cursor.row - state.top, count - 1)
    if (final === "d") return moveTo(count - 1, state.cursor.col)
    if (final === "H" || final === "f") return moveTo(count - 1, Math.max(1, numbers[1] || 0) - 1)
    if (final === "J") return eraseScreen(first)
    if (final === "K") return eraseLine(first)
    if (final === "X") {
      const cells = row().cells
      for (let col = state.cursor.col; col < Math.min(cols, state.cursor.col + count); col++)
        if (col < cells.length) cells[col] = " "
      return
    }
    if (final === "P") return void row().cells.splice(state.cursor.col, count)
    if (final === "@") {
      const cells = row().cells
      if (state.cursor.col < cells.length)
        cells.splice(state.cursor.col, 0, ...Array.from({ length: Math.min(count, cols) }, () => " "))
      cells.length = Math.min(cells.length, cols)
      return
    }
    if (final === "L" || final === "M") {
      const at = state.cursor.row - state.top
      if (at < state.region.from || at > state.region.to) return
      for (let done = 0; done < Math.min(count, state.region.to - at + 1); done++) {
        state.rows.splice(final === "L" ? state.top + state.region.to : state.cursor.row, 1)
        state.rows.splice(final === "L" ? state.cursor.row : state.top + state.region.to, 0, blank())
      }
      return
    }
    if (final === "S") {
      for (let done = 0; done < Math.min(count, height); done++) {
        const cursor = state.cursor.row
        scrollUp()
        if (state.region.from > 0) state.cursor.row = cursor
      }
      return
    }
    if (final === "T") {
      for (let done = 0; done < Math.min(count, height); done++) scrollDown()
      return
    }
    if (final === "b") {
      for (let done = 0; done < Math.min(count, cols) && state.last; done++)
        put(state.last, WIDE.test(state.last) ? 2 : 1)
      return
    }
    if (final === "s") return save()
    if (final === "u") return restore()
    if (final === "r") {
      const from = count - 1
      const to = Math.min(height, numbers[1] || height) - 1
      state.region = from < to ? { from, to } : { from: 0, to: height - 1 }
      moveTo(0, 0)
    }
  }
  const save = () => {
    state.saved = { row: state.cursor.row - state.top, col: state.cursor.col }
  }
  const restore = () => {
    if (state.saved) moveTo(state.saved.row, state.saved.col)
  }

  for (const [token, params, final, escape, character] of raw.matchAll(TOKEN)) {
    if (final !== undefined) {
      control(params, final)
      continue
    }
    if (state.alternate) continue
    if (escape !== undefined) {
      if (token.length > 2) continue
      if (escape === "7") save()
      if (escape === "8") restore()
      if (escape === "D") lineFeed()
      if (escape === "M") reverseLineFeed()
      if (escape === "E") {
        lineFeed()
        state.cursor.col = 0
      }
      if (escape === "c") {
        eraseScreen(2)
        eraseScreen(3)
        state.region = { from: 0, to: height - 1 }
        moveTo(0, 0)
      }
      continue
    }
    if (character !== undefined) {
      if (character === "\n" || character === "\v" || character === "\f") lineFeed()
      if (character === "\r") state.cursor.col = 0
      if (character === "\b") state.cursor.col = Math.max(0, Math.min(state.cursor.col, cols) - 1)
      if (character === "\t") state.cursor.col = Math.min(cols - 1, (Math.floor(state.cursor.col / 8) + 1) * 8)
      continue
    }
    if (!token.startsWith("\x1b")) print(token)
  }

  return joined(state.rows)
}

// Rows that wrapped are one line. Blank lines before and after the text are not part of it.
function joined(rows: Row[]) {
  const lines: string[] = []
  const pending: string[] = []
  for (const row of rows) {
    pending.push(row.cells.join(""))
    if (row.wrapped) continue
    lines.push(pending.join("").trimEnd())
    pending.length = 0
  }
  if (pending.length) lines.push(pending.join("").trimEnd())
  const first = lines.findIndex((line) => line !== "")
  if (first === -1) return []
  return lines.slice(first, lines.findLastIndex((line) => line !== "") + 1)
}
