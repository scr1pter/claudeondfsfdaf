// The window's one list of automations. The feed (feeds/automations.feed.ts) keeps it for as long as the window is
// open, for the sidebar's next run time; the Automations screen shows and changes the same list, so the sidebar follows
// at once.
import { createSignal, onCleanup, type Accessor } from "solid-js"
import type { useAutomations } from "@/features/scheduled/use-automations"

export type SharedAutomations = ReturnType<typeof useAutomations> & {
  /** Moves on every half minute: "next in 9h" must not stand still. */
  now: Accessor<Date>
}

const [shared, setShared] = createSignal<SharedAutomations>()

export const sharedAutomations = shared

export function provideAutomations(value: SharedAutomations) {
  setShared(value)
  onCleanup(() => setShared((current) => (current === value ? undefined : current)))
}
