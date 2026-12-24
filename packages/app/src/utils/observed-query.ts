import { QueryObserver, useQueryClient, type QueryObserverOptions } from "@tanstack/solid-query"
import { createComputed, createMemo, createSignal, on, onCleanup, type Accessor } from "solid-js"

/**
 * A query whose result is read through a signal, for readers beside the composer. `createQuery` hands its data out
 * through a resource, and reading one that has not resolved yet, as for a moment even an answer from the cache has not,
 * ties the reader to the nearest Suspense: the query's next change then takes the whole session page out of the document
 * for an instant, and the composer loses its focus and its caret.
 */
export function createObservedQuery<Data, Key extends readonly unknown[]>(
  options: Accessor<QueryObserverOptions<Data, Error, Data, Data, Key>>,
) {
  const client = useQueryClient()
  const current = createMemo(options)
  const observer = new QueryObserver(client, current())
  const [result, setResult] = createSignal(observer.getCurrentResult())
  createComputed(
    on(
      current,
      (next) => {
        observer.setOptions(next)
        setResult(observer.getCurrentResult())
      },
      { defer: true },
    ),
  )
  onCleanup(observer.subscribe((next) => setResult(next)))
  return result
}
