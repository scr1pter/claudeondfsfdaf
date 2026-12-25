export * as ExternalDirectory from "./external-directory"

import { Effect } from "effect"
import path from "path"
import { LocationMutation } from "../location-mutation"
import { NetworkPath } from "../network-path"
import type { PermissionV2 } from "../permission"
import { Wildcard } from "../util/wildcard"

type Request = Pick<PermissionV2.AssertInput, "sessionID" | "agent" | "source">

/**
 * Asks for each folder outside once, under its real name. A rule that denies the name the caller used, or a file in it
 * alone, holds as well, so that name is asked for only where one does. Returns the targets as they really are: a name on
 * another computer is looked for once it is allowed, and asked about again where it leads to another folder.
 */
export const assert = Effect.fn("ExternalDirectory.assert")(function* (
  permission: PermissionV2.Interface,
  request: Request,
  targets: readonly LocationMutation.Target[],
) {
  const named = yield* ask(permission, request, targets, [])
  const settled = yield* Effect.forEach(targets, (target) => target.settle ?? Effect.succeed(target))
  yield* ask(
    permission,
    request,
    settled.filter((_, index) => targets[index].settle),
    named,
  )
  return settled
})

// Returns the folders it asked for.
const ask = Effect.fnUntraced(function* (
  permission: PermissionV2.Interface,
  request: Request,
  targets: readonly LocationMutation.Target[],
  named: readonly string[],
) {
  const known = (name: string) => named.some((other) => Wildcard.spelled(other) === Wildcard.spelled(name))
  const names = targets.flatMap((target) => target.externalDirectory?.itself ?? [])
  const allowed =
    names.length && permission.allowedResources
      ? yield* permission.allowedResources({ ...request, action: "external_directory", resources: names })
      : []
  const above = targets.flatMap((target) =>
    target.externalDirectory?.itself ? [target.externalDirectory.resource] : [],
  )
  const shut = names.length
    ? yield* permission.deniedResources({
        ...request,
        action: "external_directory",
        resources: [...new Set([...above, ...names])],
      })
    : []
  const folders = Map.groupBy(
    targets.flatMap((target): LocationMutation.ExternalDirectoryAuthorization[] => {
      const external = target.externalDirectory
      if (!external) return []
      // A folder that a rule allows is asked for by itself, and not with the one it lies in. So is one that no rule
      // denies in a folder that one does: a file there is refused once it is known to be one.
      const itself = external.itself
      return itself && (allowed.includes(itself) || (shut.includes(external.resource) && !shut.includes(itself)))
        ? [{ ...external, resource: itself, itself: undefined }]
        : [external]
    }),
    (external) => external.resource,
  )
  // A file that is allowed by its own name needs no word for its folder, unless a rule denies that.
  const files = targets.flatMap((target) =>
    target.externalDirectory && known(NetworkPath.within(target.canonical)) ? [target.externalDirectory] : [],
  )
  const asked: string[] = []
  for (const [resource, externals] of folders) {
    const byName = externals.every((external) => files.includes(external))
    const names = new Set(externals.flatMap((external) => [external.requested, ...external.files]))
    if (byName) names.add(resource)
    if (!byName) names.delete(resource)
    const denied = names.size
      ? yield* permission.deniedResources({ ...request, action: "external_directory", resources: [...names] })
      : []
    const question = LocationMutation.externalDirectoryPermission(externals[0])
    const itself = externals.flatMap((external) => external.itself ?? [])
    const resources = [...new Set([...question.resources, ...itself])].filter((name) => !byName && !known(name))
    if (resources.length + denied.length === 0) continue
    yield* permission.assert({ ...request, ...question, resources: [...new Set([...resources, ...denied])] })
    asked.push(...resources)
  }
  return asked
})

/**
 * What a search in a folder outside found, without what a rule denies: a folder below, or a single file. `roots` are the
 * searched folder's names, its real one and the one that was asked for: a rule counts under either.
 */
export const withoutDenied = Effect.fn("ExternalDirectory.withoutDenied")(function* <
  T extends { readonly path: string },
>(permission: PermissionV2.Interface, request: Request, roots: readonly string[], entries: readonly T[]) {
  const names = (entry: T) =>
    roots.flatMap((root) =>
      [path.join(root, path.dirname(entry.path), "*"), path.join(root, entry.path)].map((name) =>
        name.replaceAll("\\", "/"),
      ),
    )
  const denied = new Set(
    yield* permission.deniedResources({
      ...request,
      action: "external_directory",
      resources: [...new Set(entries.flatMap(names))],
    }),
  )
  return denied.size === 0 ? entries : entries.filter((entry) => !names(entry).some((name) => denied.has(name)))
})
