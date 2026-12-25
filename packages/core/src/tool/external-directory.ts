export * as ExternalDirectory from "./external-directory"

import { Effect } from "effect"
import path from "path"
import { LocationMutation } from "../location-mutation"
import type { PermissionV2 } from "../permission"

type Request = Pick<PermissionV2.AssertInput, "sessionID" | "agent" | "source">

/**
 * Asks for each folder outside once, under its real name. A rule that denies the name the caller used holds as well,
 * so that name is asked for only where one does.
 */
export const assert = Effect.fn("ExternalDirectory.assert")(function* (
  permission: PermissionV2.Interface,
  request: Request,
  targets: readonly LocationMutation.Target[],
) {
  const folders = Map.groupBy(
    targets.flatMap((target) => target.externalDirectory ?? []),
    (external) => external.resource,
  )
  for (const [resource, externals] of folders) {
    const requested = [...new Set(externals.map((external) => external.requested))].filter((name) => name !== resource)
    const denied = requested.length
      ? yield* permission.deniedResources({ ...request, action: "external_directory", resources: requested })
      : []
    const asked = LocationMutation.externalDirectoryPermission(externals[0])
    yield* permission.assert({ ...request, ...asked, resources: [...asked.resources, ...denied] })
  }
})

/**
 * What a search in a folder outside found, without what lies in a folder below that a rule denies. `roots` are the
 * searched folder's names, its real one and the one that was asked for: a rule counts under either.
 */
export const withoutDenied = Effect.fn("ExternalDirectory.withoutDenied")(function* <
  T extends { readonly path: string },
>(permission: PermissionV2.Interface, request: Request, roots: readonly string[], entries: readonly T[]) {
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
