export * as GitGuard from "./git-guard"

import { readFileSync } from "node:fs"
import path from "node:path"
import { Egress } from "./local-mode/egress"
import { WorkTree } from "./util/work-tree"

/*
 * The engine's own git runs outside any sandbox, in repositories a command in Vector Local's sandbox may write, and git
 * runs what a repository's settings name: filter and diff drivers, hooks, an ssh command. The sandbox keeps those
 * settings read-only (engine sandbox.ts, `checkoutSettings`), so the drivers and hooks the owner set up (Git LFS,
 * git-crypt) go on working for the engine and for commands alike. What a mount cannot keep out is decided here, for
 * every git the engine starts, with Vector Local on: settings read from another folder, and a repository inside the
 * repository, whose settings are its own. Nothing changes with Vector Local off.
 */

// git runs itself in every repository the index holds as a submodule to say whether that one has changes, and a
// command can make one of any folder. So the engine compares only the commit each is at, which runs nothing in it.
// diff-files feeds the snapshots' `git add`, which would look inside again, so there a submodule is left out.
const OWN: Readonly<Record<string, string>> = {
  status: "--ignore-submodules=dirty",
  diff: "--ignore-submodules=dirty",
  "diff-index": "--ignore-submodules=dirty",
  "diff-files": "--ignore-submodules=all",
  fetch: "--no-recurse-submodules",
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

/** The arguments the engine's git gets: `args`, kept out of the repositories inside the one it runs in. */
export function args(command: readonly string[]) {
  const at = subcommandAt(command)
  const own = Egress.policy().enabled ? OWN[command[at] ?? ""] : undefined
  return own === undefined ? [...command] : [...command.slice(0, at + 1), own, ...command.slice(at + 1)]
}

/**
 * The repositories an index holds, from what `git ls-files --stage -z` prints. `git add` looks inside each one, so with
 * Vector Local on the engine stages those with `git update-index`, which takes only the commit each is at, and leaves
 * them out of its `git add`.
 */
export function submodules(listing: string) {
  const held = listing.split("\0").filter((entry) => entry.startsWith("160000 "))
  return Array.from(new Set(held.map((entry) => entry.slice(entry.indexOf("\t") + 1))))
}

/**
 * Why the engine does not start this git command in `cwd`, or undefined where it may. No checkout git makes reads its
 * settings from a folder other than its own: only a linked checkout has a `commondir` file, and it names the
 * repository that holds it. A command can write that file, and on Linux no mount keeps it from being made, so git would
 * read the config, filters and hooks of whatever folder it names. The commands that run git in each submodule are
 * refused where one is a repository of its own, as a submodule git made never is.
 */
export function refusal(command: readonly string[], cwd: string) {
  if (!Egress.policy().enabled) return undefined
  const at = subcommandAt(command)
  const options = command.slice(0, at)
  const start = path.resolve(cwd, ...options.filter((_, index) => options[index - 1] === "-C"))
  const named = options.lastIndexOf("--git-dir")
  const top = WorkTree.root(WorkTree.real(start))
  const folder =
    named >= 0 ? WorkTree.real(path.resolve(start, options[named + 1] ?? "")) : top && WorkTree.gitFolder(top)
  if (folder && redirected(folder))
    return `Vector did not run git here. ${path.join(folder, "commondir")} makes git read another folder's settings, which no checkout git makes does, so a command may have left it there. Delete that file if you did not write it.`
  if (command[at] !== "submodule" || !top) return undefined
  const nested = checkouts(top).find((module) => WorkTree.stat(path.join(module, ".git"))?.isDirectory())
  return nested === undefined
    ? undefined
    : `Vector did not run git in the submodules here. ${nested} is a repository of its own, with settings Vector did not check.`
}

function redirected(folder: string) {
  if (!WorkTree.stat(path.join(folder, "commondir"))) return false
  const holder = path.dirname(folder)
  return path.basename(holder) !== "worktrees" || WorkTree.sharedFolder(folder) !== path.dirname(holder)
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
