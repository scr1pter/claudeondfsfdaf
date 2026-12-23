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

type Provider = { read: () => readonly PaletteArtifact[]; loading?: () => boolean }
const [provided, setProvided] = createSignal<Provider[]>([])

/** Adds artifacts for as long as the caller is mounted. `loading` while its first answer is still out. */
export function provideArtifacts(read: Provider["read"], loading?: Provider["loading"]) {
  const provider = { read, loading }
  setProvided((list) => [...list, provider])
  onCleanup(() => setProvided((list) => list.filter((item) => item !== provider)))
}

export const artifactsLoading = () => provided().some((provider) => provider.loading?.())

/** Every provider's artifacts, newest first. One given twice is listed once, as its newest version. */
export function artifacts(): PaletteArtifact[] {
  const newest = provided()
    .flatMap((provider) => provider.read())
    .toSorted((a, b) => b.updated - a.updated)
  return [...new Map(newest.toReversed().map((item) => [item.id, item])).values()].toSorted(
    (a, b) => b.updated - a.updated,
  )
}
