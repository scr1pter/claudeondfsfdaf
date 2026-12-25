export * as GitGuard from "./git-guard"

import path from "node:path"
import { GitConfig } from "./git-config"
import { GitPrograms } from "./git-programs"
import { GitState } from "./git-state"
import { Egress } from "./local-mode/egress"
import { OpenFolders } from "./open-folders"
import { searchOutside } from "./util/outside-repository"
import { WorkTree } from "./util/work-tree"

/*
 * The engine's own git runs outside any sandbox, in repositories a command in Vector Local's sandbox may write, and git
 * runs what a repository's settings name: filter and diff drivers, hooks, an ssh command. The sandbox keeps those
 * settings read-only (engine sandbox.ts, `checkoutSettings`), so the drivers and hooks the owner set up (Git LFS,
 * git-crypt) go on working for the engine and for commands alike. What a mount cannot keep out is decided here, with
 * Vector Local on, for every git the engine starts but the unattended checkouts' (engine worktree/index.ts), which has
 * stricter rules of its own: settings read from another folder, a repository inside the repository, whose settings are
 * its own and may be a command's, a repository made where Vector works after a command first ran there (`remember`), a
 * link on the way to the settings or hooks (`moved`), a hooks folder that holds the whole checkout (`exposed`), and a
 * program git looks up by name in a PATH folder a command may write (`searching`).
 *
 * With Vector Local on or off, a git that only reads a repository the person has not trusted starts no program that the
 * repository alone names (`reading`, git-programs.ts), and none starts there that its settings could keep waiting.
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
// `git add`, `git rm` without -f, `git commit` with nothing to commit, `git stash` and `git describe --dirty` look inside
// too and take no such option: with Vector Local on the engine stages with `stage` (engine git/index.ts), takes a file
// out of the index with -f or `update-index`, commits with --allow-empty once it knows that something is staged, and
// starts neither of the others.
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

/** What a Refused under `error`, what starting git through a process service failed with, says to the person. */
export function reason(error: unknown): string | undefined {
  if (error instanceof Refused) return error.message
  return error instanceof Error ? reason(error.cause) : undefined
}

/** Where the subcommand starts: past git's own options, and the value of each that takes one. */
export function subcommandAt(args: readonly string[]) {
  const at = args.findIndex((word, index) => !word.startsWith("-") && !GLOBAL_VALUED.has(args[index - 1] ?? ""))
  return at < 0 ? args.length : at
}

type Started =
  | { readonly refused: string; readonly args?: undefined; readonly env?: undefined }
  | { readonly refused: undefined; readonly args: string[]; readonly env: NodeJS.ProcessEnv }

/**
 * How the engine starts a git command in `cwd` with the environment `env`: the arguments git gets, and its environment.
 * Or why it does not start it (`refused`).
 */
export function start(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv): Started {
  const local = guarded(command, cwd, env)
  if (local.refused !== undefined) return local
  const found = untrusted(command, cwd, env)
  if (!found) return local
  const subcommand = command[subcommandAt(command)]!
  const attributes = !PLAIN.has(subcommand) || subcommand === "check-attr"
  const failed =
    GitPrograms.unanswered(found, env) ?? (attributes ? GitPrograms.unansweredAttributes(found) : undefined)
  if (failed !== undefined) return { refused: `${UNREAD} ${failed}` }
  return ACTS.has(subcommand) || PLAIN.has(subcommand) ? local : reading(local.args, cwd, local.env, found)
}

const UNREAD = "Vector did not run git here, because it could not read this repository's Git settings."

// Vector starts these for what the person or an agent does: to commit, send, take over or lay out files. They run the
// repository's hooks and filters as git does, or what they store would not be what the person's own git stores.
const ACTS = new Set([
  ...[
    "add",
    "am",
    "apply",
    "checkout",
    "checkout-index",
    "cherry-pick",
    "clean",
    "commit",
    "commit-tree",
    "gc",
    "merge",
    "mv",
  ],
  ...["pull", "push", "rebase", "reset", "restore", "revert", "rm", "stash", "submodule", "switch", "update-index"],
  "worktree",
])
// These make a repository, or start no program whatever the settings say.
const PLAIN = new Set(["init", "clone", "config", "rev-parse", "check-ref-format", "check-attr", "check-ignore"])

// The repository that `command` reads, where the person has not trusted it.
function untrusted(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  // A caller that names the settings to read has decided.
  if (subcommandAt(command) === command.length || env.GIT_COMMON_DIR) return undefined
  const place = repository(command, cwd, env)
  if (!place) return undefined
  const found = { folder: place.folder, settings: settingsOf(place.folder), top: place.top ?? place.at, cwd: place.cwd }
  return GitPrograms.trusted(found) ? undefined : found
}

const CONNECTS = new Set(["fetch", "ls-remote"])
// The commands that can render a diff, in which git would start a diff driver.
const DIFFS = new Set(["diff", "show", "log", "whatchanged", "diff-files", "diff-index", "diff-tree"])
const TRUST = "Trust this repository in Settings, under Repository trust, then try again."

// `command` as a git gets it that starts none of the programs that only the repository at `place` names, or why it would
// answer wrongly without them.
function reading(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv, place: GitPrograms.Place): Started {
  const { kept, failed } = GitPrograms.kept(place, env)
  if (failed !== undefined) return { refused: `${UNREAD} ${failed}` }
  // A setting given to git ends its name at the first "=".
  const odd = kept.settings.find(([name]) => name.includes("="))
  if (odd)
    return {
      refused: `Vector did not run git here. This repository's own Git settings name a program in ${odd[0]}, which Vector cannot leave out. ${TRUST}`,
    }
  const at = subcommandAt(command)
  const subcommand = command[at]!
  const rest = command.slice(at + 1)
  const looks = compares(subcommand, rest)
  if (looks && GitPrograms.filtered(kept.filters, command.slice(0, at), cwd, env))
    return {
      refused: `Vector does not show changes here yet. This repository's own Git settings name a program that converts its files (${kept.filters.join(", ")}), and without it unchanged files would count as changed. ${TRUST}`,
    }
  // git runs itself in each repository inside, with that one's settings and none of these.
  const enters =
    (looks && !rest.some((word) => /^--ignore-submodules(?:=(?:dirty|all))?$/.test(word))) || subcommand === "fetch"
  const inside = enters ? GitPrograms.inside(place, env) : []
  if (!inside)
    return {
      refused: "Vector did not run git here, because git did not list the repositories inside this one. Try again.",
    }
  const inner = enters ? naming(place, env, looks ? LOOKING : /./) : undefined
  if (inner !== undefined && looks && subcommand !== "diff-files")
    return {
      refused: `Vector does not show changes here yet. The Git settings of ${inner}, a repository inside this one, name a program that git would run to look for changes there. ${TRUST}`,
    }
  const options = [
    ...(DIFFS.has(subcommand) ? kept.diff : []),
    ...(subcommand === "blame" ? kept.diff.filter((option) => option === "--no-textconv") : []),
    ...(CONNECTS.has(subcommand) && kept.far ? ["--upload-pack=git-upload-pack"] : []),
    ...(inner !== undefined ? [subcommand === "fetch" ? "--no-recurse-submodules" : "--ignore-submodules=all"] : []),
  ]
  return {
    refused: undefined,
    args: [
      ...kept.settings.flatMap(([name, value]) => ["-c", `${name}=${value}`]),
      ...command.slice(0, at),
      subcommand,
      ...options,
      ...rest,
    ],
    env: {
      ...env,
      // A partial clone fetches what it lacks as it is read, and then no option says which program answers.
      ...(kept.far && !CONNECTS.has(subcommand) ? { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" } : {}),
      // Its hooks run where git writes the index of a repository inside.
      ...(inside.length > 0 ? { GIT_OPTIONAL_LOCKS: "0" } : {}),
    },
  }
}

// Whether git compares the files on the disk with what it stores to show what changed. `ls-files --modified` does too, but
// lists what is to be staged (git-stage.ts), where one too many does no harm.
function compares(subcommand: string, rest: readonly string[]) {
  if (subcommand === "status" || subcommand === "diff-files") return true
  if (subcommand === "diff-index") return !rest.includes("--cached")
  if (subcommand !== "diff" || rest.some((word) => ["--cached", "--staged", "--no-index"].includes(word))) return false
  const end = rest.indexOf("--")
  const named = rest.slice(0, end < 0 ? rest.length : end).filter((word) => !word.startsWith("-"))
  return named.length < 2 && !named.some((word) => word.includes(".."))
}

// The settings whose program runs as git looks for changes in a repository inside.
const LOOKING = /^(?:core\.fsmonitor$|filter\.|lfs\.)/

// A repository inside the one at `place`, or inside one of those, whose settings name a program as one of `kinds`.
function naming(place: GitPrograms.Place, env: NodeJS.ProcessEnv, kinds: RegExp): string | undefined {
  // git starts there without what names the outer one.
  const own = { ...env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined }
  return GitPrograms.inside(place, env)?.find((top) => {
    const folder = gitFolderAt(WorkTree.real(top))
    if (!folder) return false
    const found = { folder, settings: settingsOf(folder), top: WorkTree.real(top), cwd: WorkTree.real(top) }
    if (GitPrograms.trusted(found)) return false
    const { kept, failed } = GitPrograms.kept(found, own)
    return (
      failed !== undefined ||
      kept.held.some((name) => kinds.test(name)) ||
      GitPrograms.inside(found, own) === undefined ||
      naming(found, own, kinds) !== undefined
    )
  })
}

/**
 * What to add to a connection's error where the repository's own settings say how to connect and Vector left them out
 * (`start`), or undefined.
 */
export function unused(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  if (!CONNECTS.has(command[subcommandAt(command)] ?? "")) return undefined
  const place = untrusted(command, cwd, env)
  const held = place ? GitPrograms.kept(place, env).kept.held.filter((name) => CONNECTING.test(name)) : []
  if (held.length === 0) return undefined
  return `Vector did not use ${held.join(", ")} from this repository's own Git settings. ${TRUST}`
}

const CONNECTING = /^(?:core\.(?:sshcommand|askpass|gitproxy)|credential|protocol|remote)\b/

// What Vector Local asks for besides.
function guarded(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  const policy = Egress.policy()
  const subcommand = command[subcommandAt(command)]
  // `init` and `clone` make a repository of their own, and a caller that names the settings to read has decided.
  const makes = subcommand === "init" || subcommand === "clone"
  const place = !policy.enabled || makes || env.GIT_COMMON_DIR ? undefined : repository(command, cwd, env)
  const settings = place && settingsOf(place.folder)
  const own = policy.enabled ? searching(command, cwd, env) : env
  const sources = place && settings ? sourcesOf(place, settings, own) : undefined
  // A caller that names the hooks folder itself has decided that too: the engine's own names none.
  const named = command.slice(0, subcommandAt(command)).some((word) => /^core\.hookspath=/i.test(word))
  const refused = !policy.enabled
    ? undefined
    : makes
      ? making(command, cwd, env)
      : (refusal(subcommand, place?.folder, settings) ??
        later(place?.at, settings) ??
        (sources && (moved(sources.paths) ?? (named ? undefined : exposed(place?.top, sources.hooks)))))
  if (refused !== undefined) return { refused }
  if (!place || !settings || !sources || !pins(place, settings)) return { refused, args: args(command), env: own }
  const hooks = named || sources.names.length === 0 ? undefined : GitState.hooks(own, sources.names, place.cwd)
  return { refused, args: args(command), env: { ...own, GIT_COMMON_DIR: settings, ...hooks } }
}

/**
 * What git reads the settings and hooks of the checkout at `top` from, or of the repository `top` is laid out as, in the
 * environment `env`: every path a command must not write, made or not. `configs` are the config files with the ones they
 * include, `hooks` the folders it takes hooks from, and `programs` the files the hooks there lead to by a link.
 */
export function sources(top: string, env: NodeJS.ProcessEnv) {
  const place = WorkTree.real(top)
  const folder = gitFolderAt(place)
  return folder ? sourcesOf({ folder, cwd: place }, settingsOf(folder), env) : undefined
}

function sourcesOf(place: { folder: string; cwd?: string }, settings: string, env: NodeJS.ProcessEnv) {
  const found = GitConfig.sources({ settings, folder: place.folder, cwd: place.cwd, env })
  // By the folder's real path, so that a link to it is one path that leads elsewhere and not one for each hook.
  const programs = found.hooks
    .map(WorkTree.real)
    .flatMap((folder) => GitState.HOOKS.map((name) => path.join(folder, name)))
  return {
    configs: found.files,
    hooks: found.hooks,
    programs: programs.filter((file) => WorkTree.entry(file)?.isSymbolicLink()),
    paths: [...found.files, ...found.hooks, ...programs],
    // The hooks git may find to run: all of them, where only git can tell which folder they lie in.
    names: GitState.HOOKS.filter(
      (name) =>
        found.unknown || found.hooks.some((folder) => (WorkTree.stat(path.join(folder, name))?.mode ?? 0) & 0o111),
    ),
  }
}

// What git starts by name although no setting says so: its helpers (git-lfs, git-credential-*, git-remote-*), and the
// programs it connects and signs with.
const LOOKED_UP = /^(?:git|ssh|gpg)/i

// `env` as git gets it: a PATH without the folders a command may write, in which git would look for the filters, helpers
// and hooks' programs its settings name, and for ssh. The rest stay, so an installed git-lfs is found as before.
function searching(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  const start = startOf(command.slice(0, subcommandAt(command)), cwd)
  const own = searchOutside(env, cwd, LOOKED_UP, { installed: true })
  return start === path.resolve(cwd) ? own : searchOutside(own, start, LOOKED_UP, { installed: true })
}

/**
 * Notes, before a command runs that may write `writable`, what repository each of `folders` and each folder around it is
 * the top of, or that it is of none. git takes the nearest one, so a command could make one there, with settings that
 * run its programs. What a sandbox keeps as it is needs no note: a `.git` that is there and is no link, or a bare
 * repository's settings. It cannot keep a link, so where one on the way to a repository's settings or hooks leads is
 * noted too, and so is that a command may write each of `folders`. Throws where a note cannot be kept, and then the
 * command may not run.
 */
export function remember(
  folders: readonly string[],
  writable: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
) {
  const writes = (place: string) => writable.some((folder) => WorkTree.within(place, folder))
  const around = (folder: string): string[] => (writes(folder) ? [folder, ...outside(folder).flatMap(around)] : [])
  const opened = new Set(folders.map(WorkTree.real))
  // Programs in one may be a command's from now on, also once Vector was started again (outside-repository.ts).
  Array.from(opened).filter(writes).forEach(GitState.noteWritten)
  new Set([...opened].flatMap(around)).forEach((place) => {
    const settings = settingsAt(place)
    if (settings === undefined) GitState.note(place, sharedOnce(place))
    if (settings !== undefined && WorkTree.entry(path.join(place, ".git"))?.isSymbolicLink())
      GitState.note(place, settings)
  })
  new Set([...opened].flatMap((folder) => sources(checkout(folder)?.top ?? folder, env)?.paths ?? [])).forEach(
    (file) => {
      if (WorkTree.route(file).slice(0, -1).some(writes)) GitState.noteLink(file, WorkTree.real(file))
    },
  )
}

// The settings a linked checkout read that was open at `place`, which holds none now. Its owner may make it again, and
// one that reads the same is as good as the first, whoever made it: the sandbox keeps the settings of the repository
// that holds it, which is open too. Not where each checkout may have a config of its own, which a command could write.
function sharedOnce(place: string) {
  const shared = OpenFolders.sharedBy(place)
  if (shared === undefined) return undefined
  return /\bworktreeconfig\b/i.test(WorkTree.read(path.join(shared, "config")) ?? "") ? undefined : shared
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
// file, and it names the repository that holds it. A command can write that file, so it is said where one lies.
// `git submodule` runs git in each submodule with the settings of whatever Git folder that one's `.git` names, and a
// command may write both, so the engine works in one only without its settings (engine git/index.ts,
// `withoutSettings`).
function refusal(subcommand: string | undefined, folder: string | undefined, settings: string | undefined) {
  if (subcommand === "submodule")
    return "Vector did not run git submodule here. While Vector Local is on, it runs no git with the settings of a repository inside the repository, because a command may have written them. Run it from your own terminal."
  if (!folder || !WorkTree.stat(path.join(folder, "commondir"))) return undefined
  if (settings !== folder && WorkTree.sharedFolder(folder) === settings) return undefined
  return `Vector did not run git here. ${path.join(folder, "commondir")} makes git read another folder's settings, which no checkout git makes does, so a command may have left it there. Delete that file if you did not write it.`
}

/** Drops what is noted about `folder` (`remember`), which need not be there: Vector makes or removes it itself. */
export function forget(folder: string) {
  GitState.forget(path.join(WorkTree.real(path.dirname(folder)), path.basename(folder)))
}

/** The repository in `folder` where it was made after a command first ran there (`remember`), and the note that says so. */
export function made(folder: string) {
  const place = WorkTree.real(folder)
  const settings = settingsAt(place)
  const file = settings && GitState.changed(place, settings)
  return file ? { folder: place, file } : undefined
}

// Why git may not use the repository at `at`, a real path, with the settings it has now (`remember`).
function later(at: string | undefined, settings: string | undefined) {
  const file = at === undefined ? undefined : GitState.changed(at, settings)
  if (file === undefined) return undefined
  return `Vector did not run git here. The repository in ${at} was made after a command first ran there with Vector Local on, so its settings may be a command's, and git runs the programs they name. If you made it yourself, delete ${file}, then try again.`
}

// Why git may not read its settings or hooks: one of `paths` leads elsewhere than when a command first ran (`remember`).
function moved(paths: readonly string[]) {
  const [found] = paths.flatMap((file) => {
    const note = GitState.movedLink(file, WorkTree.real(file))
    return note ? [{ file, note }] : []
  })
  if (!found) return undefined
  return `Vector did not run git here. A link on the way to ${found.file} led somewhere else when a command first ran with Vector Local on, so a command may have changed it, and git runs the programs it leads to. If you changed it yourself, delete ${found.note}, then try again.`
}

// Why git may not run hooks from a folder that holds the checkout at `top`: a command writes in it as it does its work.
function exposed(top: string | undefined, hooks: readonly string[]) {
  const writable = [...(top ? [top] : []), ...OpenFolders.all()]
  const folder = hooks
    .map(WorkTree.real)
    .find((folder) => top && WorkTree.within(top, folder) && writable.some((place) => WorkTree.within(folder, place)))
  if (!folder) return undefined
  return `Vector did not run git here. The setting core.hooksPath names ${folder}, which holds the whole checkout, so while Vector Local is on a command could have put a hook there. Give your hooks a folder of their own and set core.hooksPath to it, then try again.`
}

// `git init` where it starts makes the repository of a folder that had none, and so does a clone into one: what was noted
// there is over. What is there already, a repository or the start of one, may be a command's, and init would take it as
// it is.
function making(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  const at = subcommandAt(command)
  const options = command.slice(0, at)
  const named = env.GIT_DIR || options.some((word) => word.startsWith("--git-dir") || word === "--bare")
  const target = command[at] === "clone" ? command.at(-1)! : "."
  if (named || (command[at] === "init" && command.slice(at + 1).some((word) => !word.startsWith("-")))) return undefined
  const place = WorkTree.real(path.resolve(startOf(options, cwd), target))
  const git = path.join(place, ".git")
  if (WorkTree.stat(git)) return later(place, settingsAt(place) ?? git)
  forget(place)
  return undefined
}

function startOf(options: readonly string[], cwd: string) {
  return path.resolve(cwd, ...options.filter((_, index) => options[index - 1] === "-C"))
}

// The Git folder a command works in, its work tree and `at`, the folder whose `.git` it is: the ones its options or
// environment name, or the checkout around the folder it starts in, and then whether that lies `below` its top. `cwd` is
// the folder git runs in once it knows them: the top, unless it started outside.
function repository(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  const options = command.slice(0, subcommandAt(command))
  const start = startOf(options, cwd)
  const named = (option: string) =>
    options.flatMap((word, index) =>
      word.startsWith(`${option}=`) ? [word.slice(option.length + 1)] : options[index - 1] === option ? [word] : [],
    )
  const place = (value: string | undefined) => (value ? WorkTree.real(path.resolve(start, value)) : undefined)
  const git = named("--git-dir").at(-1) ?? env.GIT_DIR
  const chosen = place(git)
  const from = WorkTree.real(start)
  const runs = (top: string | undefined) => (top !== undefined && WorkTree.within(from, top) ? top : from)
  const work = place(named("--work-tree").at(-1) ?? env.GIT_WORK_TREE)
  if (git && chosen) {
    const marker = path.resolve(start, git)
    const kept = path.basename(marker) === ".git" && WorkTree.entry(path.join(chosen, "HEAD"))
    const at = kept ? WorkTree.real(path.dirname(marker)) : undefined
    return { folder: chosen, top: work, at, below: false, cwd: runs(work) }
  }
  const found = checkout(from)
  if (!found) return undefined
  const top = work ?? found.top
  return { folder: found.folder, top, at: found.top, below: from !== found.top, cwd: runs(top) }
}

// The settings folder of the repository `place` is the top of.
function settingsAt(place: string) {
  const git = gitFolderAt(place)
  return git && settingsOf(git)
}

// The Git folder git finds in `place`: its `.git`, or `place` itself where that is laid out as one. It passes over a
// `.git` folder that is none, an empty one say, but not a `.git` file: one that names nothing Vector can read, a name of
// other bytes than UTF-8 say, stands for itself.
function gitFolderAt(place: string) {
  const marker = path.join(place, ".git")
  const lies = WorkTree.stat(marker)
  if (lies?.isDirectory() && WorkTree.entry(path.join(marker, "HEAD"))) return WorkTree.real(marker)
  if (!lies || lies.isDirectory()) return WorkTree.laidOut(place) ? place : undefined
  const named = WorkTree.gitFolder(place)
  return named && WorkTree.entry(path.join(named, "HEAD")) ? named : marker
}

function outside(folder: string) {
  const parent = path.dirname(folder)
  return parent === folder ? [] : [parent]
}

// As git looks for it: the nearest one, at `folder` or around it. Inside a Git folder that is the innermost one there.
function checkout(folder: string): { top: string; folder: string } | undefined {
  const git = gitFolderAt(folder)
  if (git) return { top: git === folder && path.basename(git) === ".git" ? path.dirname(git) : folder, folder: git }
  return outside(folder).map(checkout).at(0)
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
 * own repository whatever a command does to `commondir` meanwhile, or makes in a folder git looks in on its way up. In a
 * linked checkout always. Elsewhere only where the sandbox cannot keep that from being made: no mount on Linux can,
 * seatbelt keeps out a `commondir`, and Windows has no sandbox. The owner's hooks run without the name (GitState.hooks).
 */
function pins(place: { folder: string; top: string | undefined; below: boolean }, settings: string) {
  if (settings !== place.folder) return process.platform !== "win32"
  // Of a folder named to it, git does not read whether the repository is bare or keeps its work tree elsewhere.
  const config = WorkTree.read(path.join(place.folder, "config")) ?? ""
  const work = config.match(/^\s*worktree\s*=\s*"?(.+?)"?\s*$/im)?.[1]
  return (
    (process.platform === "linux" || (process.platform === "darwin" && place.below)) &&
    !/^\s*bare\s*=\s*true\b/im.test(config) &&
    (work === undefined || WorkTree.real(path.resolve(place.folder, work)) === place.top)
  )
}
