// Height stability (specs/1-concept.md 4.3): rows move between the Live strip and the list, Live's sessions get helpers,
// and a row that needs you gets a second line, so without care a row could slip under a click. While the pointer is
// pressed in the sidebar or over its rows, which rows Live draws and how high each row is stay (live.ts, `LiveDrawn`);
// a change waits until 400 ms after the pointer has left, and 3 s at most. An open row menu holds for as long as it is
// open: it belongs to its row and would close with it.
export const HOLD_LEAVE_MS = 400
export const HOLD_MAX_MS = 3_000

type Holding = { over: boolean; pressed: boolean; menu: boolean }

export function createHold<T>(input: { first: T; same: (a: T, b: T) => boolean; draw: (value: T) => void }) {
  const holding: Holding = { over: false, pressed: false, menu: false }
  const busy = () => holding.over || holding.pressed || holding.menu
  let drawn = input.first
  let wanted = input.first
  let still = false
  let leave: ReturnType<typeof setTimeout> | undefined
  let limit: ReturnType<typeof setTimeout> | undefined

  const stop = () => {
    clearTimeout(limit)
    limit = undefined
  }
  const draw = () => {
    stop()
    if (input.same(wanted, drawn)) return
    drawn = wanted
    input.draw(drawn)
  }
  const settle = () => {
    if (!still) return draw()
    if (holding.menu || input.same(wanted, drawn)) return stop()
    limit ??= setTimeout(draw, HOLD_MAX_MS)
  }

  return {
    /** What should be drawn now: drawn at once, or kept until the hold ends. */
    want: (value: T) => {
      wanted = value
      settle()
    },
    set: (change: Partial<Holding>) => {
      const was = busy()
      Object.assign(holding, change)
      if (busy() !== was) {
        clearTimeout(leave)
        if (busy()) still = true
        else
          leave = setTimeout(() => {
            still = false
            settle()
          }, HOLD_LEAVE_MS)
      }
      settle()
    },
    dispose: () => {
      clearTimeout(leave)
      stop()
    },
  }
}
