/** The user message being read in a transcript: the one at a line just under its top edge, else the nearest. */
export function messageAtCursor(root: HTMLElement) {
  const box = root.getBoundingClientRect()
  const line = box.top + 100
  const list = [...root.querySelectorAll<HTMLElement>("[data-message-id]")]
    .map((el) => {
      const id = el.dataset.messageId
      if (!id) return

      const rect = el.getBoundingClientRect()
      return { id, top: rect.top, bottom: rect.bottom }
    })
    .filter((item): item is { id: string; top: number; bottom: number } => !!item)

  const shown = list.filter((item) => item.bottom > box.top && item.top < box.bottom)
  const hit = shown.find((item) => item.top <= line && item.bottom >= line)
  if (hit) return hit.id

  const near = [...shown].sort((a, b) => {
    const da = Math.abs(a.top - line)
    const db = Math.abs(b.top - line)
    if (da !== db) return da - db
    return a.top - b.top
  })[0]
  if (near) return near.id

  return list.filter((item) => item.top <= line).at(-1)?.id ?? list[0]?.id
}
