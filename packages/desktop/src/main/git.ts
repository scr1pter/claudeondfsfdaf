import { execFile, type ExecFileException } from "node:child_process"
import { delimiter, isAbsolute } from "node:path"
import { untrustedChildEnvironment } from "@vectordevai/core/child-environment"
import { GitGuard } from "@vectordevai/core/git-guard"
import { GitStage } from "@vectordevai/core/git-stage"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { OpenFolders } from "@vectordevai/core/open-folders"
import { UntrustedGit } from "@vectordevai/core/untrusted-git"
import { agentFolders } from "@vectordevai/core/util/outside-repository"
import { WorkTree } from "@vectordevai/core/util/work-tree"

/*
 * Every git desktop main starts goes through here (git-inventory.test.ts). It runs outside any sandbox, in folders an
 * agent may write, so it must not run what an agent left there: the git itself is never one from the repository, on any
 * platform, and with Vector Local on core git-guard.ts decides the arguments, the environment and whether git may start
 * at all. A git that may not start fails with a GitGuard.Refused whose message is for the person: a caller shows it,
 * and never takes it for a git that found nothing.
 */

export const GIT_MISSING = "Git was not found on this computer outside your project. Install Git, then try again."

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
}

export type GitResult = {
  stdout: string
  stderr: string
  failed: boolean
  // Null when git never started, was stopped, or printed more than fits.
  code: number | null
  error?: ExecFileException
}

/**
 * How to start a git command in `cwd`: the git, or undefined where there is none outside the repository, with its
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
  const guarded = GitGuard.start(args, cwd, env)
  if (guarded.refused !== undefined) return { refused: guarded.refused }
  return {
    refused: undefined,
    file: file ?? UntrustedGit.outside(cwd, env),
    args: guarded.args,
    env: guarded.env,
  }
}

/** Runs a git command and says how it went, whatever git answers. Rejects only with GitGuard.Refused. */
export function execGit(args: readonly string[], options: GitOptions) {
  return new Promise<GitResult>((resolve, reject) => {
    const command = gitCommand(args, options.cwd, options.env, options.file)
    if (command.refused !== undefined) return reject(new GitGuard.Refused(command.refused))
    if (!command.file)
      return resolve({
        stdout: "",
        stderr: GIT_MISSING,
        failed: true,
        code: null,
        error: Object.assign(new Error(GIT_MISSING), { code: "ENOENT" }),
      })
    const child = execFile(
      command.file,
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
      (error, stdout, stderr) =>
        resolve({
          stdout: stdout.toString(options.bytes ? "latin1" : "utf8"),
          stderr: stderr.toString("utf8"),
          failed: error !== null,
          code: error === null ? 0 : typeof error.code === "number" ? error.code : null,
          error: error ?? undefined,
        }),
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
  if (!Egress.policy().enabled) return execGit(["add", "-A"], options)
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
      const done = await execGit(step.args, { ...at, input: step.stdin })
      const refused = done.failed ? undefined : GitStage.refused(done.stderr)
      return refused ? { ...done, stderr: refused, failed: true } : done
    },
    Promise.resolve({ stdout: "", stderr: "", failed: false, code: 0 }),
  )
}

/**
 * The arguments that commit what is staged, once something is known to be. With nothing to commit git looks inside the
 * repositories in this one, so with Vector Local on it is not asked to find out.
 */
export function commitStaged(message: string) {
  return ["commit", ...(Egress.policy().enabled ? ["--allow-empty"] : []), "-m", message]
}

/**
 * The environment for a program that starts git by name itself in `cwd` (the GitHub CLI): PATH without the folders an
 * agent may write, and with Vector Local on what gitCommand gives git, as far as an environment can say it. git reads
 * no option from there that keeps `status` and `diff` out of the repositories in this one, so the program must not run
 * those. Throws GitGuard.Refused where git may not start.
 */
export function gitEnvironment(cwd: string, env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const command = gitCommand(["push"], cwd, env)
  if (command.refused !== undefined) throw new GitGuard.Refused(command.refused)
  const folders = agentFolders(cwd)
  const settings = command.args.filter((_, index) => command.args[index - 1] === "-c")
  const before = Number(env.GIT_CONFIG_COUNT) || 0
  const trusted = (entry: string) => {
    const folder = entry.trim().replace(/^"(.*)"$/, "$1")
    return isAbsolute(folder) && !folders.some((place) => WorkTree.within(WorkTree.real(folder), place))
  }
  return {
    ...command.env,
    ...Object.fromEntries(
      Object.entries(env)
        .filter(([name]) => name.toUpperCase() === "PATH")
        .map(([name, value]) => [name, value?.split(delimiter).filter(trusted).join(delimiter)]),
    ),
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
