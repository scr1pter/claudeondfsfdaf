// Finding text in the transcript: which ranges match, and which one is next. No Solid here, so it runs in a unit test.

/** Tags that run on inside a line: text on both sides of them reads as one piece. */
const INLINE = new Set([
  "A",
  "ABBR",
  "B",
  "BDI",
  "CODE",
  "DEL",
  "EM",
  "I",
  "INS",
  "KBD",
  "MARK",
  "S",
  "SMALL",
  "SPAN",
  "STRONG",
  "SUB",
  "SUP",
  "U",
])

const block = (node: Node) => {
  const climb = (element: Element | null): Element | null =>
    element && INLINE.has(element.tagName) ? climb(element.parentElement) : element
  return climb(node.parentElement)
}

/** The search as typed, in any case, with any white space where the reader typed a space. */
export function findPattern(query: string) {
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return
  return new RegExp(words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "giu")
}

/** Every match under `root`, top to bottom. A match may run across inline elements, never across two blocks. */
export function findRanges(root: Element, query: string): Range[] {
  const pattern = findPattern(query)
  if (!pattern) return []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const groups: { block: Element | null; nodes: Text[] }[] = []
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    const owner = block(node)
    const last = groups.at(-1)
    if (last && last.block === owner) last.nodes.push(node)
    else groups.push({ block: owner, nodes: [node] })
  }
  return groups.flatMap((group) => {
    const text = group.nodes.map((node) => node.data).join("")
    // Where a position in the joined text is: `end` takes the node that a match finishes in.
    const at = (position: number, end: boolean) => {
      const place = group.nodes.reduce<{ node: Text; offset: number; left: number }>(
        (found, node) => {
          if (found.offset >= 0) return found
          if (end ? found.left <= node.length : found.left < node.length)
            return { node, offset: found.left, left: found.left }
          return { ...found, left: found.left - node.length }
        },
        { node: group.nodes[0]!, offset: -1, left: position },
      )
      return place
    }
    return [...text.matchAll(pattern)].map((match) => {
      const start = at(match.index, false)
      const end = at(match.index + match[0].length, true)
      const range = document.createRange()
      range.setStart(start.node, start.offset)
      range.setEnd(end.node, end.offset)
      return range
    })
  })
}

/** The match in `ranges` that is the same text as `current` was before the transcript changed; -1 when it is gone. */
export function sameRange(ranges: readonly Range[], current: Range | undefined) {
  if (!current) return -1
  return ranges.findIndex(
    (range) => range.startContainer === current.startContainer && range.startOffset === current.startOffset,
  )
}
