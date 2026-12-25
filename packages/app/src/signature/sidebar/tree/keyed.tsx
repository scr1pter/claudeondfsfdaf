// A list keyed by a string. The tree's data is rebuilt whenever a session changes, so its items are new objects each
// time; keyed by id, a row keeps its component (its open menu, its focus, "Show N more") while its data changes.
import { createMemo, For, type JSX } from "solid-js"

export function Keyed<T>(props: {
  each: readonly T[]
  by: (item: T) => string
  children: (item: () => T) => JSX.Element
}) {
  const keys = createMemo(() => props.each.map(props.by), undefined, {
    equals: (a, b) => a.length === b.length && a.every((key, index) => key === b[index]),
  })
  const items = createMemo(() => new Map(props.each.map((item) => [props.by(item), item])))
  const find = (key: string) => items().get(key)
  return (
    <For each={keys()}>
      {(key) =>
        // An item that has just left the list keeps its last data until its component is gone.
        props.children(createMemo<T>((last) => find(key) ?? last, find(key)!))
      }
    </For>
  )
}
