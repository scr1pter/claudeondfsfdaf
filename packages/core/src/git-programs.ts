export * as GitPrograms from "./git-programs"

import { execFile, spawnSync, type SpawnSyncReturns } from "node:child_process"
import { readFileSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { GitConfig } from "./git-config"
import { GitState } from "./git-state"
import { ProcessIsolation } from "./process-isolation"
import { outsideRepository } from "./util/outside-repository"
import { WorkTree } from "./util/work-tree"

/*
 * Which programs only a repository's own settings name (its .git/config, what that includes, its hooks folder), and what
 * git-guard.ts gives git in their place when Vector reads a repository the person has not trusted: the program the
 * person's own or the computer's settings name for the same thing, or none. git itself says which file each setting is
 * from (`git config --list`, which runs nothing), so this reads the settings as the git does that uses them.
 */

type Entry = { readonly name: string; readonly value: string | undefined; readonly own: boolean }

/** A repository as git finds it: its Git folder, the one its settings lie in, its top, and where git runs. */
export type Place = {
  readonly folder: string
  readonly settings: string
  readonly top: string | undefined
  readonly cwd: string
}

export type Kept = {
  /** Settings that take the place of the repository's, in the order git must read them. */
  readonly settings: readonly (readonly [name: string, value: string])[]
  /** What was set aside, by the name of its setting. */
  readonly held: readonly string[]
  /** The filters git now reads files without, so that it may take an unchanged file for a changed one. */
  readonly filters: readonly string[]
  /** Options for a command that can render a diff. */
  readonly diff: readonly string[]
  /** Another program is named for the far side of a connection. git takes the first it reads, so no setting replaces it. */
  readonly far: boolean
}

// As git reads a yes or no. A setting without a value is a yes.
const answer = (value: string | undefined) => value === undefined || /^(?:true|false|yes|no|on|off|[01]|)$/i.test(value)

// What git runs where no setting names another program, or a value that runs none.
const USUAL: Readonly<Record<string, (env: NodeJS.ProcessEnv) => string>> = {
  "core.sshcommand": (env) => (env.GIT_SSH ? `'${env.GIT_SSH.replaceAll("'", "'\\''")}'` : "ssh"),
  "core.askpass": (env) => env.SSH_ASKPASS ?? "",
  "core.pager": () => "",
  "core.alternaterefscommand": () => "true",
  "gpg.program": () => "gpg",
  "gpg.openpgp.program": () => "gpg",
  "gpg.x509.program": () => "gpgsm",
  "gpg.ssh.program": () => "ssh-keygen",
  "gpg.ssh.defaultkeycommand": () => "",
}

// The sections a program can be named in. A repository with many branches has thousands of other settings.
const NAMING = /^(?:core|credential|diff|filter|gc|gpg|hook|lfs|merge|pager|protocol|remote)\./

/** What git gets instead of the programs that `all`, the settings it reads, name in the repository alone. */
export function keep(all: readonly Entry[], env: NodeJS.ProcessEnv): Kept {
  const entries = all.filter((entry) => NAMING.test(entry.name))
  const person = new Map(entries.flatMap((entry) => (entry.own ? [] : [[entry.name, entry.value] as const])))
  const theirs = (name: string) => person.get(name)
  // The setting git would use is the last one, so one of the person's that comes after needs no help.
  const final = new Map(entries.map((entry) => [entry.name, entry]))
  const used = Array.from(final.values()).flatMap((entry) => (entry.own ? [entry.name] : []))
  const value = (name: string) => final.get(name)?.value
  const set = (name: string, usual: string) => [[name, theirs(name) ?? usual]] as const
  const matching = (pattern: RegExp) => used.filter((name) => pattern.test(name))

  const usual = used.flatMap((name) => {
    const make = USUAL[name]
    return make ? set(name, make(env)) : []
  })
  const watcher = used.filter((name) => name === "core.fsmonitor" && !answer(value(name)))
  const pagers = matching(/^pager\./).filter((name) => !answer(value(name)))
  const merges = matching(/^merge\..+\.driver$/s)
  const hooks = matching(/^hook\..+\.command$/s)
  // git keeps every helper it reads, and forgets them all where one is empty.
  const helper = (entry: Entry) => /^credential\.(?:.+\.)?helper$/s.test(entry.name)
  const helpers = entries.some((entry) => entry.own && helper(entry))
  const transports = entries.some((entry) => entry.own && /^protocol\.(?:.+\.)?allow$/s.test(entry.name))
  const proxy = entries.some((entry) => entry.own && entry.name === "core.gitproxy")
  const cleaning = entries.some((entry) => entry.own && entry.name === "gc.recentobjectshook")
  const drivers = matching(/^diff\.(?:external|.+\.command)$/s)
  const texts = matching(/^diff\..+\.textconv$/s)
  const far = entries.filter((entry) => entry.own && /^remote\..+\.uploadpack$/s.test(entry.name))

  // A filter is these settings together. Where one names a `process`, an empty one too, git runs no `clean` or `smudge`.
  const filter = /^filter\.(.+)\.(?:clean|smudge|process|required)$/s
  const filtering = Array.from(new Set(used.flatMap((name) => filter.exec(name)?.[1] ?? [])))
  const replaced = filtering.map((name) => {
    const running = final.has(`filter.${name}.process`)
    const keys = ["clean", "smudge", ...(running ? ["process"] : []), "required"]
    return {
      name,
      settings: keys.flatMap((key) => set(`filter.${name}.${key}`, key === "required" ? "false" : "")),
      names: ["clean", "process"].some((key) => value(`filter.${name}.${key}`)),
      theirs: !!theirs(`filter.${name}.process`) || (!running && !!theirs(`filter.${name}.clean`)),
    }
  })
  const filters = replaced.flatMap((item) => (item.names && !item.theirs ? [item.name] : []))
  // Git LFS runs these for every file it stores, whoever turned Git LFS on.
  const extensions = matching(/^lfs\.extension\..+\.(?:clean|smudge)$/s)

  const settings = [
    ...set("core.hookspath", os.devNull),
    ...usual,
    ...[...watcher, ...pagers].flatMap((name) => set(name, "false")),
    ...merges.flatMap((name) => set(name, "git merge-file --marker-size=%L %A %O %B")),
    ...hooks.flatMap((name) =>
      theirs(name) === undefined ? ([[name.replace(/command$/, "enabled"), "false"]] as const) : set(name, ""),
    ),
    ...(helpers
      ? [
          ["credential.helper", ""] as const,
          ...entries
            .filter((entry) => !entry.own && helper(entry) && !entry.name.includes("="))
            .map((entry) => [entry.name, entry.value ?? ""] as const),
        ]
      : []),
    ...(transports ? set("protocol.ext.allow", "never") : []),
    ...(proxy ? [["protocol.git.allow", "never"] as const] : []),
    ...(cleaning ? [["gc.auto", "0"] as const, ["maintenance.auto", "false"] as const] : []),
    ...[...drivers, ...texts].flatMap((name) => (theirs(name) ? set(name, "") : [])),
    ...replaced.flatMap((item) => item.settings),
    ...extensions.flatMap((name) => set(name, "cat")),
  ]
  return {
    settings,
    filters: [...filters, ...(extensions.some((name) => !theirs(name)) ? ["lfs"] : [])],
    held: [
      ...usual.map(([name]) => name),
      ...[...watcher, ...pagers, ...merges, ...hooks, ...drivers, ...texts, ...extensions],
      ...filtering.map((name) => `filter.${name}`),
      ...(helpers ? ["credential.helper"] : []),
      ...(transports ? ["protocol.allow"] : []),
      ...(proxy ? ["core.gitproxy"] : []),
      ...(cleaning ? ["gc.recentobjectshook"] : []),
      ...far.map((entry) => entry.name),
    ],
    diff: [
      ...(drivers.some((name) => !theirs(name)) ? ["--no-ext-diff"] : []),
      ...(texts.some((name) => !theirs(name)) ? ["--no-textconv"] : []),
    ],
    far: far.length > 0,
  }
}

type Reply = Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr" | "error">

const LIMITS = { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 15_000, windowsHide: true } as const

// Set only while `aside` runs a decision: what the gits it asked have said, and since when they were asked.
let answering: { readonly since: number; readonly replies: ReadonlyMap<string, Reply> } | undefined

// Ends a decision that needs a git `aside` has not run yet. `question` is what it asks, whatever the settings are.
class Needed {
  constructor(
    readonly key: string,
    readonly question: string,
    readonly ask: () => Promise<Reply>,
  ) {}
}

/**
 * What `decide` returns, which asks git what a repository's settings say. Called directly, each git holds up everything
 * else until it ends, and Bun can lose the end of a child that runs meanwhile. Here they run beside the other work:
 * `decide` starts over once one has answered, so it may do nothing that must not happen twice. Once `signal` is aborted
 * it rejects without waiting for the answer, which others may still want.
 */
export async function aside<T>(decide: () => T, signal?: AbortSignal): Promise<T> {
  const replies = new Map<string, Reply>()
  const since = Date.now()
  const times = new Map<string, number>()
  while (true) {
    const decided = attempt(decide, { since, replies })
    if (!(decided instanceof Needed)) return decided.value
    const before = times.get(decided.question) ?? 0
    // Settings that change each time they are read are read in one go in the end.
    if (before === CHANGES) return decide()
    times.set(decided.question, before + 1)
    replies.set(decided.key, await unless(signal, decided.ask()))
  }
}

// How often one question is asked again because the settings changed as git answered.
const CHANGES = 5

function unless<T>(signal: AbortSignal | undefined, reply: Promise<T>) {
  if (!signal) return reply
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason)
    signal.addEventListener("abort", stop, { once: true })
    void reply.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop))
  })
}

function attempt<T>(decide: () => T, asked: NonNullable<typeof answering>) {
  answering = asked
  try {
    return { value: WorkTree.once(decide) }
  } catch (error) {
    if (error instanceof Needed) return error
    throw error
  } finally {
    answering = undefined
  }
}

// Many a git starts at once, as a folder opens, and one answer serves them all.
const asking = new Map<string, Promise<Reply>>()

function answerOf(
  key: string,
  isolated: { file: string; args: readonly string[] },
  options: { cwd: string; env: NodeJS.ProcessEnv },
) {
  const shared = JSON.stringify([key, options.env])
  const before = asking.get(shared)
  if (before) return before
  const reply = new Promise<Reply>((resolve) => {
    const child = execFile(isolated.file, isolated.args, { ...LIMITS, ...options }, (error, stdout, stderr) => {
      if (!error) return resolve({ status: 0, stdout, stderr })
      if (typeof error.code === "number") return resolve({ status: error.code, stdout, stderr })
      resolve({ status: null, stdout, stderr, error })
    })
    child.stdin?.end()
  }).finally(() => asking.delete(shared))
  asking.set(shared, reply)
  return reply
}

// `files` decide what git says, so an answer counts only while they are as they were when it was asked.
const git = (
  place: { readonly cwd: string },
  env: NodeJS.ProcessEnv,
  args: readonly string[],
  files: readonly string[] = [],
): Reply | undefined => {
  const file = outsideRepository(process.platform === "win32" ? ["git.com", "git.exe"] : ["git"], place.cwd, env)
  if (!file) return undefined
  // Such a build starts nothing this way, and a git it does start is inside its isolation (cross-spawn-spawner.ts).
  if (ProcessIsolation.required() && ProcessIsolation.nativeBuild().enabled) return undefined
  const isolated = ProcessIsolation.launch(file, args, { cwd: place.cwd, env })
  const options = { cwd: place.cwd, env }
  if (!answering)
    return spawnSync(isolated.file, isolated.args, { ...LIMITS, ...options, stdio: ["ignore", "pipe", "pipe"] })
  const question = [isolated.file, isolated.args, place.cwd]
  const key = JSON.stringify([...question, states(files)])
  const reply = answering.replies.get(key)
  if (reply) return reply
  throw new Needed(key, JSON.stringify(question), () => answerOf(key, isolated, options))
}

// How a file is now, or that it is not there: enough to know that nothing wrote it since.
const state = (file: string) => {
  const found = statSync(file, { bigint: true, throwIfNoEntry: false })
  return found ? `${found.ino}:${found.size}:${found.mtimeNs}:${found.ctimeNs}` : ""
}
const states = (files: readonly string[]) => files.map(state).join("|")

// Each load of the Changes asks a few times, so an answer stands until a file it came from is another.
function remembered<T>() {
  const known = new Map<string, { readonly files: readonly string[]; readonly states: string; readonly value: T }>()
  // With `again`, what `make` returns is no answer to keep.
  return (key: string, make: () => { readonly files: readonly string[]; readonly value: T; readonly again?: true }) => {
    const before = known.get(key)
    if (before && states(before.files) === before.states) return before.value
    const at = answering?.since ?? Date.now()
    const made = make()
    if (known.size > 200) known.clear()
    // A file written as it was read, or just before by a clock that ticks slowly, is read again.
    if (!made.again && made.files.every((file) => at - (statSync(file, { throwIfNoEntry: false })?.ctimeMs ?? 0) > 50))
      known.set(key, { files: made.files, states: states(made.files), value: made.value })
    return made.value
  }
}

const setting = remembered<{ readonly kept: Kept; readonly failed?: string }>()
const indexed = remembered<readonly string[] | undefined>()

const FROM_PERSON = new Set(["system", "global", "command"])

/** What git gets in the repository at `place` instead of the programs that one alone names, or why nobody can say. */
export function kept(place: Place, env: NodeJS.ProcessEnv) {
  const from = Object.entries(env)
    .filter(([name]) => /^(?:GIT_CONFIG|HOME$|USERPROFILE$|XDG_CONFIG_HOME$|PATH$|GIT_SSH$|SSH_ASKPASS$)/i.test(name))
    .toSorted()
  return setting(JSON.stringify([place.folder, place.cwd, from]), () => {
    const files = settingsFiles(place, env)
    const failed = waiting(files)
    if (failed) return { files, value: { kept: keep([], env), failed } }
    const list = ["--git-dir", place.folder, "config", "--list", "--includes", "-z"]
    const found = git(place, env, [...list, "--show-scope", "--show-origin"], files)
    if (!found) return { files, value: { kept: keep([], env) } }
    const partly = { files, value: { kept: keep([], env), failed: PARTLY }, again: true } as const
    // Ended from outside, or too slow: another try can go well.
    if (found.status === null) return partly
    if (found.status === 0) {
      if (cut(found.stdout, 3, place)) return partly
      const words = found.stdout.split("\0")
      const entries = words.flatMap((scope, index) =>
        index % 3 === 0 && words[index + 2] !== undefined
          ? [{ ...split(words[index + 2]!), own: !FROM_PERSON.has(scope), origin: words[index + 1]! }]
          : [],
      )
      const origins = new Set(entries.map((entry) => entry.origin).filter((origin) => origin.startsWith("file:")))
      const read = Array.from(origins, (origin) => path.resolve(place.cwd, origin.slice("file:".length)))
      return { files: Array.from(new Set([...files, ...read])), value: { kept: keep(entries, env) } }
    }
    // A git before 2.26 does not say where a setting is from, but outside every repository it reads the person's alone.
    const all = git(place, env, list, files)
    const person = git({ cwd: path.parse(place.cwd).root }, { ...env, GIT_DIR: undefined }, list.slice(2), files)
    if (all?.status === null || person?.status === null) return partly
    if (all?.status === 0 && cut(all.stdout, 1, place)) return partly
    if (all?.status !== 0 || person?.status !== 0)
      return {
        files,
        value: { kept: keep([], env), failed: (all?.stderr || found.stderr || String(found.error)).trim() },
      }
    const theirs = new Set(person.stdout.split("\0"))
    const entries = all.stdout
      .split("\0")
      .filter(Boolean)
      .map((text) => ({ ...split(text), own: !theirs.has(text) }))
    return { files, value: { kept: keep(entries, env) } }
  })
}

const PARTLY = "git did not say all of them. Try again."

// A setting in a config file, which can stand on its section's line.
const SETTING = /^[ \t\r\uFEFF]*(?:\[(?:[^\]"\n]|"(?:[^"\\\n]|\\.)*")*\][ \t\r]*)*[a-z]/im

// Whether a git that ended well printed less than the settings at `place`, `parts` words for each: under load Bun can
// lose the end of it, or all. Each word ends in a zero byte.
const cut = (list: string, parts: number, place: Place) =>
  list === ""
    ? SETTING.test(WorkTree.read(path.join(place.settings, "config")) ?? "")
    : !list.endsWith("\0") || (list.split("\0").length - 1) % parts !== 0

const settingsFiles = (place: Place, env: NodeJS.ProcessEnv) => [
  ...GitConfig.sources({ settings: place.settings, folder: place.folder, cwd: place.cwd, env }).files,
  path.join(place.folder, "config.worktree"),
  path.join(place.folder, "HEAD"),
  path.join(place.folder, "commondir"),
]

/** Why git may not start in the repository at `place`, whatever it is asked: it could wait for its settings for good. */
export function unanswered(place: Place, env: NodeJS.ProcessEnv) {
  // Windows has no such file, so there is nothing to look for (`waits`).
  return process.platform === "win32" ? undefined : waiting(settingsFiles(place, env))
}

/** The same of a git that asks which attributes files there have, as one does that reads, shows or stores them. */
export function unansweredAttributes(place: Place) {
  return waiting([
    ...(place.top === undefined ? [] : [path.join(place.top, ".gitattributes")]),
    path.join(place.settings, "info", "attributes"),
  ])
}

function waiting(files: readonly string[]) {
  const file = files.find(waits)
  return file && `${file} is no file, so git could wait on it for good.`
}

// A pipe or a device that a repository includes as its settings may never answer, and git would hold up all of Vector.
function waits(file: string) {
  if (process.platform === "win32") return false
  const found = WorkTree.stat(file)
  return !!found && (found.isFIFO() || (found.isCharacterDevice() && WorkTree.real(file) !== os.devNull))
}

// `section.name.key`, a line break and the value. git writes the section and the key in lower case.
function split(text: string) {
  const at = text.indexOf("\n")
  return at < 0 ? { name: text, value: undefined } : { name: text.slice(0, at), value: text.slice(at + 1) }
}

const asked = new Map<string, { readonly until: number; readonly value: boolean }>()

/** Whether a file git tracks is read through one of `filters`: with `args`, git's own options, in `cwd`. */
export function filtered(filters: readonly string[], args: readonly string[], cwd: string, env: NodeJS.ProcessEnv) {
  if (filters.length === 0) return false
  // The attributes that say so lie in any folder, so nothing tells that they changed: one load asks once. All of Vector
  // waits for the answer, so a repository in which git never gave one is left alone for longer.
  const key = JSON.stringify([filters, args, cwd, env.GIT_DIR, env.GIT_WORK_TREE, env.GIT_INDEX_FILE])
  const before = asked.get(key)
  if (before && Date.now() < before.until) return before.value
  const quiet = ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${os.devNull}`]
  const having = filters.map((name) => `:(top,attr:filter=${name.replace(/[^-\w]/g, "\\$&")})`)
  const own = args.filter((word) => !word.endsWith("-pathspecs"))
  const found = git({ cwd }, { ...env, GIT_LITERAL_PATHSPECS: undefined }, [
    ...own,
    ...quiet,
    "ls-files",
    "-z",
    "--",
    ...having,
  ])
  const value = found?.status !== 0 || found.stdout !== ""
  if (asked.size > 200) asked.clear()
  asked.set(key, { until: Date.now() + (found?.error ? 5 * 60_000 : 1000), value })
  return value
}

// How an index holds the commit a repository inside is at, and the mark of one that holds a part of itself elsewhere.
const INSIDE = Buffer.from([0, 0, 0xe0, 0])
const PARTED = Buffer.from("link\0")

/** The repositories the index holds that are checked out, by their real folder. Undefined where git did not say. */
export function inside(place: Place, env: NodeJS.ProcessEnv): readonly string[] | undefined {
  const top = place.top
  if (top === undefined) return []
  const index = env.GIT_INDEX_FILE ? path.resolve(top, env.GIT_INDEX_FILE) : path.join(place.folder, "index")
  const folders = indexed(JSON.stringify([index, top]), () => {
    const held = WorkTree.bytes(index) ?? Buffer.alloc(0)
    // Its header counts what it holds.
    const some = held.length >= 12 && held.readUInt32BE(8) > 0
    if (!held.includes(PARTED) && (!some || !held.includes(INSIDE))) return { files: [index], value: [] }
    const quiet = ["--git-dir", place.folder, "--work-tree", top, "-c", "core.fsmonitor=false"]
    const listed = git({ cwd: top }, env, [...quiet, "ls-files", "--stage", "-z"], [index])
    // No git runs this way in such a build, and there is none to run either (`git`).
    if (!listed) return { files: [index], value: [] }
    if (listed.status !== 0 || (listed.stdout === "" ? some : !listed.stdout.endsWith("\0")))
      return { files: [index], value: undefined, again: true }
    const entries = listed.stdout.split("\0").filter((entry) => entry.startsWith("160000 "))
    return { files: [index], value: entries.map((entry) => entry.slice(entry.indexOf("\t") + 1)) }
  })
  if (!folders) return undefined
  return Array.from(new Set(folders), (folder) => path.join(top, folder)).filter((folder) =>
    WorkTree.entry(path.join(folder, ".git")),
  )
}

const FILE = "workspace-trust.json"
const approved: { file?: string; state?: string; folders: ReadonlySet<string> } = { folders: new Set() }

// The folders the person trusts, as workspace-trust.ts keeps them. An approval is asked for here without comparing the
// files it covers: git's settings were never among those.
function trustedFolders() {
  const folder = GitState.place()
  if (!folder) return new Set<string>()
  const file = path.join(folder, FILE)
  const now = state(file)
  if (approved.file === file && approved.state === now) return approved.folders
  approved.folders = new Set(now === "" ? [] : read(file))
  approved.file = file
  approved.state = now
  return approved.folders
}

function read(file: string): string[] {
  try {
    const store: { version?: unknown; workspaces?: Record<string, { path?: unknown }> } = JSON.parse(
      readFileSync(file, "utf8"),
    )
    if (store.version !== 1) return []
    return Object.values(store.workspaces ?? {}).flatMap((entry) =>
      typeof entry?.path === "string" ? [entry.path] : [],
    )
  } catch {
    return []
  }
}

const same = (folder: string) => (process.platform === "win32" ? path.normalize(folder).toLowerCase() : folder)

/**
 * Whether the person trusts the repository whose Git folder is `folder` and whose top is `top`: itself, the one it is a
 * linked checkout of, or the one that keeps it as a submodule.
 */
export function trusted(place: Omit<Place, "cwd">) {
  const folders = trustedFolders()
  if (folders.size === 0) return false
  if (folders.has(same(place.top ?? place.folder))) return true
  const holder = path.basename(place.settings) === ".git" ? path.dirname(place.settings) : place.settings
  // A linked checkout is one that its repository names too.
  const back = place.settings === place.folder ? undefined : WorkTree.read(path.join(place.folder, "gitdir"))?.trim()
  if (back && place.top && WorkTree.real(back) === WorkTree.real(path.join(place.top, ".git")))
    return folders.has(same(holder))
  return Array.from(folders).some((folder) => {
    const kept = path.relative(path.join(folder, ".git"), same(place.folder)).split(path.sep)
    return kept[0] === "modules" || (kept[0] === "worktrees" && kept[2] === "modules")
  })
}
