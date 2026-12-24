import { outOfReach } from "./local-model"
import type { LocalStatusReader } from "./use-local"

/**
 * Whether a model server answered, asked once a visit: the engine reads its model list, as when it was added, and sends
 * no prompt. The page knows a server only by its origin, so a server behind a path or one that wants headers may not
 * answer this and still work: only a server that was found is told, never that one was not. None is asked before the
 * engine has said what may be: see `outOfReach`.
 */
export function useReach(reader: Pick<LocalStatusReader, "client" | "guest" | "status">) {
  const asked = new WeakMap<object, Map<string, Promise<boolean>>>()
  return (origin: string) => {
    const client = reader.client()
    const policy = reader.status()?.policy
    if (!client || !policy || reader.guest() || outOfReach(policy, origin)) return
    const known = asked.get(client) ?? new Map<string, Promise<boolean>>()
    asked.set(client, known)
    const answer =
      known.get(origin) ??
      client.local
        .probe({ url: origin }, { throwOnError: false })
        .then((result) => !!result.data?.server)
        .catch(() => false)
    known.set(origin, answer)
    return answer
  }
}
