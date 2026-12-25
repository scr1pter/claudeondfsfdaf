import path from "path"
import { Effect } from "effect"
import { InstanceState } from "@/effect/instance-state"
import type * as Tool from "./tool"
import { Permission } from "@/permission"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { containsPath, realBoundary, type InstanceContext } from "../project/instance-context"
import { FSUtil } from "@vectordevai/core/fs-util"
import { NetworkPath } from "@vectordevai/core/network-path"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { ProcessIsolation } from "@vectordevai/core/process-isolation"
import { askedAbout } from "@vectordevai/core/review/holdback"

type Kind = "file" | "directory"

type Options = {
  bypass?: boolean
  kind?: Kind
  /** The folders that `assertElsewhere` asked about already, before the tool looked for the path. */
  asked?: readonly string[]
}

const contained = (real: string, ins: InstanceContext) => containsPath(real, realBoundary(ins))

const asGlob = (folder: string) =>
  process.platform === "win32"
    ? FSUtil.normalizePathPattern(path.join(folder, "*"))
    : path.join(folder, "*").replaceAll("\\", "/")

/**
 * Asks about a path on another computer before anything looks for it, since Windows signs in there to do so. A tool that
 * looks for its path before `assertExternalDirectoryEffect` calls this first and hands on the folders it returns, none
 * for a path on this computer. Without a kind the path counts as a file and as a folder.
 */
export const assertElsewhere = Effect.fn("Tool.assertElsewhere")(function* (
  ctx: Tool.Context,
  target: string,
  options?: Pick<Options, "bypass" | "kind">,
) {
  ProcessIsolation.assertToolPath(target)
  if (options?.bypass) return []
  const ins = yield* InstanceState.context
  const away = NetworkPath.away(target, [ins.directory, ins.worktree])
  if (away === undefined) return []
  const folder = options?.kind === "directory" ? away : NetworkPath.parent(away)
  const asked = [...new Set([folder, ...(options?.kind ? [] : [away])].map(NetworkPath.within))]
  // The path as the caller has it, which may lead there through a link. A rule that denies that name holds as well.
  const requested = path.resolve(FSUtil.windowsPath(target))
  const linked = NetworkPath.elsewhere(target, [ins.directory, ins.worktree])
    ? []
    : [requested, path.dirname(requested)]
  const denied =
    linked.length && ctx.deniedResources
      ? yield* ctx.deniedResources({ permission: "external_directory", patterns: linked.map(NetworkPath.within) })
      : []
  yield* ctx.ask({
    permission: "external_directory",
    patterns: [...asked, ...denied],
    always: [asked[0]],
    metadata: {
      filepath: away,
      parentDir: folder,
      ...(linked.length ? { requestedPath: requested } : {}),
    },
  })
  return asked
})

export const assertExternalDirectoryEffect = Effect.fn("Tool.assertExternalDirectory")(function* (
  ctx: Tool.Context,
  target?: string,
  options?: Options,
) {
  if (!target) return false

  ProcessIsolation.assertToolPath(target)

  if (options?.bypass) return false

  const asked = options?.asked ?? (yield* assertElsewhere(ctx, target, { kind: options?.kind ?? "file" }))

  const ins = yield* InstanceState.context
  // Containment is decided on the real destination, never on the requested path.
  // A symlink committed inside the project satisfies a purely textual check, so
  // checking the requested path would let any repository that ships such a link
  // hand a tool unprompted read and write access to the rest of the filesystem.
  // Both sides have to be resolved: the instance directory is itself commonly
  // reached through a link (/tmp -> /private/tmp on macOS), and comparing a real
  // path against a symlinked root would prompt for every file in the project.
  const full = FSUtil.realpath(target)
  if (contained(full, ins)) return false

  const kind = options?.kind ?? "file"
  const dir = kind === "directory" ? full : path.dirname(full)
  // Lexical only: FSUtil.resolve runs realpathSync, which would follow the very
  // link whose name the rule is meant to keep.
  const requested = path.resolve(FSUtil.windowsPath(target))
  const requestedDir = kind === "directory" ? requested : path.dirname(requested)
  // The rule is written against the path the caller actually asked for, so an
  // allow the user already granted on a link keeps matching and approving once
  // does not silently depend on where the link happens to point today.
  // Containment above is still decided on the resolved destination, so this
  // only changes which name the rule carries, never whether we ask.
  const glob = asGlob(requestedDir)
  const resolvedGlob = asGlob(dir)
  // What was asked about by its name is asked about again only where it really is another folder.
  if (asked.some((name) => Wildcard.spelled(name) === Wildcard.spelled(resolvedGlob))) return true
  // A rule that denies the folder a link leads to holds under the link's name as well.
  const denied =
    resolvedGlob !== glob && ctx.deniedResources
      ? yield* ctx.deniedResources({ permission: "external_directory", patterns: [resolvedGlob] })
      : []

  yield* ctx.ask({
    permission: "external_directory",
    patterns: [glob, ...denied],
    always: [glob],
    metadata: {
      // The resolved path, so an approval reads as the directory that is really
      // being opened up rather than the in-project name of the link.
      filepath: full,
      parentDir: dir,
      // Surfaced separately so an approval prompt can show that the requested
      // path is a link and where it lands.
      ...(resolvedGlob === glob ? {} : { requestedPath: requested }),
    },
  })
  return true
})

export async function assertExternalDirectory(ctx: Tool.Context, target?: string, options?: Options) {
  return Effect.runPromise(assertExternalDirectoryEffect(ctx, target, options))
}

/** What a search in a folder outside found, without what lies in a folder below that a rule denies. */
export const withoutDenied = Effect.fn("Tool.withoutDenied")(function* <T>(
  ctx: Tool.Context,
  search: string,
  entries: readonly T[],
  // An entry's path, or every spelling of it.
  target: (entry: T) => readonly string[],
) {
  if (!ctx.deniedResources || contained(FSUtil.realpath(search), yield* InstanceState.context)) return entries
  const folders = (entry: T) => target(entry).map((file) => asGlob(path.dirname(file)))
  const denied = new Set(
    yield* ctx.deniedResources({ permission: "external_directory", patterns: [...new Set(entries.flatMap(folders))] }),
  )
  return denied.size === 0 ? entries : entries.filter((entry) => !folders(entry).some((folder) => denied.has(folder)))
})

/**
 * The read permission patterns for a file: the name the caller used and, when it differs, the file really read.
 * Rules such as `*.env: ask` name real files, so a link (`notes.txt -> .env`) or another spelling on a disk that
 * ignores case (`.ENV` on macOS) would otherwise read the guarded file under a name no rule matches.
 */
export function readPatterns(worktree: string, target: string) {
  const requested = path.relative(worktree, target)
  const real = path.relative(FSUtil.realpath(worktree), FSUtil.realpath(target))
  return requested === real ? [requested] : [requested, real]
}

/**
 * The link's own name and the file behind it, when an agent asks before it reads that file and the link does not say
 * so: whoever picked `notes.txt` did not pick `.env`.
 */
export function heldLink(worktree: string, target: string) {
  const [name, real] = readPatterns(worktree, target)
  if (real === undefined || askedAbout(name) || !askedAbout(real)) return undefined
  return { name, target: real }
}

/** Whether `rules` let the read tool read the file without a question: neither its name nor its folder asks. */
export function readsUnasked(rules: PermissionV1.Ruleset, ins: InstanceContext, target: string) {
  const allowed = (permission: string, pattern: string) =>
    Permission.evaluate(permission, pattern, rules).action === "allow"
  return (
    readPatterns(ins.worktree, target).every((pattern) => allowed("read", pattern)) &&
    (contained(FSUtil.realpath(target), ins) || allowed("external_directory", asGlob(path.dirname(target))))
  )
}

/**
 * The edit permission patterns for a file. In Manual, where the person's own rule may let a change through unasked, a
 * link counts as the file it leads to as well.
 */
export const editPatterns = Effect.fn("Tool.editPatterns")(function* (
  ctx: Pick<Tool.Context, "manual">,
  worktree: string,
  target: string,
) {
  return ctx.manual && (yield* ctx.manual()) ? readPatterns(worktree, target) : [path.relative(worktree, target)]
})

/** Restricted review listings expose only resources without an explicit read denial. */
export function filterReadListing<T>(
  ctx: Tool.Context,
  worktree: string,
  entries: readonly T[],
  // An entry's path, or every spelling of it (the name the caller used and the one a link resolved to).
  target: (entry: T) => string | readonly string[],
  // The folder they are in, which may be looked at.
  options?: { readonly folder?: string },
) {
  if (ctx.extra?.restrictedReadListing !== true) return Effect.succeed(entries)
  if (!ctx.deniedResources)
    return Effect.die(new Error("This restricted review cannot inspect file listing permissions."))
  const away = NetworkPath.each([worktree, ...(options?.folder ? [options.folder] : [])])
  // Nothing looks where a link leads that lies on another computer: it counts by its name and by the one it leads to.
  const names = (file: string) => {
    const leads = away(file)
    return leads === undefined
      ? readPatterns(worktree, file)
      : [path.relative(worktree, file), path.relative(worktree, leads)]
  }
  const candidates = entries.map((entry) => ({
    entry,
    resources: [
      ...new Set([...new Set([target(entry)].flat())].flatMap(names).map((resource) => resource.replaceAll("\\", "/"))),
    ],
  }))
  return ctx
    .deniedResources({ permission: "read", patterns: [...new Set(candidates.flatMap((entry) => entry.resources))] })
    .pipe(
      Effect.map((refused) => {
        const denied = new Set(refused)
        return candidates
          .filter((entry) => !entry.resources.some((resource) => denied.has(resource)))
          .map((entry) => entry.entry)
      }),
    )
}
