import { execFile, type ExecFileException } from "node:child_process"
import { untrustedChildEnvironment } from "@vectordevai/core/child-environment"
import { GitGuard } from "@vectordevai/core/git-guard"
import { GitPrograms } from "@vectordevai/core/git-programs"
import { GitStage } from "@vectordevai/core/git-stage"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { OpenFolders } from "@vectordevai/core/open-folders"
import { UntrustedGit } from "@vectordevai/core/untrusted-git"
import { searchOutside } from "@vectordevai/core/util/outside-repository"
import { policyNow } from "./local-policy"

/*
 * Every git desktop main starts goes through here (git-inventory.test.ts). It runs outside any sandbox, in folders an
 * agent may write, so it must not run what an agent left there: the git itself is never one from the repository, on any
 * platform, and core git-guard.ts decides the arguments, the environment and whether git may start at all: with Vector
 * Local on for every command, with it off for one that reads a repository the person has not trusted. A git that may not start fails with a GitGuard.Refused whose message is for the person: a caller shows it,
 * and never takes it for a git that found nothing.
 */

export const GIT_MISSING = "Git was not found on this computer outside your repository. Install Git, then try again."
/** What Apple's /usr/bin/git says on a Mac without Command Line Tools, or with tools broken by an OS upgrade. */
export const APPLE_STUB = /xcrun: error|invalid active developer path|no developer tools were found|xcode-select: note/i

export function gitInstallHint(platform: NodeJS.Platform) {
  if (platform === "darwin") {
    return "Git isn't installed on this Mac. Run xcode-select --install in Terminal to install Apple's Command Line Tools (or install Git with Homebrew: brew install git), then try again."
  }
  if (platform === "win32") {
    return "Git isn't installed. Install Git for Windows from https://git-scm.com/download/win, or run winget install --id Git.Git -e in a terminal, then try again."
  }
  return "Git isn't installed. Install it with your package manager, for example sudo apt install git or sudo dnf install git, then try again."
}

export type GitOptions = {
  cwd: string
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  maxBuffer?: number
  input?: string | Buffer
  /** Have stdout hold a character for each byte: a file's name need not be text (GitStage.names). */
  bytes?: boolean
  signal?: AbortSignal
  /** The git to start, where the caller has found one outside every folder an agent may write (stillOutside). */
  file?: string
  /** The caller has asked Vector Local about the address itself, so it is not asked and logged a second time. */
  decided?: boolean
}

export type GitResult = {
  stdout: string
  stderr: string
  failed: boolean
  // Null when git never started, was stopped, or printed more than fits.
  code: number | null
  error?: ExecFileException
  /** Why Vector Local kept the command from starting, for the person. It is in stderr too. */
  blocked?: string
}

/** What a command answers that Vector Local kept from starting. */
export const held = (blocked: string): GitResult => ({ stdout: "", stderr: blocked, failed: true, code: null, blocked })

// What cannot be taken back, or sends what the folder holds, reads whether Vector Local is on once more.
const WRITES = new Set(["add", "update-index", "commit", "push"])
const CONNECTS = new Set(["fetch", "pull", "push", "clone", "ls-remote"])

/**
 * How to start a git command in `cwd`, which may ask git first (GitPrograms.aside): the git, or undefined where there is none outside the repository, with its
 * arguments and environment. Or why it may not start (`refused`), in words for the person. For a caller that starts git
 * itself; every other one uses execGit.
 */
export function gitCommand(
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = untrustedChildEnvironment(),
  file?: string,
) {
  // An agent that may write here may leave a program for a git that Vector starts in another project later.
  if (file === undefined) OpenFolders.add(cwd)
  if (WRITES.has(args[GitGuard.subcommandAt(args)] ?? "")) policyNow()
  const guarded = GitGuard.start(args, cwd, env)
  if (guarded.refused !== undefined) return { refused: guarded.refused }
  return {
    refused: undefined,
    file: file ?? UntrustedGit.outside(cwd, env),
    args: guarded.args,
    env: guarded.env,
  }
}

/**
 * Why Vector Local blocks a git command before it starts, or undefined when it may run. git is a child process that the
 * backstop guard never sees, so one that connects is decided on every address it would reach, by the engine's own rule
 * (core git.ts). While only zero data retention is on, the requests are logged and every command runs. Rejects with
 * GitGuard.Refused for a repository in which git may not start at all.
 */
export async function connectRefusal(args: readonly string[], options: Pick<GitOptions, "cwd" | "env" | "file">) {
  if (CONNECTS.has(args[GitGuard.subcommandAt(args)] ?? "")) policyNow()
  if (!Egress.recording()) return undefined
  // Loaded only now: most people run neither mode, and this file loads as the app starts.
  const [{ refusal }, { Effect }] = await Promise.all([import("@vectordevai/core/git"), import("effect")])
  return Effect.runPromise(refusal(args, (query) => Effect.promise(() => remotes(query, args, options)))).catch(
    (error: unknown) => {
      if (error instanceof GitGuard.Refused) throw error
      // Where it goes is not known, so it is decided as an address no rule allows.
      const decided = Egress.decide({ source: "git-remote", url: "unknown" })
      if (decided.decision === "allow") return undefined
      return "Vector Local blocked a git request, because Vector could not read where it would go."
    },
  )
}

/**
 * What git answers about its remotes. Rejects when git did not run, took too long or failed: an answer that is missing
 * would read as a remote on this computer, which nothing blocks. Only a setting that is not there (`git config` exits
 * with 1), and the remotes of the folder a clone starts in, which is no repository, are truly empty.
 */
async function remotes(
  query: readonly string[],
  args: readonly string[],
  options: Pick<GitOptions, "cwd" | "env" | "file">,
) {
  const answer = await execGit(query, { ...options, timeoutMs: 10_000 })
  if (!answer.failed) return answer.stdout
  if (answer.code === 1 && query.includes("config")) return ""
  if (answer.code !== null && args[0] === "clone" && query.join(" ") === "remote") return ""
  throw answer.error ?? new Error(answer.stderr)
}

/** Runs a git command and says how it went, whatever git answers. Rejects only with GitGuard.Refused. */
export async function execGit(args: readonly string[], options: GitOptions): Promise<GitResult> {
  const blocked = options.decided ? undefined : await connectRefusal(args, options)
  if (blocked) return held(blocked)
  const command = await GitPrograms.aside(
    () => gitCommand(args, options.cwd, options.env, options.file),
    options.signal,
  ).catch((error: unknown) => {
    if (!options.signal?.aborted) throw error
    return undefined
  })
  // As a git that is stopped while it runs.
  if (!command) {
    const error = Object.assign(new Error("The operation was aborted"), { name: "AbortError", code: "ABORT_ERR" })
    return { stdout: "", stderr: "", failed: true, code: null, error }
  }
  if (command.refused !== undefined) throw new GitGuard.Refused(command.refused)
  const file = command.file
  if (!file)
    return {
      stdout: "",
      stderr: GIT_MISSING,
      failed: true,
      code: null,
      error: Object.assign(new Error(GIT_MISSING), { code: "ENOENT" }),
    }
  return new Promise<GitResult>((resolve) => {
    const child = execFile(
      file,
      command.args,
      {
        cwd: options.cwd,
        encoding: "buffer",
        env: command.env,
        timeout: options.timeoutMs,
        maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
        signal: options.signal,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const done = (unused?: string) =>
          resolve({
            stdout: stdout.toString(options.bytes ? "latin1" : "utf8"),
            stderr: [stderr.toString("utf8"), ...(unused ? [`${unused}\n`] : [])].join(""),
            failed: error !== null,
            code: error === null ? 0 : typeof error.code === "number" ? error.code : null,
            error: error ?? undefined,
          })
        if (!error) return done()
        const env = options.env ?? untrustedChildEnvironment()
        void GitPrograms.aside(() => GitGuard.unused(args, options.cwd, env), options.signal).then(done, () => done())
      },
    )
    if (options.input === undefined) return
    // A git that stops before it has read everything says why itself.
    child.stdin?.on("error", () => undefined)
    child.stdin?.end(options.input)
  })
}

/**
 * Stages everything in the repository around `cwd`, as `git add -A` does. With Vector Local on it leaves the same index
 * without looking inside a repository in this one, which `git add` does and which would run what that one's settings
 * name.
 */
export async function stageAll(options: Omit<GitOptions, "input">): Promise<GitResult> {
  if (!policyNow().enabled) return execGit(["add", "-A"], options)
  const top = await execGit(["rev-parse", "--show-toplevel"], options)
  if (top.failed) return top
  const at = { ...options, cwd: top.stdout.replace(/\r?\n$/, ""), maxBuffer: 256 * 1024 * 1024, bytes: true }
  const files = await execGit(GitStage.FILES, at)
  if (files.failed) return files
  const plan = GitStage.plan(at.cwd, GitStage.names(Buffer.from(files.stdout, "latin1")))
  const index = plan.folders.length > 0 ? await execGit(GitStage.INDEX, at) : { ...files, stdout: "" }
  if (index.failed) return index
  return plan.commands(Buffer.from(index.stdout, "latin1")).reduce<Promise<GitResult>>(
    async (before, step) => {
      const result = await before
      if (result.failed) return result
      const env = { ...(at.env ?? untrustedChildEnvironment()), ...GitStage.LANGUAGE }
      const done = await execGit(step.args, { ...at, env, input: step.stdin })
      const refused = done.failed ? undefined : (GitStage.refused(done.stderr) ?? GitStage.unfiltered(done.stderr))
      return refused ? { ...done, stderr: refused, failed: true } : done
    },
    Promise.resolve({ stdout: "", stderr: "", failed: false, code: 0 }),
  )
}

/**
 * Whether anything is staged, for commitStaged. Or, with Vector Local on, why git could not say (it was too slow, or
 * failed), in words for the person: a commit made without knowing could be an empty one. With it off git finds out for
 * itself when it commits.
 */
export async function findStaged(options: GitOptions): Promise<{ any: boolean; failed?: string }> {
  const result = await execGit(["diff", "--cached", "--quiet"], options)
  if (!result.failed || result.code === 1 || !Egress.policy().enabled) return { any: result.failed }
  return {
    any: false,
    failed: `Git could not say whether anything is staged, so nothing was committed. ${result.stderr.trim() || "It took too long."}`,
  }
}

/**
 * The arguments that commit what is staged, once something is known to be. With nothing to commit git looks inside the
 * repositories in this one, so with Vector Local on it is not asked to find out.
 */
export function commitStaged(message: string) {
  return ["commit", ...(Egress.policy().enabled ? ["--allow-empty"] : []), "-m", message]
}

/**
 * The environment for a program that starts others by name itself, in the project at `project` or in none (the GitHub
 * CLI, the hosting service's): PATH without the folders an agent may write (core outside-repository.ts), so no git or
 * other program it starts is one an agent left, also while it runs.
 */
export function outsideEnvironment(project: string | undefined, env: NodeJS.ProcessEnv) {
  return searchOutside(env, project, GIT_NAMES)
}

const GIT_NAMES = process.platform === "win32" ? ["git.com", "git.exe", "git.bat", "git.cmd"] : ["git"]

/**
 * The environment for a program that starts git by name itself in `cwd` (the GitHub CLI): outsideEnvironment, and with
 * Vector Local on what gitCommand gives git, as far as an environment can say it. git reads no option from there that
 * keeps `status` and `diff` out of the repositories in this one, so the program must not run those: one that does
 * (`gh pr create`, the Vercel CLI) may not run in a repository. Throws GitGuard.Refused where git may not start.
 */
export function gitEnvironment(cwd: string, env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const command = gitCommand(["push"], cwd, env)
  if (command.refused !== undefined) throw new GitGuard.Refused(command.refused)
  const settings = command.args.filter((_, index) => command.args[index - 1] === "-c")
  const before = Number(env.GIT_CONFIG_COUNT) || 0
  return {
    ...outsideEnvironment(cwd, command.env),
    ...(settings.length > 0 ? { GIT_CONFIG_COUNT: String(before + settings.length) } : {}),
    ...Object.fromEntries(
      settings.flatMap((setting, index) => {
        const at = setting.indexOf("=")
        return [
          [`GIT_CONFIG_KEY_${before + index}`, setting.slice(0, at)],
          [`GIT_CONFIG_VALUE_${before + index}`, setting.slice(at + 1)],
        ]
      }),
    ),
  }
}
