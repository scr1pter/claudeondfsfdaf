import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { useSDK } from "@/context/sdk"
import { runChips, type BrowserChip } from "./research-model"

// Researchers stopped from this window, so their rows can say who did it. Any other stop has no name on it.
const [ended, setEnded] = createSignal<ReadonlySet<string>>(new Set())
export const stoppedHere = (sessionID: string | undefined) => !!sessionID && ended().has(sessionID)

/**
 * The research browsers of these runs, on the desktop: which there are, the one being watched, its picture about twice
 * a second while the window can be seen, and Stop. Stop closes that browser; a researcher's also ends that researcher.
 */
export function useResearchBrowsers(
  runs: () => readonly string[],
  lead: () => string,
  /** Keep the last picture while the same browser moves to another page, instead of waiting for the next one. */
  options: { steady?: boolean } = {},
) {
  const sdk = useSDK()
  const watch = () => globalThis.window?.api?.researchWatch
  const [chips, setChips] = createSignal<BrowserChip[]>([])
  const [watching, select] = createSignal<string>()
  const [picture, setPicture] = createSignal<string>()

  const load = () => {
    const api = watch()
    if (!api) return
    void api.list().then(setChips, () => setChips([]))
  }
  load()
  const unsubscribe = watch()?.onChange(load)
  onCleanup(() => unsubscribe?.())

  const shown = createMemo(() => runChips(chips(), runs()))
  const selected = createMemo(() => shown().find((chip) => chip.id === watching()))

  // About two snapshots a second while a chip is open and the window can be seen.
  createEffect(
    on(
      () => (options.steady ? selected()?.id : selected()),
      () => {
        const id = selected()?.id
        setPicture(undefined)
        const api = watch()
        if (!id || !api) return
        const take = () => {
          if (document.visibilityState === "hidden") return
          void api.snapshot(id).then(
            (image) => {
              if (selected()?.id === id) setPicture(image)
            },
            () => {
              if (selected()?.id === id) setPicture(undefined)
            },
          )
        }
        take()
        const timer = setInterval(take, 500)
        onCleanup(() => clearInterval(timer))
      },
    ),
  )

  /** True once the lead's browser is closed, or the researcher has ended. */
  const stop = async (chip: BrowserChip) => {
    const api = watch()
    if (!api) return false
    const closed = await api.stop(chip.id).catch(() => false)
    select(undefined)
    // A researcher is its own session: Stop ends it. The lead keeps researching without a browser.
    if (chip.sessionID === lead()) return closed
    const aborted = await sdk()
      .client.session.abort({ sessionID: chip.sessionID })
      .then(
        (result) => !result.error,
        () => false,
      )
    if (aborted) setEnded((list) => new Set([...list, chip.sessionID]))
    return aborted
  }

  return { chips: shown, selected, select: (id: string | undefined) => void select(id), picture, stop }
}
