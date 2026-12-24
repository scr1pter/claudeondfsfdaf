import type { Resource } from "solid-js"

/** A resource's answer once it has one. Reading a pending one would wait, and waiting empties the whole overlay. */
export const settled = <T>(resource: Resource<T>) =>
  resource.state === "ready" || resource.state === "refreshing" ? resource.latest : undefined
