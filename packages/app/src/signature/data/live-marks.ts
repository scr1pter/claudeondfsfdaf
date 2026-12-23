// Live marks: what another part of the app adds to a session's row in Live and in the tree, by session id: a glyph
// for what is working in it (Vector Hands, On-call) and a second line ("Plan ready for you").
import { createSignal, onCleanup } from "solid-js"

export type LiveMark = { kind?: "hands" | "oncall"; line2?: string }

const [provided, setProvided] = createSignal<(() => Record<string, LiveMark>)[]>([])

/** Adds marks for as long as the caller is mounted. Two marks on one session merge; the later caller wins. */
export function provideLiveMarks(read: () => Record<string, LiveMark>) {
  setProvided((list) => [...list, read])
  onCleanup(() => setProvided((list) => list.filter((item) => item !== read)))
}

export function liveMark(sessionID: string): LiveMark | undefined {
  const marks = provided().flatMap((read) => read()[sessionID] ?? [])
  if (!marks.length) return
  return {
    kind: marks.findLast((mark) => mark.kind)?.kind,
    line2: marks.findLast((mark) => mark.line2)?.line2,
  }
}
