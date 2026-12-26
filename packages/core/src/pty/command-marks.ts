export * as CommandMarks from "./command-marks"

// Reads the marks shell-integration.ts has a shell write around each command, and takes them out of the output, so what
// Vector stores and shows is exactly what the terminal printed. A mark is `ESC ] 633 ; <nonce> ; <kind> ; … BEL`. Marks of
// any other program, a prompt's own (OSC 133, OSC 633) or a shell's behind ssh or tmux, lack the nonce and pass through.

export type Mark =
  | {
      readonly type: "start"
      readonly command: string
      readonly cwd: string
      /** The shell is sure this is the command, rather than the last one in its history. */
      readonly sure: boolean
    }
  | { readonly type: "end"; readonly exitCode: number }

export type Piece = string | Mark

// A command and its folder fit well within this. A longer mark is not one a shell wrote whole.
const MARK_LIMIT = 64 * 1024

/** A reader for one terminal's output: each chunk in, its text and marks out in order. */
export function reader(nonce: string) {
  const intro = `\x1b]633;${nonce};`
  const state = { held: "" }

  const push = (chunk: string): Piece[] => {
    const text = state.held + chunk
    state.held = ""
    const pieces: Piece[] = []
    for (let at = 0; at < text.length; ) {
      const start = text.indexOf(intro, at)
      if (start === -1) {
        const cut = partial(text, at)
        state.held = text.slice(cut)
        if (cut > at) pieces.push(text.slice(at, cut))
        return pieces
      }
      if (start > at) pieces.push(text.slice(at, start))
      const end = text.indexOf("\x07", start)
      if (end === -1) {
        if (text.length - start > MARK_LIMIT) return [...pieces, text.slice(start)]
        state.held = text.slice(start)
        return pieces
      }
      const mark = parse(text.slice(start + intro.length, end))
      if (mark) pieces.push(mark)
      at = end + 1
    }
    return pieces
  }

  // Where a mark that the next chunk completes may begin: the longest end of the text that is a start of `intro`.
  const partial = (text: string, from: number) => {
    const escape = text.lastIndexOf("\x1b")
    if (escape < from || text.length - escape >= intro.length) return text.length
    return intro.startsWith(text.slice(escape)) ? escape : text.length
  }

  return {
    push,
    /** What was held back as the start of a mark, once no more output comes. */
    rest: () => {
      const held = state.held
      state.held = ""
      return held
    },
  }
}

function parse(body: string): Mark | undefined {
  const [kind, ...fields] = body.split(";")
  if (kind === "C" && fields.length === 3)
    return { type: "start", command: plain(fields[0]), cwd: plain(fields[1]), sure: fields[2] === "1" }
  if (kind === "D" && fields.length === 1 && /^-?\d{1,10}$/.test(fields[0]))
    return { type: "end", exitCode: Number(fields[0]) }
  return undefined
}

const ESCAPED: Record<string, string> = { "\\\\": "\\", "\\x3b": ";", "\\x0a": "\n", "\\x1b": "\x1b", "\\x07": "\x07" }

function plain(field: string) {
  return field.replace(/\\\\|\\x(?:3b|0a|1b|07)/g, (code) => ESCAPED[code])
}
