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
import { PermissionV2 } from "@vectordevai/core/permission"
import { ProcessIsolation } from "@vectordevai/core/process-isolation"
import { askedAbout } from "@vectordevai/core/review/holdback"

type Kind = "file" | "directory"

type Options = {
  bypass?: boolean
  kind?: Kind
  /** The folders that `assertElsewhere` asked about already, before the tool looked for the path. */
  asked?: readonly string[]
  /** The path as the caller had it, from a tool that has followed its links already: a rule may name one of them. */
  named?: string
}

const contained = (real: string, ins: InstanceContext) => containsPath(real, realBoundary(ins))

const asGlob = (folder: string) =>
  process.platform === "win32"
    ? FSUtil.normalizePathPattern(path.join(folder, "*"))
    : path.join(folder, "*").replaceAll("\\", "/")

const slashed = (file: string) => file.replaceAll("\\", "/")

const same = (first: string, second: string) => Wildcard.spelled(first) === Wildcard.spelled(second)

// The name of a folder, or of a single file, that a link goes by, where a rule refuses it or asks about it. A rule that
// covers what the link leads to as well, such as one for every folder, says nothing of the link: that is asked about by
// itself.
const heldName = Effect.fnUntraced(function* (ctx: Tool.Context, name: string, leads: string) {
  const request = { permission: "external_directory", patterns: [name] }
  if (!ctx.heldRules) return ctx.deniedResources ? yield* ctx.deniedResources(request) : []
  const names = (rule: PermissionV1.Rule, folder: string) =>
    Wildcard.match(folder, rule.pattern) ||
    (rule.action === "deny" && PermissionV2.holdsFolder(request.permission, folder, rule.pattern))
  const held = (yield* ctx.heldRules(request.permission)).some((rule) => names(rule, name) && !names(rule, leads))
  if (!held) return []
  // A later rule, or an earlier "always", may allow it.
  return ctx.allowedResources && (yield* ctx.allowedResources(request)).length ? [] : [name]
})

/**
 * Asks about a path on another computer before anything looks for it, since Windows signs in there to do so. A tool that
 * looks for its path before `assertExternalDirectoryEffect` calls this first and hands on the folders it returns, none
 * for a path on this computer. Without a kind the path counts as a file and as a folder, unless a rule allows what is in
 * it, or denies the folder it lies in and not itself: a file there is refused once the tool knows that it is one.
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
  const itself = NetworkPath.within(away)
  const parent = NetworkPath.within(folder)
  const allowed =
    options?.kind || !ctx.allowedResources
      ? []
      : yield* ctx.allowedResources({ permission: "external_directory", patterns: [itself] })
  const denied =
    options?.kind || !ctx.deniedResources
      ? []
      : yield* ctx.deniedResources({ permission: "external_directory", patterns: [parent, itself] })
  const asked =
    allowed.length || (denied.includes(parent) && !denied.includes(itself))
      ? [itself]
      : [...new Set([parent, ...(options?.kind ? [] : [itself])])]
  // The path as the caller has it, which may lead there through a link. A rule that denies that name holds as well.
  const requested = path.resolve(FSUtil.windowsPath(target))
  const linked = !NetworkPath.elsewhere(target, [ins.directory, ins.worktree])
  const held = linked ? yield* heldName(ctx, NetworkPath.within(requested), asked[0]) : []
  yield* ctx.ask({
    permission: "external_directory",
    patterns: [...asked, ...held],
    // The narrower of the two, so that a yes to one folder is not one to those beside it.
    always: [...asked.slice(-1), ...held],
    metadata: {
      filepath: away,
      parentDir: folder,
      ...(linked ? { requestedPath: requested } : {}),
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
  const known = asked.some((name) => same(name, resolvedGlob))
  // A file that is allowed by its own name needs no word for its folder, unless a rule denies that. The name of a link on
  // the way was asked about then as well.
  const itself = kind === "file" && asked.some((name) => same(name, NetworkPath.within(full)))
  // Windows spells a path with its links followed, so the name a rule may be written for is compared apart from it.
  const spelled = options?.named ?? requested
  // A rule that denies the folder a link leads to holds under the link's name as well, and one that denies a single file
  // by its name holds for that file.
  const single =
    kind === "directory"
      ? []
      : yield* Effect.forEach(
          [requested, spelled].map(slashed).filter((name) => !same(name, slashed(full))),
          (name) => heldName(ctx, name, slashed(full)),
        ).pipe(Effect.map((held) => [slashed(full), ...held.flat()]))
  const names = [...(!known && (itself || resolvedGlob !== glob) ? [resolvedGlob] : []), ...single]
  const denied =
    names.length > 0 && ctx.deniedResources
      ? yield* ctx.deniedResources({ permission: "external_directory", patterns: [...new Set(names)] })
      : []
  if ((known || itself) && denied.length === 0) return true
  const named = NetworkPath.within(kind === "directory" ? spelled : path.dirname(spelled))
  const held = same(named, glob) ? [] : yield* heldName(ctx, named, resolvedGlob)

  yield* ctx.ask({
    permission: "external_directory",
    patterns: [glob, ...denied, ...held],
    always: [glob, ...held],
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

/** What a search in a folder outside found, without what a rule denies: a folder below, or a single file. */
export const withoutDenied = Effect.fn("Tool.withoutDenied")(function* <T>(
  ctx: Tool.Context,
  search: string,
  entries: readonly T[],
  // An entry's path, or every spelling of it.
  target: (entry: T) => readonly string[],
) {
  const deniedResources = ctx.deniedResources
  if (!deniedResources || contained(FSUtil.realpath(search), yield* InstanceState.context)) return entries
  const files = [...new Set(entries.flatMap(target))]
  const folders = yield* Effect.filter(
    [...new Set(files.map((file) => path.dirname(file)))],
    Effect.fnUntraced(function* (folder) {
      const [named, glob] = [NetworkPath.within(folder), asGlob(folder)]
      const held = same(named, glob) ? [] : yield* heldName(ctx, named, glob)
      const denied = yield* deniedResources({ permission: "external_directory", patterns: [glob, ...held] })
      return denied.length > 0
    }),
  )
  const single = yield* Effect.filter(
    yield* deniedResources({ permission: "external_directory", patterns: files.map(slashed) }),
    Effect.fnUntraced(function* (name) {
      const real = slashed(FSUtil.realpath(name))
      return same(name, real) || (yield* heldName(ctx, name, real)).length > 0
    }),
  )
  if (folders.length === 0 && single.length === 0) return entries
  const shut = new Set([...folders, ...single])
  return entries.filter(
    (entry) => !target(entry).some((file) => shut.has(path.dirname(file)) || shut.has(slashed(file))),
  )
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
  const patterns = readPatterns(ins.worktree, target)
  return (
    patterns.every((pattern) => allowed("read", pattern)) &&
    wholePaths(ins, { permission: "read", patterns }, rules).length === 0 &&
    (contained(FSUtil.realpath(target), ins) || allowed("external_directory", asGlob(path.dirname(target))))
  )
}

/**
 * The edit permission patterns for a file. A link counts as the file it leads to as well, and another name of the
 * project's folder as the project's own. Where both names lie outside, a rule that opens a folder there, such as Plan's
 * own, has one of them: the second counts where a rule refuses it by name, and in Manual, where the person's own rule may
 * let a change through unasked.
 */
export const editPatterns = Effect.fn("Tool.editPatterns")(function* (
  ctx: Pick<Tool.Context, "manual" | "deniedResources" | "denyRules">,
  ins: InstanceContext,
  target: string,
) {
  const patterns = readPatterns(ins.worktree, target)
  if (patterns.length === 1 || containsPath(target, ins) || contained(FSUtil.realpath(target), ins)) return patterns
  if (ctx.manual && (yield* ctx.manual())) return patterns
  const [requested, real] = patterns
  const named = ctx.denyRules ? (yield* ctx.denyRules("edit", real)).some((rule) => rule.pattern !== "*") : false
  const denied =
    named && ctx.deniedResources ? yield* ctx.deniedResources({ permission: "edit", patterns: [real] }) : []
  return [requested, ...denied]
})

/**
 * A file outside the project is asked about by the way to it (`../../work/a`), and a rule may have its whole path
 * (`~/work/a`). Of those files the whole paths, by any name, that such a rule refuses or asks about. It counts like any
 * other: not where a later rule fits the way to the file.
 */
export function wholePaths(
  ins: InstanceContext,
  request: Pick<PermissionV1.Request, "permission" | "patterns">,
  rules: PermissionV1.Ruleset,
) {
  if (request.permission !== "read" && request.permission !== "edit") return []
  const whole = rules.filter((rule) => path.isAbsolute(rule.pattern))
  if (whole.every((rule) => rule.action === "allow")) return []
  return request.patterns.flatMap((pattern) => {
    const file = path.resolve(ins.worktree, pattern)
    if (containsPath(file, ins)) return []
    const at = rules.lastIndexOf(Permission.evaluate(request.permission, pattern, rules))
    return [...new Set([file, FSUtil.realpath(file)])]
      .map((name) => name.replaceAll("\\", "/"))
      .filter((name) => {
        const rule = Permission.evaluate(request.permission, name, whole)
        return rule.action !== "allow" && rules.lastIndexOf(rule) > at
      })
  })
}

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
