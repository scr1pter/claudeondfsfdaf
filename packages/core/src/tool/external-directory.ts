export * as ExternalDirectory from "./external-directory"

import { Effect } from "effect"
import path from "path"
import type { PermissionV2 } from "../permission"

/**
 * What a search in a folder outside found, without what lies in a folder below that a rule denies. `roots` are the
 * searched folder's names, its real one and the one that was asked for: a rule counts under either.
 */
export const withoutDenied = Effect.fn("ExternalDirectory.withoutDenied")(function* <
  T extends { readonly path: string },
>(
  permission: PermissionV2.Interface,
  request: Pick<PermissionV2.AssertInput, "sessionID" | "agent" | "source">,
  roots: readonly string[],
  entries: readonly T[],
) {
  const folders = (entry: T) =>
    roots.map((root) => path.join(root, path.dirname(entry.path), "*").replaceAll("\\", "/"))
  const denied = new Set(
    yield* permission.deniedResources({
      ...request,
      action: "external_directory",
      resources: [...new Set(entries.flatMap(folders))],
    }),
  )
  return denied.size === 0 ? entries : entries.filter((entry) => !folders(entry).some((folder) => denied.has(folder)))
})
