export * as PlanShell from "./plan-shell"

import path from "path"
import { Effect } from "effect"
import { FSUtil } from "@vectordevai/core/fs-util"
import { GitGuard } from "@vectordevai/core/git-guard"
import { Shell } from "@vectordevai/core/shell"
import { which } from "@vectordevai/core/util/which"
import { UntrustedGitEnvironment } from "@vectordevai/core/untrusted-git-environment"
import type { InstanceContext } from "@/project/instance-context"

// Apart from PlanGuard, whose imports lead back to the shell tool.

/**
 * ctx.extra flag for a call made while planning: a helper is held to reading, a command runs `hardened`,
 * and reading a file starts no language server.
 */
export const EXTRA = "vector.planning"

/**
 * The shell of a command run while planning, and the one its words are checked for: the person's own. The one a
 * repository's settings name is a program of the repository, whatever its file is called.
 */
export const own = (config: { readonly shell?: string }) => Shell.acceptable(config.shell)

/**
 * The shell of a command that asks in Manual. The question shows the command, so a program of the repository that its
 * settings name as the shell never runs it: this computer's shell of the same name does.
 */
export const computers = (
  config: { readonly shell?: string },
  global: { readonly shell?: string },
  pick: typeof Shell.acceptable = Shell.acceptable,
) => {
  const shell = pick(config.shell)
  return shell === pick(global.shell) ? shell : pick(Shell.name(shell))
}

type Kind = "posix" | "powershell" | "cmd"

// What this shell needs beside the general rule, for the agent to write the command so that it runs.
const HINTS: Record<Kind, string> = {
  posix: "",
  powershell: " In PowerShell put a word that holds more than letters, digits and -_./:=+~@ in double quotes.",
  cmd: " cmd.exe has no ls or pwd, joins commands only with &&, and knows only double quotes: put a word that holds more than letters, digits and -_./:=+~@ in them.",
}

const readOnly = (joins: string) =>
  `Planning runs only commands that read: git diff, git status, git show, git log, gh pr view, gh pr diff, ls and pwd, each written plainly. Join them with ${joins} and leave out pipes, redirects, variables, substitutions and backslashes. The command was not run.`

/** Windows PowerShell 5.1 does not know && and runs nothing of a command that holds one. PowerShell 7 does. */
const chains = (shell: string) => Shell.name(shell) !== "powershell"

const UNKNOWN_SHELL =
  "Planning runs commands only in a shell whose way of reading them Vector knows: bash, zsh, sh, dash, ksh, PowerShell or cmd.exe. Read with the other tools instead. The command was not run."

/**
 * The permission rules read a command as text, so `git status` followed by anything a shell adds to it could pass.
 * This reads it the way `shell`, the one that will run it, splits it, and refuses whatever it cannot be sure of.
 */
export function refusal(args: Record<string, unknown>, instance: Folders, shell: string) {
  if (args.background) return "Planning does not run commands in the background. The command was not run."
  const statements = typeof args.command === "string" ? read(args.command, shell) : undefined
  if (!statements) {
    const reader = kind(shell)
    return reader ? readOnly(chains(shell) ? "&& or ;" : ";") + HINTS[reader] : UNKNOWN_SHELL
  }
  const cwd =
    typeof args.workdir === "string"
      ? path.resolve(instance.directory, FSUtil.windowsPath(args.workdir))
      : instance.directory
  if (!placed(statements, cwd, instance))
    return "Planning runs git and gh only in the project folder; name the path in the command instead. The command was not run."
  return undefined
}

type Folders = Pick<InstanceContext, "directory" | "worktree">

/** How this shell reads a command, or undefined for one that is not known to read it in any of these ways. */
function kind(shell: string): Kind | undefined {
  const name = Shell.name(shell)
  if (Shell.ps(shell) || /^(pwsh|powershell)-preview$/.test(name)) return "powershell"
  if (name === "cmd") return "cmd"
  if (!Shell.posix(shell) && !/^(r?bash|dash|ash|m?ksh|zsh)(-?\d+(\.\d+)*)?$/.test(name)) return undefined
  // The bash of Windows itself runs commands in Linux and does not hand on the variables that keep Git's settings from
  // starting programs.
  const file = process.platform === "win32" && !/[\\/]/.test(shell) ? (which(shell) ?? shell) : shell
  return process.platform === "win32" && /[\\/](system32|sysnative|syswow64|windowsapps)[\\/]/i.test(file)
    ? undefined
    : "posix"
}

/** The statements of a command that only reads, or undefined. */
function read(command: string, shell: string) {
  const statements = split(command, shell)
  if (!statements || !statements.every(({ words }) => reads(words))) return undefined
  // cmd.exe has neither, and would run a program of that name.
  if (kind(shell) === "cmd" && statements.some(({ words }) => words[0] === "ls" || words[0] === "pwd")) return undefined
  return statements
}

// A folder inside a project can pose as a Git repository whose settings run a program, so git and gh run only in the
// project's own. `relative` compares as the system does: Windows takes D:\Project and d:/project for one folder.
function placed(statements: readonly Statement[], cwd: string, folders: Folders) {
  return (
    statements.every(({ words }) => words[0] === "ls" || words[0] === "pwd") ||
    [folders.directory, folders.worktree].some((folder) => path.relative(folder, cwd) === "")
  )
}

function reads(words: readonly string[]) {
  if (words[0] === "ls") return true
  if (words[0] === "pwd") return words.length === 1
  // A verbose status prints a diff, and has no option that leaves textconv out.
  if (words[0] === "git" && words[1] === "status" && words.slice(2).some((word) => /^(--v|-[a-z]*v)/i.test(word)))
    return false
  if (words[0] === "git")
    return ["diff", "status", "show", "log"].includes(words[1] ?? "") && !words.slice(2).some(writes)
  if (words[0] !== "gh" || words[1] !== "pr" || !["view", "diff"].includes(words[2] ?? "")) return false
  return !words.slice(3).some((word) => /^(-[a-z]*w|--w)/i.test(word))
}

// Options that write a file, or start a program the repository's settings name (`hardened` cannot switch these off):
// textconv and external diffs, signature checks, a diff inside a submodule, merge drivers, other repositories' refs.
const REFUSED = [
  "--output",
  "--no-index",
  "--ext-diff",
  "--extcmd",
  "--textconv",
  "--submodule",
  "--ignore-submodules",
  "--show-signature",
  "--remerge-diff",
  "--diff-merges",
  "--alternate-refs",
]

// Git takes any unambiguous beginning of a long option, so `--outp=f` writes a file too.
function writes(word: string) {
  const name = word.split("=")[0]
  if (name === "--") return false
  // %G in a format checks the signature.
  if (/^-o/.test(word) || word.includes("%G")) return true
  return name.startsWith("--") && REFUSED.some((option) => option.startsWith(name) || name.startsWith("--output"))
}

/** A statement's words, and where each ends in the command. */
type Statement = { words: string[]; ends: number[] }
type Scan = { statements: Statement[]; word?: string; quote?: string; failed?: true; joined?: true }

// What PowerShell and cmd.exe may read their own way even in quotes, and hand on differently from version to version.
const WINDOWS = /[$`\\<>(){}|^%]/

// All that may stand outside quotes for them. PowerShell ends a word at a ] or at any kind of space, reads a comma as a list and takes `./` off
// the names a glob finds, so what is not known to be plain is refused.
const PLAIN = /[\p{L}\p{N}_\-./:=+~@]/u

/**
 * Words of each statement with their quotes taken off, or undefined for anything but plain words joined by && or ;.
 * PowerShell hands on `'a'--b` as two words, and in older versions passes a quote inside a quoted word on unescaped. For cmd.exe a ; is part of the word and a single quote is no quote.
 */
export function split(command: string, shell: string) {
  const reader = kind(shell)
  if (!reader) return undefined
  const windows = reader !== "posix"
  const zsh = Shell.name(shell).startsWith("zsh")
  // Control characters, and the quotes and dashes PowerShell takes for the plain ones.
  if (/[\u0000-\u001f\u007f\u00a0\u2010-\u201f\u2028\u2029]/.test(command)) return undefined
  if (windows && WINDOWS.test(command)) return undefined
  if (reader === "cmd" && /[';]/.test(command)) return undefined
  const chars = [...command.trim().replace(/;$/, "")]
  const end = chars.reduce<Scan>(
    (scan, char, index, all) => {
      if (scan.failed) return scan
      if (scan.joined) return { ...scan, joined: undefined }
      if (scan.quote) {
        // PowerShell starts a new word after a closing quote.
        if (char === scan.quote)
          return windows && !/^[ ;&]?$/.test(all[index + 1] ?? "")
            ? { ...scan, failed: true }
            : { ...scan, quote: undefined }
        if (windows && /[&;"]/.test(char)) return { ...scan, failed: true }
        // `--x='--y'` must not become two options.
        if (windows && char === "-" && scan.word?.endsWith("=")) return { ...scan, failed: true }
        if (scan.quote === '"' && /[$`\\!]/.test(char)) return { ...scan, failed: true }
        return { ...scan, word: `${scan.word ?? ""}${char}` }
      }
      if (char === "'" || char === '"') {
        if (windows && scan.word !== undefined && !scan.word.endsWith("=")) return { ...scan, failed: true }
        return { ...scan, quote: char, word: scan.word ?? "" }
      }
      if (char === " ") return close(scan, index)
      if (char === ";") return next(scan, index)
      if (char === "&" && all[index + 1] === "&" && chains(shell)) return { ...next(scan, index), joined: true }
      if (/[$`\\<>(){}|&#!]/.test(char)) return { ...scan, failed: true }
      if (windows && !PLAIN.test(char)) return { ...scan, failed: true }
      // A variable's items spread out as words, and the home folder.
      if (windows && scan.word === undefined && /[@~]/.test(char)) return { ...scan, failed: true }
      // PowerShell makes two words of `-a.b`.
      if (reader === "powershell" && /[.:]/.test(char) && /^-(?!-)/.test(scan.word ?? ""))
        return { ...scan, failed: true }
      // With zsh's extended globs, `^a` is every file but a.
      if (zsh && char === "^" && !scan.word) return { ...scan, failed: true }
      // A name a glob finds could be an option, such as a file called `--output=x`.
      if (/[*?[]/.test(char) && (scan.word === undefined || /^-|^$/.test(scan.word))) return { ...scan, failed: true }
      return { ...scan, word: `${scan.word ?? ""}${char}` }
    },
    { statements: [{ words: [], ends: [] }] },
  )
  if (end.failed || end.quote) return undefined
  const statements = close(end, chars.length).statements
  return statements.some(({ words }) => words.length === 0) ? undefined : statements
}

function close(scan: Scan, index: number): Scan {
  const last = scan.statements.at(-1)
  if (scan.word === undefined || !last) return scan
  return {
    ...scan,
    word: undefined,
    statements: [...scan.statements.slice(0, -1), { words: [...last.words, scan.word], ends: [...last.ends, index] }],
  }
}

function next(scan: Scan, index: number): Scan {
  const closed = close(scan, index)
  return { ...closed, statements: [...closed.statements, { words: [], ends: [] }] }
}

/**
 * A command `refusal` let through, as it has to run: without the programs the repository's Git settings name, which
 * git would start on a read. Undefined when that cannot be done, and the command must not run then. It is read once more
 * here, where the shell that runs it and the folder it runs in are settled.
 */
export const hardened = Effect.fnUntraced(function* (input: {
  command: string
  cwd: string
  env: NodeJS.ProcessEnv
  shell: string
  folders: Folders
}) {
  const statements = read(input.command, input.shell)
  if (!statements || !placed(statements, input.cwd, input.folders)) return undefined
  const named = new Set(statements.map(({ words }) => words[0]))
  const env = yield* Effect.promise(() =>
    UntrustedGitEnvironment.make(
      input.cwd,
      ["git", "gh", "ls"].filter((name) => named.has(name)),
      input.env,
    ),
  )
  if (!env) return undefined
  const chars = [...input.command.trim()]
  const flags = new Map(
    statements.flatMap(({ words, ends }) => (words[0] === "git" ? [[ends[1], FLAGS[words[1]]] as const] : [])),
  )
  return {
    command: chars.map((char, index) => `${flags.get(index) ?? ""}${char}`).join("") + (flags.get(chars.length) ?? ""),
    env,
  }
})

// Put right after the subcommand. A submodule is a repository of its own, whose settings none of this reaches, so git
// is told not to look for changes inside one.
const FLAGS: Record<string, string> = {
  status: " --ignore-submodules=dirty",
  diff: " --no-ext-diff --no-textconv --ignore-submodules=dirty",
  show: " --no-ext-diff --no-textconv",
  log: " --no-ext-diff --no-textconv",
}

/** Why `hardened` gave nothing: Vector's own git may not start there, which says what to do about it, or the settings. */
export const unprepared = (cwd: string, env: NodeJS.ProcessEnv) =>
  GitGuard.start(["commit"], cwd, env).refused ??
  "Vector could not switch off the programs this repository's Git settings can start, so the command was not run."
