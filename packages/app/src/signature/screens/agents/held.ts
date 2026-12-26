// What the Agent Dashboard keeps while one of its agents is open: the layout and the filters. The place holds it, so it
// lasts until the person goes somewhere else.
import { createStore } from "solid-js/store"
import type { Filters } from "./model"

export const noFilters = { query: "", statuses: [], groups: [], where: [], pullRequest: undefined } satisfies Filters

export type Held = ReturnType<typeof createHeld>

export function createHeld() {
  const [filters, setFilters] = createStore<Required<Omit<Filters, "pullRequest">> & Pick<Filters, "pullRequest">>({
    ...noFilters,
  })
  const [state, setState] = createStore<{ view: "board" | "list"; opened?: string }>({ view: "board" })
  return { filters, setFilters, state, setState }
}
