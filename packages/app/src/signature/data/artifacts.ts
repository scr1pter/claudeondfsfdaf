// What Vector made, for the search palette. The part of the app that knows artifacts provides them; the palette reads
// them all as one list. Until something is provided the palette draws no Artifacts group.
import { createSignal, onCleanup } from "solid-js"

export type PaletteArtifact = {
  id: string
  kind: "page" | "document" | "diagram" | "report" | "screenshot"
  title: string
  /** The session it was made in. */
  session: string
  updated: number
  open(): void
}

const [provided, setProvided] = createSignal<(() => readonly PaletteArtifact[])[]>([])

/** Adds artifacts for as long as the caller is mounted. */
export function provideArtifacts(read: () => readonly PaletteArtifact[]) {
  setProvided((list) => [...list, read])
  onCleanup(() => setProvided((list) => list.filter((item) => item !== read)))
}

/** Every provider's artifacts, newest first. One given twice is listed once, as its newest version. */
export function artifacts(): PaletteArtifact[] {
  const newest = provided()
    .flatMap((read) => read())
    .toSorted((a, b) => b.updated - a.updated)
  return [...new Map(newest.toReversed().map((item) => [item.id, item])).values()].toSorted(
    (a, b) => b.updated - a.updated,
  )
}
