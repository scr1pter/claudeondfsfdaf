import type { Resource } from "solid-js"

/**
 * What a read holds now, or undefined before its first answer and after a failure. `latest` alone holds the whole page
 * back (Suspense) until the first answer, so a read that starts on a page already open would empty it.
 */
export function held<T>(resource: Resource<T>) {
  return resource.state === "ready" || resource.state === "refreshing" ? resource.latest : undefined
}
