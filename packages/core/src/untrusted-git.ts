export * as UntrustedGit from "./untrusted-git"

import { execFile } from "node:child_process"
import { statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { untrustedChildEnvironment } from "./child-environment"
import { GitGuard } from "./git-guard"
import { GitPrograms } from "./git-programs"
import { ProcessIsolation } from "./process-isolation"
import { outsideRepository } from "./util/outside-repository"

// Read-only git in a working tree Vector may not trust. A repository's own .git/config can name programs that git runs
// on reads: core.fsmonitor on anything that looks at the index, gpg.*.program when log.showSignature is on, hooks, a
// textconv or external diff driver, and a fetch (ssh, or any transport) when a partial clone lazily fetches an object.
// A -c setting beats the repository's config, so each of these is set to something that runs nothing:
// --no-optional-locks keeps a read from writing the index (and firing post-index-change), and a hook or signature
// program at the null device cannot start. The child also gets an environment without Vector's own secrets.
export const SETTINGS: readonly (readonly [name: string, value: string])[] = [
  ["core.fsmonitor", "false"],
  ["core.useBuiltinFSMonitor", "false"],
  ["core.hooksPath", os.devNull],
  ["log.showSignature", "false"],
  ["gpg.program", os.devNull],
  ["gpg.openpgp.program", os.devNull],
  ["gpg.ssh.program", os.devNull],
  ["gpg.x509.program", os.devNull],
  ["protocol.allow", "never"],
  ...["ext", "file", "git", "http", "https", "ssh"].map((name) => [`protocol.${name}.allow`, "never"] as const),
]
const ARGS = [
  "--no-pager",
  "--no-optional-locks",
  ...SETTINGS.flatMap(([name, value]) => ["-c", `${name}=${value}`]),
] as const

// Subcommands that can render a diff, where an external diff or textconv driver would run.
const DIFFS = new Set(["log", "show", "diff", "whatchanged"])

/** The full argument list `run` gives git: the hardening, then the subcommand with its diff drivers off. */
export function args(command: readonly string[]) {
  const [subcommand, ...rest] = command
  if (!subcommand) return [...ARGS]
  return [...ARGS, subcommand, ...(DIFFS.has(subcommand) ? ["--no-ext-diff", "--no-textconv"] : []), ...rest]
}

/**
 * The git `run` starts. Elsewhere "git" is found on PATH, but on Windows a bare name is looked up in the child's
 * working directory first, so a git.exe committed to a repository's root would run in its place. There it is the first
 * git.com or git.exe in an absolute PATH entry, never one in the repository, or undefined when PATH has none.
 */
export function program(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env) {
  if (platform !== "win32") return "git"
  return (env.PATH ?? env.Path ?? "")
    .split(path.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, "$1"))
    .filter((dir) => path.isAbsolute(dir))
    .flatMap((dir) => [path.join(dir, "git.com"), path.join(dir, "git.exe")])
    .find((file) => statSync(file, { throwIfNoEntry: false })?.isFile() === true)
}

/**
 * The git the engine starts by name in `cwd` (its snapshots, status, worktrees, the brain's reads), outside any
 * sandbox, so never one a command may have left in the repository there (outsideRepository), or undefined where PATH
 * has none outside it. On Windows it is git.com or git.exe, as `program` takes it.
 */
export function outside(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
) {
  return outsideRepository(platform === "win32" ? ["git.com", "git.exe"] : ["git"], cwd, env, { platform })
}

/**
 * A git command's output, or "" when git is missing or may not start there (GitGuard), the directory is not a
 * repository, or the command fails.
 */
export async function run(
  cwd: string,
  command: readonly string[],
  options: { readonly timeout?: number; readonly maxBuffer?: number; readonly env?: NodeJS.ProcessEnv } = {},
) {
  const git = outside(cwd, options.env)
  if (!git) return ""
  const env = {
    ...(options.env ?? untrustedChildEnvironment()),
    GIT_NO_LAZY_FETCH: "1",
    GIT_TERMINAL_PROMPT: "0",
  }
  const guarded = await GitPrograms.aside(() => GitGuard.start(args(command), cwd, env))
  if (guarded.refused !== undefined) return ""
  const isolated = ProcessIsolation.launch(git, guarded.args, { cwd })
  return new Promise<string>((resolve) =>
    execFile(
      isolated.file,
      isolated.args,
      {
        cwd,
        env: guarded.env,
        timeout: options.timeout ?? 10_000,
        maxBuffer: options.maxBuffer ?? 64 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout) => resolve(error ? "" : stdout),
    ),
  )
}
