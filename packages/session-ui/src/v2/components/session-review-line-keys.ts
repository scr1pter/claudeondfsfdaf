import type { SelectedLineRange } from "@pierre/diffs"

type Place = { number: string; type: string; old: boolean }

/**
 * Line numbers that the keyboard can comment on: one stop for Tab, the arrow keys go from line to line (left and right
 * between the two sides of a split diff), Enter or Space starts the comment. The rows are drawn anew on every fold,
 * comment and scroll of a long file, so the stop is known by its line and not by its element.
 */
export function createReviewLineKeys(props: {
  enabled: () => boolean
  label: (line: number) => string
  onComment: (range: SelectedLineRange) => void
}) {
  const roots = new WeakSet<ShadowRoot>()
  let root: ShadowRoot | undefined
  let stop: Place | undefined
  let held = false

  const cells = (within: ParentNode | undefined = root) => [
    ...(within?.querySelectorAll<HTMLElement>("[data-column-number][data-line-index]") ?? []),
  ]
  const placeOf = (cell: HTMLElement): Place => ({
    number: cell.dataset.columnNumber ?? "",
    type: cell.dataset.lineType ?? "",
    old: cell.closest("[data-code]")?.hasAttribute("data-deletions") ?? false,
  })
  const same = (cell: HTMLElement, place: Place | undefined) => {
    const other = placeOf(cell)
    return other.number === place?.number && other.type === place.type && other.old === place.old
  }
  const setStop = (cell: HTMLElement | undefined) => {
    if (!cell) return
    cells().forEach((item) => (item.tabIndex = item === cell ? 0 : -1))
    stop = placeOf(cell)
  }
  const focus = () =>
    cells()
      .find((cell) => same(cell, stop))
      ?.focus({ preventScroll: true })

  const onKeyDown = (event: KeyboardEvent) => {
    const cell = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-column-number]") : null
    if (!cell || !props.enabled() || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      event.stopPropagation()
      // The key that is still down would go on in the comment.
      if (event.repeat) return
      const place = placeOf(cell)
      const line = Number(place.number)
      const old = place.type === "change-deletion" || (place.type !== "change-addition" && place.old)
      return props.onComment({ start: line, end: line, side: old ? "deletions" : "additions" })
    }
    const next = beside(cell, event.key)
    if (next === undefined) return
    event.preventDefault()
    event.stopPropagation()
    if (!next) return
    setStop(next)
    next.focus({ preventScroll: true })
    next.scrollIntoView({ block: "nearest", inline: "nearest" })
  }

  /** The cell the key leads to, null at an end, undefined for a key that is not ours. */
  const beside = (cell: HTMLElement, key: string) => {
    if (key === "ArrowUp" || key === "ArrowDown") {
      const column = cells(cell.closest("[data-code]") ?? undefined)
      return column[column.indexOf(cell) + (key === "ArrowUp" ? -1 : 1)] ?? null
    }
    if (key !== "ArrowLeft" && key !== "ArrowRight") return
    const side = root?.querySelector(
      key === "ArrowLeft" ? "[data-code][data-deletions]" : "[data-code][data-additions]",
    )
    if (!side || side.contains(cell)) return null
    // Counted twice, "unified,split": beside each other are the rows with the same second number.
    const row = (item: HTMLElement) => item.dataset.lineIndex?.split(",").at(-1)
    return cells(side).find((item) => row(item) === row(cell)) ?? null
  }

  return {
    /** After every drawing of the diff. */
    mark: (host: HTMLElement) => {
      const next = host.shadowRoot
      if (!next || !props.enabled()) return
      root = next
      if (!roots.has(next)) {
        roots.add(next)
        next.addEventListener("keydown", (event) => event instanceof KeyboardEvent && onKeyDown(event))
        next.addEventListener("focusin", (event) => {
          const cell = event.target instanceof HTMLElement && event.target.closest<HTMLElement>("[data-column-number]")
          held = !!cell
          if (cell) setStop(cell)
        })
        next.addEventListener("focusout", (event) => {
          // A row that is being drawn anew takes the focus with it; one that was left does not. The browser tells of
          // both while the row still stands, so which it was shows only once the drawing is over.
          const row = event.target
          queueMicrotask(() => {
            if (row instanceof HTMLElement && row.isConnected)
              held = !!next.activeElement?.closest("[data-column-number]")
          })
        })
      }
      const list = cells()
      list.forEach((cell) => {
        cell.setAttribute("role", "button")
        cell.setAttribute("aria-label", props.label(Number(cell.dataset.columnNumber)))
        cell.tabIndex = -1
      })
      const at = list.find((cell) => same(cell, stop))
      const first = at ?? list.find((cell) => cell.dataset.lineType?.startsWith("change-")) ?? list[0]
      if (first) first.tabIndex = 0
      if (held && at && document.activeElement === document.body) focus()
    },
    /** Tab comes to a line that is in sight, wherever the reader was scrolled to. */
    onScroll: (scroll: HTMLElement) => {
      if (held || !root) return
      const box = scroll.getBoundingClientRect()
      const seen = cells().filter((cell) => {
        const own = cell.getBoundingClientRect()
        return own.top >= box.top && own.bottom <= box.bottom
      })
      if (seen.some((cell) => cell.tabIndex === 0)) return
      setStop(seen[0])
    },
    /** Back to the line whose comment was sent or dropped. False when it is not one of the reader's. */
    focus: (range: SelectedLineRange) => {
      const line = Math.max(range.start, range.end)
      const old = (range.endSide ?? range.side) === "deletions"
      const cell = cells().find((item) => {
        const place = placeOf(item)
        if (place.number !== `${line}`) return false
        return old ? place.type === "change-deletion" || place.old : place.type !== "change-deletion" && !place.old
      })
      if (!cell) return false
      setStop(cell)
      cell.focus({ preventScroll: true })
      return true
    },
  }
}
