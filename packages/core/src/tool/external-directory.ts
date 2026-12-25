export * as ExternalDirectory from "./external-directory"

import { Effect } from "effect"
import path from "path"
import { LocationMutation } from "../location-mutation"
import type { PermissionV2 } from "../permission"
import { Wildcard } from "../util/wildcard"

type Request = Pick<PermissionV2.AssertInput, "sessionID" | "agent" | "source">

/**
 * Asks for each folder outside once, under its real name. A rule that denies the name the caller used holds as well,
 * so that name is asked for only where one does. Returns the targets as they really are: a name on another computer is
 * looked for once it is allowed, and asked about again where it leads to another folder.
 */
export const assert = Effect.fn("ExternalDirectory.assert")(function* (
  permission: PermissionV2.Interface,
  request: Request,
  targets: readonly LocationMutation.Target[],
) {
  yield* ask(permission, request, targets, [])
  const settled = yield* Effect.forEach(targets, (target) => target.settle ?? Effect.succeed(target))
  const named = targets.flatMap((target) =>
    target.settle && target.externalDirectory
      ? LocationMutation.externalDirectoryPermission(target.externalDirectory).resources
      : [],
  )
  yield* ask(
    permission,
    request,
    settled.filter((_, index) => targets[index].settle),
    named,
  )
  return settled
})

const ask = Effect.fnUntraced(function* (
  permission: PermissionV2.Interface,
  request: Request,
  targets: readonly LocationMutation.Target[],
  named: readonly string[],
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
    const itself = externals.flatMap((external) => external.itself ?? [])
    const resources = [...new Set([...asked.resources, ...itself])].filter(
      (name) => !named.some((other) => Wildcard.spelled(other) === Wildcard.spelled(name)),
    )
    if (resources.length + denied.length === 0) continue
    yield* permission.assert({ ...request, ...asked, resources: [...resources, ...denied] })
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
