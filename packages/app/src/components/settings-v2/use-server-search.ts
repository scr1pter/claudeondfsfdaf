// The servers Settings lists and the search over them, for both designs' Environment & servers pages.
import fuzzysort from "fuzzysort"
import { createMemo } from "solid-js"
import { createStore } from "solid-js/store"
import type { useServerManagementController } from "@/components/dialog-select-server"
import { serverName } from "@/context/server"
import { isWslServer, useFilteredWslServers } from "@/wsl/settings"

export function useServerSearch(controller: ReturnType<typeof useServerManagementController>) {
  const [store, setStore] = createStore({ filter: "" })
  const wslServers = useFilteredWslServers(() => store.filter)

  const showSearch = createMemo(
    () => controller.sortedItems().filter((item) => !isWslServer(item)).length + wslServers().length > 1,
  )

  const filtered = createMemo(() => {
    const items = controller.sortedItems().filter((item) => !isWslServer(item))
    const query = store.filter.trim()
    if (!query) return items
    return fuzzysort
      .go(query, items, {
        keys: [(item) => serverName(item), (item) => item.http.url],
      })
      .map((result) => result.obj)
  })

  return { store, setStore, wslServers, showSearch, filtered }
}
