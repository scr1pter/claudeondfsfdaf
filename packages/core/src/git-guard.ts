export * as GitGuard from "./git-guard"

import { readFileSync } from "node:fs"
import path from "node:path"
import { Egress } from "./local-mode/egress"
import { WorkTree } from "./util/work-tree"

/*
 * The engine's own git runs outside any sandbox, in repositories a command in Vector Local's sandbox may write, and git
 * runs what a repository's settings name: filter and diff drivers, hooks, an ssh command. The sandbox keeps those
 * settings read-only (engine sandbox.ts, `checkoutSettings`), so the drivers and hooks the owner set up (Git LFS,
 * git-crypt) go on working for the engine and for commands alike. What a mount cannot keep out is decided here, with
 * Vector Local on, for every git the engine starts but the unattended checkouts' (engine worktree/index.ts), which has
 * stricter rules of its own: settings read from another folder, and a repository inside the repository, whose settings
 * are its own and may be a command's. Nothing changes with Vector Local off.
 *
 * A command may still be running, so nothing here may rest on a look at the files alone: git gets what decides which
 * settings it reads as an argument or in its environment.
 */

// Under these settings, which the owner's own config may turn on, git works inside each submodule: it switches,
// resets and pushes them too, and shows their changes line by line.
const CLOSED = ["submodule.recurse=false", "diff.submodule=short", "push.recurseSubmodules=no"].flatMap((setting) => [
  "-c",
  setting,
])

// git runs itself in every repository the index holds as a submodule to say whether that one has changes, and a
// command can make one of any folder. So the engine compares only the commit each is at, which runs nothing in it.
// diff-files feeds the snapshots' `git add`, which would look inside again, so there a submodule is left out. After it
// switches, git lists the local changes the same way unless it is told to be quiet, and it still says why it failed.
// `git add`, `git commit` with nothing to commit, `git stash` and `git describe --dirty` look inside too and take no
// such option: with Vector Local on the engine stages with `stage` (engine git/index.ts), commits with --allow-empty
// once it knows that something is staged, and starts neither of the others.
const OWN: Readonly<Record<string, string>> = {
  status: "--ignore-submodules=dirty",
  diff: "--ignore-submodules=dirty",
  "diff-index": "--ignore-submodules=dirty",
  "diff-files": "--ignore-submodules=all",
  fetch: "--no-recurse-submodules",
  switch: "--quiet",
  checkout: "--quiet",
}

// git's own options that take the next argument as their value, before the subcommand.
const GLOBAL_VALUED = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--super-prefix"])

/** The error a git the engine may not start fails with, whose message says why (`refusal`). */
export class Refused extends Error {
  readonly code = "EACCES"
  readonly syscall = "spawn git"
}

/** Where the subcommand starts: past git's own options, and the value of each that takes one. */
export function subcommandAt(args: readonly string[]) {
  const at = args.findIndex((word, index) => !word.startsWith("-") && !GLOBAL_VALUED.has(args[index - 1] ?? ""))
  return at < 0 ? args.length : at
}

/**
 * How the engine starts a git command in `cwd` with the environment `env`: the arguments git gets, and its environment.
 * Or why it does not start it (`refused`). All of it comes from one look at the files.
 */
export function start(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  const policy = Egress.policy()
  const subcommand = command[subcommandAt(command)]
  // `init` and `clone` make a repository of their own, and a caller that names the settings to read has decided.
  const place =
    !policy.enabled || subcommand === "init" || subcommand === "clone" || env.GIT_COMMON_DIR
      ? undefined
      : repository(command, cwd, env)
  const settings = place && settingsOf(place.folder)
  const refused = policy.enabled ? refusal(subcommand, place, settings) : undefined
  if (refused !== undefined) return { refused }
  return {
    refused,
    args: args(command),
    env: place && settings && pins(place, settings) ? { ...env, GIT_COMMON_DIR: settings } : env,
  }
}

/** The arguments the engine's git gets: `args`, kept out of the repositories inside the one it runs in. */
export function args(command: readonly string[]) {
  const at = subcommandAt(command)
  if (!Egress.policy().enabled || at === command.length) return [...command]
  const own = OWN[command[at]!]
  return [...command.slice(0, at), ...CLOSED, command[at]!, ...(own ? [own] : []), ...command.slice(at + 1)]
}

/**
 * The repositories an index holds, from what `git ls-files --stage -z` prints, each with the commit it is at there.
 */
export function submodules(listing: string) {
  const held = listing.split("\0").filter((entry) => entry.startsWith("160000 "))
  return Array.from(new Map(held.map((entry) => [entry.slice(entry.indexOf("\t") + 1), entry.split(" ")[1]!]))).map(
    ([file, commit]) => ({ file, commit }),
  )
}

// No checkout git makes reads its settings from a folder other than its own: only a linked checkout has a `commondir`
// file, and it names the repository that holds it. A command can write that file, so it is said where one lies. The
// commands that run git in each submodule are refused where one is a repository of its own, as a submodule git made
// never is.
function refusal(
  subcommand: string | undefined,
  place: { folder: string; top: string | undefined } | undefined,
  settings: string | undefined,
) {
  if (!place) return undefined
  const file = path.join(place.folder, "commondir")
  if (WorkTree.stat(file) && (settings === place.folder || WorkTree.sharedFolder(place.folder) !== settings))
    return `Vector did not run git here. ${file} makes git read another folder's settings, which no checkout git makes does, so a command may have left it there. Delete that file if you did not write it.`
  if (subcommand !== "submodule" || !place.top) return undefined
  const nested = checkouts(place.top).find((module) => WorkTree.stat(path.join(module, ".git"))?.isDirectory())
  return nested === undefined
    ? undefined
    : `Vector did not run git in the submodules here. ${nested} is a repository of its own, with settings Vector did not check.`
}

// The Git folder a command works in, and its work tree: the ones its options or environment name, or the checkout
// around the folder it starts in.
function repository(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  const options = command.slice(0, subcommandAt(command))
  const start = path.resolve(cwd, ...options.filter((_, index) => options[index - 1] === "-C"))
  const named = (option: string) =>
    options.flatMap((word, index) =>
      word.startsWith(`${option}=`) ? [word.slice(option.length + 1)] : options[index - 1] === option ? [word] : [],
    )
  const place = (value: string | undefined) => (value ? WorkTree.real(path.resolve(start, value)) : undefined)
  const chosen = place(named("--git-dir").at(-1) ?? env.GIT_DIR)
  const work = place(named("--work-tree").at(-1) ?? env.GIT_WORK_TREE)
  if (chosen) return { folder: chosen, top: work }
  const at = WorkTree.real(start)
  const found = checkout(at)
  // Started inside a Git folder, git takes the innermost one there, a submodule's say, for the repository.
  if (!found || (at !== found.folder && WorkTree.within(at, found.folder))) return undefined
  return { folder: found.folder, top: work ?? found.top }
}

// As git looks for it: a `.git` that is no Git folder, an empty one say, is passed over for the checkout around it.
function checkout(folder: string): { top: string; folder: string } | undefined {
  const top = WorkTree.root(folder)
  if (top === undefined) return undefined
  const git = WorkTree.gitFolder(top)
  if (git && WorkTree.stat(path.join(git, "HEAD"))) return { top, folder: git }
  return path.dirname(top) === top ? undefined : checkout(path.dirname(top))
}

// The folder a Git folder's config and hooks lie in: its own, or for a linked checkout's, the repository that holds it.
// A command may write a linked checkout's own folder, but not take the config and hooks out of the repository's, so
// those say that one holds it, whatever its `commondir` says.
function settingsOf(folder: string) {
  const parent = path.dirname(folder)
  const holder = path.dirname(parent)
  if (path.basename(folder) === ".git" || path.basename(parent) !== "worktrees") return folder
  const holds = ["config", "hooks"].every((name) => WorkTree.stat(path.join(holder, name)))
  return holds || WorkTree.sharedFolder(folder) === holder ? holder : folder
}

/**
 * Whether git is told by name which folder's settings to read, so that it reads the config, filters and hooks of its
 * own repository whatever a command does to `commondir` meanwhile. In a linked checkout always. Elsewhere only where the
 * sandbox cannot keep that file from being made: no mount on Linux can, seatbelt does, and Windows has no sandbox. The
 * hooks git runs get the name too, as a linked checkout's get GIT_DIR, so one that works in another repository has to
 * clear git's variables first.
 */
function pins(place: { folder: string; top: string | undefined }, settings: string) {
  if (settings !== place.folder) return process.platform !== "win32"
  // Of a folder named to it, git does not read whether the repository is bare or keeps its work tree elsewhere.
  const config = read(path.join(place.folder, "config")) ?? ""
  const work = config.match(/^\s*worktree\s*=\s*"?(.+?)"?\s*$/im)?.[1]
  return (
    process.platform === "linux" &&
    !/^\s*bare\s*=\s*true\b/im.test(config) &&
    (work === undefined || WorkTree.real(path.resolve(place.folder, work)) === place.top)
  )
}

// Every submodule folder .gitmodules names, with the ones inside it, each once by its real path.
function checkouts(top: string, seen = new Set([top])): string[] {
  return [...(read(path.join(top, ".gitmodules")) ?? "").matchAll(/^\s*path\s*=\s*"?(.+?)"?\s*$/gm)].flatMap(
    (match) => {
      const module = WorkTree.real(path.resolve(top, match[1]!))
      if (seen.has(module)) return []
      seen.add(module)
      return [module, ...checkouts(module, seen)]
    },
  )
}

function read(file: string) {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return undefined
  }
}
