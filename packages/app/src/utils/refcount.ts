import { createRoot, getOwner, onCleanup } from "solid-js"

/**
 * One item per key, shared by every owner that asks for it. What the item sets up while it is made (event
 * subscriptions, effects) ends with its last owner, not with the first one: a page can hand its item to the next page
 * and go.
 */
export function createRefCountMap<T>(
  create: (key: string) => T,
  remove?: (key: string) => void,
  identity: (key: string) => string = (key) => key,
) {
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
