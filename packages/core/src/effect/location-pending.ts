export * as LocationPending from "./location-pending"

import { Effect } from "effect"
import { EventV2 } from "../event"
import { Location } from "../location"

type Folder = { readonly items: Map<string, unknown>; users: number }

// By the events the services share, which one app has one of, then by what waits and its folder.
const folders = new WeakMap<EventV2.Interface, Map<string, Folder>>()

/**
 * What waits in a folder for a person's answer. A saved setting gives the folder new services while an agent that
 * waits goes on in the ones it started with, so all of a folder's services share the list: the new ones show what an
 * earlier one asked, and take the answer. Each ends what it asked itself (`own`) as it closes, with `end`.
 */
export const open = Effect.fnUntraced(function* <ID extends string, Item extends object>(
  kind: string,
  end: (item: Item) => Effect.Effect<unknown>,
) {
  const events = yield* EventV2.Service
  const location = yield* Location.Service
  const key = [kind, location.workspaceID ?? "", location.directory].join("\0")
  const shared = folders.get(events) ?? new Map<string, Folder>()
  folders.set(events, shared)
  const folder = shared.get(key) ?? { items: new Map<string, unknown>(), users: 0 }
  shared.set(key, folder)
  folder.users++
  const items = folder.items as Map<ID, Item>
  const own = new WeakSet<Item>()
  yield* Effect.addFinalizer(() =>
    Effect.forEach(
      [...items].filter(([, item]) => own.has(item)),
      ([id, item]) => end(item).pipe(Effect.ensuring(Effect.sync(() => items.delete(id)))),
      { discard: true },
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (--folder.users === 0) shared.delete(key)
        }),
      ),
    ),
  )
  return { items, own }
})
