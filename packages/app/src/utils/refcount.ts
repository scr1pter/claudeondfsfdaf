import { createRoot, getOwner, onCleanup } from "solid-js"

export function createRefCountMap<T>(
  create: (key: string) => T,
  remove?: (key: string) => void,
  identity: (key: string) => string = (key) => key,
) {
  // An item outlives the owner that asked for it first: it has a root of its own, disposed with its last owner.
  const items = new Map<string, { value: T; dispose: () => void }>()
  const refCounts = new Map<string, number>()

  return (key: string) => {
    const id = identity(key)
    const item = items.get(id) ?? createRoot((dispose) => ({ value: create(key), dispose }))
    items.set(id, item)
    // A lookup from an event or a promise has no owner whose end could be noticed, so it holds nothing.
    if (!getOwner()) return item.value
    refCounts.set(id, (refCounts.get(id) ?? 0) + 1)
    onCleanup(() => {
      refCounts.set(id, (refCounts.get(id) ?? 0) - 1)
      if (refCounts.get(id) !== 0) return
      remove?.(id)
      item.dispose()
      items.delete(id)
      refCounts.delete(id)
    })
    return item.value
  }
}
