// Previous and next session or project (⌥↑ ⌥↓, ⌥⇧↑ ⌥⇧↓) follow the order the sidebar tree draws. The sidebar
// (signature/sidebar/tree/order.ts) provides its ordered lists here in every mode; the frame commands cycle through
// them. Also carries the Live request (⌘⇧L), which the sidebar's Live strip or the header's Live popover answers.
import { createSignal, onCleanup } from "solid-js"

export type NavTarget = { key: string; href: string; active: boolean }
export type NavKind = "session" | "project"

/** The target `direction` steps away from the active one, wrapping. With none active, the first (or last). */
export function cycleTarget(list: readonly NavTarget[], direction: 1 | -1): NavTarget | undefined {
  if (!list.length) return
  const at = list.findIndex((item) => item.active)
  if (at < 0) return direction === 1 ? list[0] : list[list.length - 1]
  return list[(at + direction + list.length) % list.length]
}

const [sources, setSources] = createSignal<Partial<Record<NavKind, () => NavTarget[]>>>({})

/** The sidebar calls this with an accessor of its ordered rows. Cleared when the caller unmounts. */
export function provideNavOrder(kind: NavKind, list: () => NavTarget[]) {
  setSources((value) => ({ ...value, [kind]: list }))
  onCleanup(() => setSources((value) => (value[kind] === list ? { ...value, [kind]: undefined } : value)))
}

export function navOrder(kind: NavKind): NavTarget[] {
  return sources()[kind]?.() ?? []
}

const [liveRequests, setLiveRequests] = createSignal(0)

/** Bumped by ⌘⇧L. Listeners open the Live strip or popover when it changes (and is above 0). */
export { liveRequests }
export const requestLive = () => setLiveRequests((count) => count + 1)
