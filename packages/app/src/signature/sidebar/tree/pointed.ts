// Which row the pointer was put on. Archiving moves rows, so the next one can slide under a pointer that stays still,
// with its own Archive button in the same spot. A press with the pointer counts only on the row it was moved to, as
// that row was then: active or archived. The keyboard is not held back; the focus stays with its row.
export function createPointed(archived: (id: string) => boolean) {
  let last: { x: number; y: number; row?: string; archived?: boolean } | undefined
  const on = (row?: string) => ({ row, archived: row === undefined ? undefined : archived(row) })
  return {
    /** The pointer is here now, on this row. The browser also reports a pointer that stayed while the page moved. */
    move: (x: number, y: number, row?: string) => {
      if (last?.x === x && last.y === y) return
      last = { x, y, ...on(row) }
    },
    /** The user scrolled: the row that came under the pointer is the one they brought there. */
    scroll: () => {
      last = undefined
    },
    /** Whether a click on this row's button was meant for it. `detail` is the event's: 0 by key, 2 for a double click. */
    allows: (row: string, detail: number) => {
      if (detail === 0) return true
      if (detail > 1) return false
      if (!last) return true
      const meant = last.row === row && last.archived === archived(row)
      // Ignored once; who presses again has seen which row it is.
      last = { ...last, ...on(row) }
      return meant
    },
  }
}
